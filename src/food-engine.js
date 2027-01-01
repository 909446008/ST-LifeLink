/**
 * ST-LifeLink · 外卖引擎（L7 / D33 commerce 特化）
 * 职责：商家与菜品 AI 生成（foodOrder 任务 + 本地兜底）、购物车计价（配送费按商家确定性推导，估价即实价）、
 *       六段订单状态机（已下单→商家接单→商家备餐→骑手取餐→骑手配送→送达，声明式按剧情时间差推导，刷新自动补推）、
 *       下单即扣款（adjustWallet source=food）、取消限取餐前并全额退款、送达自动入背包、代点推微信消息。
 * 约束：订单存 chatState.food（不动 shop.tbOrders，避免与淘宝物流推进钩子纠缠）；
 *       时间轴用 geo-engine 声明式状态机（key 固定 'delivery_active'，与 ui-geo 横幅对齐）；
 *       不改 storage.js / ai-router.js / ui-shell.js / life-engine.js 任何既有路径；
 *       送达等注入事件不含金额明细（PLAN L7 验收口径）。
 * 剧情模拟：不产生任何真实下单行为。
 */

import { uid, parseJsonLoose, formatMoney } from './utils.js';
import {
    getChatState, saveChatState, recordPendingStoryEvent,
    adjustWallet, upsertBackpackItem, appendChatMessage,
} from './storage.js';
import { bumpAppBadge } from './badges.js';
import { notifyUi } from './sync-gate.js';
import { formatWorldMoney } from './world-profile-session.js';
import {
    ensureGeo, currentPlace, startTimeline, timelineSnapshot, advanceStoryMinutes,
} from './geo-engine.js';
import { deriveTimelineStage } from './world-clock.js';
import { runLifeLinkAi } from './ai-router.js';
import { getDefaultAddress } from './commerce-store.js';

const FOOD_HISTORY_MAX = 20;

/* ---------------- 状态仓 ---------------- */

function ensureFood(st) {
    if (!st.food || typeof st.food !== 'object') st.food = { merchants: [], merchantsAt: '', active: null, history: [] };
    const f = st.food;
    if (!Array.isArray(f.merchants)) f.merchants = [];
    if (!Array.isArray(f.history)) f.history = [];
    if (!f.active || typeof f.active !== 'object') f.active = null;
    return f;
}

function nowTs(st) {
    const wt = st?.worldTime || {};
    return `${wt.date || ''} ${wt.time || ''}`.trim();
}

function idHash(s) {
    let h = 0;
    const str = String(s || '');
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
    return h;
}

function round2(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
}

/* ---------------- 商家与菜品生成 ---------------- */

/** 本地兜底商家池：AI 不可用时确定性的三家店，覆盖正餐 / 轻食 / 饮品甜品 */
function fallbackMerchants() {
    return [
        {
            name: '老张家常菜', category: '家常炒菜', deliveryMin: 28,
            dishes: [
                { name: '青椒炒肉丝', price: 18, desc: '家常下饭' },
                { name: '番茄炒蛋盖饭', price: 15, desc: '经典款' },
                { name: '麻婆豆腐', price: 14, desc: '微辣' },
                { name: '蒜蓉油麦菜', price: 10, desc: '清淡' },
                { name: '紫菜蛋花汤', price: 6, desc: '热乎' },
            ],
        },
        {
            name: '青禾轻食简餐', category: '轻食沙拉', deliveryMin: 32,
            dishes: [
                { name: '鸡胸肉能量碗', price: 24, desc: '高蛋白' },
                { name: '牛油果全麦三明治', price: 22, desc: '饱腹' },
                { name: '溏心蛋蔬菜沙拉', price: 16, desc: '低卡' },
                { name: '玉米浓汤', price: 9, desc: '暖胃' },
            ],
        },
        {
            name: '暖冬奶茶铺', category: '奶茶甜品', deliveryMin: 22,
            dishes: [
                { name: '珍珠奶茶', price: 12, desc: '三分糖' },
                { name: '杨枝甘露', price: 16, desc: '果肉多' },
                { name: '芝士奶盖绿茶', price: 13, desc: '清爽' },
                { name: '红豆双皮奶', price: 10, desc: '甜品' },
            ],
        },
    ];
}

