/**
 * ST-LifeLink · 剩余 AI 动作闸门接入（D37 第三批）
 * - community-engine / life-engine / commerce-engine 的 AI 调用包上 pendingActions 闸门
 * - 分档：回复类（商家/买家/骑手聊天、贴吧回帖）= scan（等扫描，最多 60 秒）
 *        主动类（刷流 / 弹幕 / 委托 / 钱包推演）= skip（扫描中跳过本次，等下次触发）
 * - 各 UI 触发点不变：engine 层导出 enqueue 包装函数，原函数保留为内部实现
 */

import { registerActionHandler, enqueuePendingAction, retryAction } from './sync-gate.js';
import { getChatState, saveChatState } from './storage.js';
import { uid } from './utils.js';

const handlers = new Map();

function register(type, { waitGate = 'scan', prepare, apply }) {
    if (handlers.has(type)) return;
    handlers.set(type, true);
    registerActionHandler(type, {
        mode: 'inline',
        waitWhenGateClosed: true,
        async prepare(action, ctx) {
            return prepare(action.payload, ctx);
        },
        async apply(action, prepared, ctx) {
            if (prepared && typeof prepared === 'object' && prepared.__result !== undefined) {
                return apply ? await apply(action.payload, prepared.__result, ctx) : prepared.__result;
            }
            return prepared;
        },
    });
}

function enqueue(type, payload, { chatId = '', waitGate = 'scan' } = {}) {
    return enqueuePendingAction(type, payload, { chatId, waitGate });
}

export { register, enqueue, retryAction };

/* ==================== community-engine（skip 档为主） ==================== */

export function enqueueTiebaFeed(barName, chatId = '') {
    register('community.tiebaFeed', {
        waitGate: 'skip',
        async prepare(payload) {
            const mod = await import('./community-engine.js');
            return { __result: await mod.generateTiebaFeed(payload.barName) };
        },
    });
    return enqueue('community.tiebaFeed', { barName }, { chatId, waitGate: 'skip' });
}

export function enqueueDouyinFeed(chatId = '') {
    register('community.douyinFeed', {
        waitGate: 'skip',
        async prepare() {
            const mod = await import('./community-engine.js');
            return { __result: await mod.generateDouyinFeed() };
        },
    });
    return enqueue('community.douyinFeed', {}, { chatId, waitGate: 'skip' });
}

export function enqueueLiveDanmaku(roomTitle, userLine = '', chatId = '') {
    register('community.liveDanmaku', {
        waitGate: 'skip',
        async prepare(payload) {
            const mod = await import('./community-engine.js');
            return { __result: await mod.generateLiveDanmakuBatch(payload.roomTitle, payload.userLine) };
        },
    });
    return enqueue('community.liveDanmaku', { roomTitle, userLine }, { chatId, waitGate: 'skip' });
}

export function enqueueTiebaReplies(post, userReplyText, chatId = '') {
    register('community.tiebaReplies', {
        waitGate: 'scan',
        async prepare(payload) {
            const mod = await import('./community-engine.js');
            return { __result: await mod.generateTiebaReplies(payload.post, payload.userReplyText) };
        },
    });
    return enqueue('community.tiebaReplies', { post, userReplyText }, { chatId, waitGate: 'scan' });
}

/* ==================== life-engine（skip 档） ==================== */

export function enqueueGenerateQuest({ replaceId = '' } = {}, chatId = '') {
    register('life.generateQuest', {
        waitGate: 'skip',
        async prepare(payload) {
            const mod = await import('./life-engine.js');
            return { __result: await mod.generateQuest({ replaceId: payload.replaceId || '' }) };
        },
    });
    return enqueue('life.generateQuest', { replaceId }, { chatId, waitGate: 'skip' });
}

export function enqueueRollWallet(chatId = '') {
    register('life.rollWallet', {
        waitGate: 'skip',
        async prepare() {
            const mod = await import('./life-engine.js');
            return { __result: await mod.rollInitialWalletBalance() };
        },
    });
    return enqueue('life.rollWallet', {}, { chatId, waitGate: 'skip' });
}