/** AI 生成商家与菜品（D33：foodOrder 任务，默认主模型路由）；失败 / 输出不合格时本地兜底，绝不阻塞点餐 */
export async function generateMerchants() {
    let list = [];
    try {
        const raw = await runLifeLinkAi({
            task: 'foodOrder',
            systemPrompt: '你是剧情模拟器的外卖平台运营系统。只输出一个 JSON 对象，不要任何解释或代码块标记。',
            userPrompt: '虚构城市外卖平台，结合日常生活情境生成 3 家外卖商家：类别覆盖 家常炒菜 / 轻食简餐 / 奶茶甜品。输出 JSON：{"merchants":[{"name":"店名(2-6字)","category":"类别","deliveryMin":25,"dishes":[{"name":"菜名(2-10字)","price":18,"desc":"短描述(6字内)"}]}]}，每家 4-6 道菜品，价格 6-40 的整数，风格日常接地气。',
            temperature: 0.9,
        });
        const p = parseJsonLoose(raw);
        const rawList = Array.isArray(p?.merchants) ? p.merchants : [];
        for (const m of rawList) {
            const name = String(m?.name || '').trim().slice(0, 12);
            const dishes = (Array.isArray(m?.dishes) ? m.dishes : [])
                .map((d) => ({
                    name: String(d?.name || '').trim().slice(0, 16),
                    price: Math.max(1, Math.min(999, Math.round(Number(d?.price) || 0))),
                    desc: String(d?.desc || '').trim().slice(0, 16),
                }))
                .filter((d) => d.name && d.price > 0);
            if (name && dishes.length >= 3) {
                list.push({
                    id: '', name,
                    category: String(m?.category || '美食').trim().slice(0, 8) || '美食',
                    deliveryMin: Math.max(10, Math.min(60, Math.round(Number(m?.deliveryMin) || 25))),
                    dishes: dishes.slice(0, 6),
                });
            }
        }
    } catch { /* AI 未启用或失败 → 兜底 */ }
    if (list.length < 2) list = fallbackMerchants();
    return list.map((m) => ({ ...m, id: uid('mer'), dishes: m.dishes.map((d) => ({ ...d, id: uid('dish') })) }));
}

/** 确保商家列表存在（首次惰生成），返回 { merchants, generated } */
export async function ensureMerchants(st) {
    const f = ensureFood(st);
    if (f.merchants.length) return { merchants: f.merchants, generated: false };
    const merchants = await generateMerchants();
    f.merchants = merchants;
    f.merchantsAt = nowTs(st);
    saveChatState();
    return { merchants, generated: true };
}

/** 换一批商家（保留进行中订单；AI 失败本地兜底） */
export async function regenerateMerchants(st) {
    const f = ensureFood(st);
    f.merchants = await generateMerchants();
    f.merchantsAt = nowTs(st);
    saveChatState();
    return f.merchants;
}

export function listMerchants(st) {
    return ensureFood(st).merchants;
}

/* ---------------- 计价（D33：估价按确定推导，估价即实价） ---------------- */

/** 配送费：按商家 id 确定性推导（2-5 元），同一商家永远同一个数 */
export function deliveryFeeOf(mer) {
    return 2 + (idHash(`${mer?.id || ''}f`) % 4);
}

/** 时长推导（分钟）：商家接单 1-2 / 备餐 8-15 / 取餐 5-8 / 配送 10-25，全部由商家 id 确定 */
function stageMinutes(mer) {
    const h = mer?.id || '';
    return {
        accept: 1 + (idHash(h) % 2),
        cook: 8 + (idHash(`${h}c`) % 8),
        pickup: 5 + (idHash(`${h}p`) % 4),
        deliver: Math.max(10, Math.round((Number(mer?.deliveryMin) || 25) * 0.6) + (idHash(`${h}d`) % 8)),
    };
}

/** 购物车估价：小计 + 配送费 + 预计送达总时长 */
export function estimateFood(st, { merchantId, items = [] } = {}) {
    const mer = ensureFood(st).merchants.find((m) => m.id === merchantId);
    if (!mer) return null;
    const subtotal = round2((items || []).reduce((a, i) => a + (Number(i.price) || 0) * (Number(i.qty) || 0), 0));
    const fee = deliveryFeeOf(mer);
    const m = stageMinutes(mer);
    return { subtotal, deliveryFee: fee, total: round2(subtotal + fee), etaMin: m.accept + m.cook + m.pickup + m.deliver, merchant: mer };
}

/* ---------------- 地址解析（送到默认地址或当前位置） ---------------- */

function resolveFoodAddress(st, addrMode) {
    if (addrMode === 'here') {
        const p = currentPlace(st);
        if (!p) throw new Error('未设定当前位置，先在地图 App 设置「我在这里」，或改送默认地址');
        return { label: p.name, detail: p.note || '' };
    }
    const addr = getDefaultAddress();
    if (!addr) throw new Error('地址簿为空，先在淘宝闲鱼添加收货地址，或改送当前位置');
    return { label: addr.label, detail: addr.detail || '' };
}

/* ---------------- 订单生命周期 ---------------- */

export function getActiveFoodOrder(st) {
    return ensureFood(st).active || null;
}

export function listFoodHistory(st, limit = 5) {
    return ensureFood(st).history.slice(-limit).reverse();
}

/** 展示相位（D33 六段：已下单→接单→制作→取餐→配送→送达）：区间制，0..4 */
export const FOOD_PHASES = ['等待商家接单', '商家备餐中', '骑手取餐中', '骑手配送中', '已送达'];

export function foodPhaseLabel(phaseIdx) {
    return FOOD_PHASES[Math.max(0, Math.min(FOOD_PHASES.length - 1, Number(phaseIdx) || 0))];
}

/**
 * 下单。items 来自购物车 [{dishId, name, price, qty}]；addrMode 'default'(地址簿默认) | 'here'(当前位置)；
 * giftPeer { norm, name } 为代点对象（推微信用户消息，餐品不入自己背包）。
 * 下单即扣款：余额不足抛错，订单不创建。
 */