/* ==================== commerce-engine（混合档） ==================== */

export function enqueueShopFeed(platform, keyword = '', chatId = '') {
    register('commerce.shopFeed', {
        waitGate: 'skip',
        async prepare(payload) {
            const mod = await import('./commerce-engine.js');
            return { __result: await mod.refreshShopFeed(payload.platform, payload.keyword) };
        },
    });
    return enqueue('commerce.shopFeed', { platform, keyword }, { chatId, waitGate: 'skip' });
}

export function enqueueCommerceChat({ chatKey, role, itemTitle, price, floorPrice, text }, chatId = '') {
    register('commerce.chat', {
        waitGate: 'scan',
        async prepare(payload) {
            const mod = await import('./commerce-engine.js');
            return { __result: await mod.sendCommerceChat(payload) };
        },
    });
    return enqueue('commerce.chat', { chatKey, role, itemTitle, price, floorPrice, text }, { chatId, waitGate: 'scan' });
}

export function enqueueAfterSale({ orderId, kind, reason }, chatId = '') {
    register('commerce.afterSale', {
        waitGate: 'scan',
        async prepare(payload) {
            const mod = await import('./commerce-engine.js');
            return { __result: await mod.applyAfterSale(payload) };
        },
    });
    return enqueue('commerce.afterSale', { orderId, kind, reason }, { chatId, waitGate: 'scan' });
}

export function enqueueSummonXianyuBuyers(listingId, chatId = '') {
    register('commerce.summonBuyers', {
        waitGate: 'skip',
        async prepare(payload) {
            const mod = await import('./commerce-engine.js');
            return { __result: await mod.summonXianyuBuyers(payload.listingId) };
        },
    });
    return enqueue('commerce.summonBuyers', { listingId }, { chatId, waitGate: 'skip' });
}

/* ==================== social-relations（scan 档：等本楼落盘再判定） ==================== */

/**
 * 好友申请 AI 判定（D30 + D37）：
 * - scan 档：等本楼剧情扫描落盘后再判定，防止信息错位
 * - 降级：无可用模型 / 方案未配置时按好感阈值确定性判定（≥60 同意，<60 拒绝），不挂死
 * - 判定结果经 setRequestResult 写回 + stll:event 通知 BubbleSkin 弹窗
 */
export function enqueueFriendRequestJudge({ nameOrNorm, note = '', affection = 50, platform = 'wechat' }, chatId = '') {
    register('social.friendRequest', {
        waitGate: 'scan',
        async prepare(payload) {
            const social = await import('./social-relations.js');
            const router = await import('./ai-router.js');
            const prompts = await import('./prompts.js');
            // 尝试 AI 判定
            let accepted = null;
            let replyNote = '';
            try {
                const modelRef = router.resolveModelRefForTask('friendRequest');
                if (modelRef === '__disabled__') throw new Error('模型已禁用');
                const messages = prompts.renderPromptMessages('friendRequest', {
                    char: payload.nameOrNorm, persona: '', note: payload.note || '', affection: String(payload.affection ?? 50),
                });
                const raw = await router.runLifeLinkAi({ task: 'friendRequest', messages, temperature: 0.6, timeoutMs: 30000 });
                const parsed = JSON.parse(raw.replace(/```json\s*|\s*```/g, '').trim());
                accepted = parsed.accepted === true;
                replyNote = String(parsed.replyNote || '').slice(0, 120);
            } catch {
                // 确定性降级：按好感阈值，不让申请挂死
                accepted = (Number(payload.affection) || 50) >= 60;
                replyNote = accepted ? '行吧，通过了。' : '不太熟，还是算了。';
            }
            if (accepted === null) accepted = false;
            social.setRequestResult(payload.nameOrNorm, { accepted, replyNote, platform: payload.platform || 'wechat' });
            return { __result: { accepted, replyNote } };
        },
    });
    return enqueue('social.friendRequest', { nameOrNorm, note, affection, platform }, { chatId, waitGate: 'scan' });
}