export function placeFoodOrder(st, { merchantId, items = [], addrMode = 'default', giftPeer = null } = {}) {
    const f = ensureFood(st);
    const mer = f.merchants.find((m) => m.id === merchantId);
    if (!mer) throw new Error('商家不存在或已换一批，重新选择');
    const clean = (Array.isArray(items) ? items : [])
        .filter((i) => i && i.name && Number(i.qty) > 0)
        .map((i) => ({
            dishId: String(i.dishId || ''),
            name: String(i.name).slice(0, 20),
            price: Math.max(0, Number(i.price) || 0),
            qty: Math.min(9, Math.max(1, Math.round(Number(i.qty) || 1))),
        }));
    if (!clean.length) throw new Error('购物车是空的，先加购餐品');
    if (getActiveFoodOrder(st)) throw new Error('已有进行中的外卖订单，先送达或取消');
    const addr = resolveFoodAddress(st, addrMode);

    const cur = st.wallet?.currency || '¥';
    const est = estimateFood(st, { merchantId, items: clean });
    if (!est) throw new Error('商家不存在或已换一批，重新选择');
    const balance = Number(st.wallet?.balance || 0);
    if (balance < est.total) throw new Error(`钱包余额不足（需 ${formatWorldMoney(est.total, cur)}，余额 ${formatWorldMoney(balance, cur)}）`);
    const pay = adjustWallet(-est.total, `外卖 · ${mer.name}`, { source: 'food' });
    if (!pay.ok) throw new Error(pay.error || '扣款失败');

    const giftNorm = giftPeer?.norm ? String(giftPeer.norm) : '';
    const giftName = giftPeer?.name ? String(giftPeer.name) : '';
    const order = {
        id: uid('fo'),
        merchantId,
        merchantName: mer.name,
        merchantCategory: mer.category,
        items: clean,
        subtotal: est.subtotal,
        deliveryFee: est.deliveryFee,
        total: est.total,
        currency: cur,
        addrMode: addrMode === 'here' ? 'here' : 'default',
        addrLabel: addr.label,
        addrDetail: addr.detail,
        giftNorm,
        giftName,
        status: 'active',
        createdAt: nowTs(st),
    };

    const m = stageMinutes(mer);
    startTimeline(st, {
        key: 'delivery_active',
        label: `外卖 · ${mer.name}`,
        steps: [
            { id: 'accept', label: '商家接单', minutes: m.accept },
            { id: 'cook', label: '商家备餐', minutes: m.cook },
            { id: 'pickup', label: '骑手取餐', minutes: m.pickup },
            { id: 'deliver', label: '骑手配送', minutes: m.deliver },
            { id: 'arrive', label: '送达', minutes: 0 },
        ],
        note: `${clean.map((i) => `${i.name}×${i.qty}`).join('、')} · ${formatMoney(est.total, cur)}`,
    });

    f.active = order;

    if (giftNorm) {
        appendChatMessage(giftNorm, {
            sender: 'user',
            kind: 'text',
            text: `给你点了「${mer.name}」的外卖：${clean.map((i) => `${i.name}×${i.qty}`).join('、')}，约 ${est.etaMin} 分钟后送到「${addr.label}」`,
            time: st.worldTime?.time || '',
            source: 'food',
        });
        recordPendingStoryEvent(`给「${giftName}」代点了外卖（${mer.name}：${clean.map((i) => `${i.name}×${i.qty}`).join('、')}，送到${addr.label}）`, { type: 'food', tier: 'core' });
    } else {
        recordPendingStoryEvent(`点了外卖（${mer.name}：${clean.map((i) => `${i.name}×${i.qty}`).join('、')}，送到${addr.label}）`, { type: 'food', tier: 'core' });
    }
    saveChatState();
    return order;
}

/**
 * 订单快照：按当前剧情时间声明式推导阶段（刷新 / 重开零补推成本）。
 * 推导到「送达」时自动落送达效果（入背包 / 徽章 / 事件），幂等。
 */
export function foodSnapshot(st) {
    const f = ensureFood(st);
    const order = f.active;
    if (!order || order.status !== 'active') return null;
    const tl = st?.geo?.timelines?.['delivery_active'];
    if (!tl) return null;
    const now = { date: st?.worldTime?.date || '', time: st?.worldTime?.time || '' };
    const stage = deriveTimelineStage(tl.startedWt, now, tl.steps);
    if (stage.finished) {
        // 送达效果只落一次（active 单在转 done 后 snapshot 返回 null，不再重入）
        if (!order.giftNorm) {
            for (const i of order.items) {
                upsertBackpackItem({ name: i.name, qty: i.qty, desc: `${order.merchantName} 外卖`, estimatedPrice: i.price, source: 'food' });
            }
        }
        order.status = 'done';
        order.finishedAt = nowTs(st);
        bumpAppBadge('food', 1);
        recordPendingStoryEvent(
            order.giftNorm
                ? `给「${order.giftName}」代点的外卖（${order.merchantName}）已送达「${order.addrLabel}」`
                : `外卖已送达「${order.addrLabel}」（${order.merchantName}：${order.items.map((i) => `${i.name}×${i.qty}`).join('、')}）`,
            { type: 'food', tier: 'core' },
        );
        notifyUi('外卖', order.giftNorm
            ? `给「${order.giftName}」代点的外卖已送达「${order.addrLabel}」`
            : `「${order.merchantName}」的外卖已送达「${order.addrLabel}」`, 'food');
        // 轻脉冲：BubbleSkin 桌面组件监听（白名单 food:delivered → status），送达分支 status 翻转天然单次
        try {
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('stll:event', { detail: { type: 'food:delivered', payload: { merchant: order.merchantName, addr: order.addrLabel, gift: order.giftName || '' } } }));
            }
        } catch { /* ignore */ }
        saveChatState();
        return { order, delivered: true, phaseIdx: 4, phaseLabel: foodPhaseLabel(4), snap: null };
    }
    const phaseIdx = Math.min(4, (Number(stage.idx) || 0) + 1);
    // 转场轻提示：进入配送只推一次（幂等标记持久化），用户切去别的 App 也能看到进度
    if (phaseIdx >= 3 && !order.notifiedRiding) {
        order.notifiedRiding = true;
        saveChatState();
        notifyUi('外卖', `骑手已取餐，正在配送「${order.merchantName}」的外卖`, 'food');
    }
    return {
        order,
        delivered: false,
        phaseIdx,
        phaseLabel: foodPhaseLabel(phaseIdx),
        snap: timelineSnapshot(st, 'delivery_active'),
    };
}

/** 手动推进：把剧情时钟推到下一转场边界，随后由 foodSnapshot 按新时间自动推导（含送达收尾） */
export function advanceFoodOrder(st) {
    const f = ensureFood(st);
    const order = f.active;
    if (!order || order.status !== 'active') return null;
    const tl = st?.geo?.timelines?.['delivery_active'];
    if (!tl) return null;
    const now = { date: st?.worldTime?.date || '', time: st?.worldTime?.time || '' };
    const stage = deriveTimelineStage(tl.startedWt, now, tl.steps);
    if (stage.finished) return null;
    const targetAcc = tl.steps.slice(0, stage.idx + 2).reduce((a, s) => a + s.minutes, 0);
    advanceStoryMinutes(st, Math.max(1, targetAcc - Math.max(0, stage.elapsedMin)));
    return foodSnapshot(st);
}

/**
 * 取消订单：限「骑手取餐前」（商家接单 / 备餐阶段），全额退款；
 * 取餐后（配送阶段起）不可取消。
 */
export function cancelFoodOrder(st) {
    const f = ensureFood(st);
    const order = f.active;
    if (!order || order.status !== 'active') return null;
    const tl = st?.geo?.timelines?.['delivery_active'];
    const now = { date: st?.worldTime?.date || '', time: st?.worldTime?.time || '' };
    const stage = tl ? deriveTimelineStage(tl.startedWt, now, tl.steps) : null;
    if (stage && Number(stage.idx) >= 2) throw new Error('骑手已取餐，无法取消');
    ensureGeo(st);
    delete st.geo.timelines['delivery_active'];
    adjustWallet(order.total, `外卖取消退款 · ${order.merchantName}`, { source: 'food' });
    order.status = 'refunded';
    order.finishedAt = nowTs(st);
    f.history.push(order);
    if (f.history.length > FOOD_HISTORY_MAX) f.history.splice(0, f.history.length - FOOD_HISTORY_MAX);
    f.active = null;
    recordPendingStoryEvent(`取消了「${order.merchantName}」的外卖订单，餐款已全额退回`, { type: 'food', tier: 'ambient' });
    saveChatState();
    return order;
}

/** 收下订单：送达单归档入历史 */
export function settleFoodOrder(st) {
    const f = ensureFood(st);
    const order = f.active;
    if (!order || order.status !== 'done') return null;
    order.status = 'settled';
    f.history.push(order);
    if (f.history.length > FOOD_HISTORY_MAX) f.history.splice(0, f.history.length - FOOD_HISTORY_MAX);
    f.active = null;
    saveChatState();
    return order;
}

/* ---------------- 注入片段（L5 同步层落地后与 geoPromptSnippet 拼接接入；不含金额明细） ---------------- */

export function foodPromptSnippet(st) {
    const order = getActiveFoodOrder(st);
    if (!order) return '';
    const parts = [`进行中外卖：${order.merchantName}（${order.items.map((i) => `${i.name}×${i.qty}`).join('、')}），送到「${order.addrLabel}」`];
    if (order.giftName) parts.push(`为${order.giftName}代点`);
    if (order.status === 'done') parts.push('已送达');
    else {
        const snap = foodSnapshot(st);
        if (snap?.phaseLabel) parts.push(`当前状态：${snap.phaseLabel}`);
    }
    return parts.join('；');
}
