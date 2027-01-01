/**
 * ST-LifeLink · 全应用转发到微信 & 好友代付闭环引擎
 * 支持现实时间代付有效期、自动过期取消、用户主动取消、失败重试、防跨会话串写与竞态锁
 */

import { getActiveChatId } from './utils.js';
import { formatWorldMoney } from './world-profile-session.js';
import { getChatState, saveChatState, appendChatMessage, upsertContact, recordPendingStoryEvent } from './storage.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { openFormDialog } from './ui-dialog.js';
import { generateWeChatReply } from './wechat-engine.js';
import { placeShopOrder } from './commerce-engine.js';
import { emitDanmakuNotice } from './ui-danmaku.js';

const SOURCE_LABEL = { taobao: '淘宝好物', xianyu: '闲鱼二手', tieba: '贴吧热帖', douyin: '抖音视频' };

export const PAY_TTL_OPTIONS = [
    { value: '120', label: '2 小时内有效（推荐）' },
    { value: '30', label: '30 分钟内有效' },
    { value: '1440', label: '24 小时内有效' },
    { value: '0', label: '不限时（仅手动取消）' },
];

export function formatPayRemaining(expiresAt, now = Date.now()) {
    const exp = Number(expiresAt) || 0;
    if (exp <= 0) return '不限时';
    const rem = exp - now;
    if (rem <= 0) return '已超时';
    const totalMin = Math.ceil(rem / 60000);
    if (totalMin < 1) return '不足 1 分钟';
    if (totalMin < 60) return `剩余 ${totalMin} 分钟`;
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return m > 0 ? `剩余 ${h} 小时 ${m} 分` : `剩余 ${h} 小时`;
}

/**
 * 扫描并自动关闭当前会话中已超时的待代付卡片（按现实时间计算）
 */
export function expireOverduePayRequests(st = getChatState(), now = Date.now()) {
    if (!st?.chats) return 0;
    let count = 0;
    for (const msgs of Object.values(st.chats)) {
        if (!Array.isArray(msgs)) continue;
        for (const m of msgs) {
            const c = m?.card;
            if (m?.kind === 'pay_request' && c && c.payStatus === 'pending' && Number(c.expiresAt) > 0 && now >= Number(c.expiresAt)) {
                c.payStatus = 'expired';
                c.endedAt = now;
                count++;
            }
        }
    }
    if (count > 0) saveChatState();
    return count;
}

export function cancelPayRequest(peerNorm, msgId, { chatId = '', notify = null, rerender = null } = {}) {
    const st = getChatState(chatId);
    const msg = (st.chats[peerNorm] || []).find((x) => x.id === msgId);
    const c = msg?.card;
    if (!c || (c.payStatus !== 'pending' && c.payStatus !== 'failed')) return false;
    c.payStatus = 'cancelled';
    c.endedAt = Date.now();
    c.errorMsg = '';
    const peer = (st.contacts || []).find((x) => x.norm === peerNorm);
    recordPendingStoryEvent(`主动取消了请${peer?.name || '好友'}代付「${c.title}」的申请`, { type: 'commerce', tier: 'ambient', chatId });
    saveChatState();
    if (!chatId || getActiveChatId() === chatId) {
        syncPromptInjectionToST();
        notify?.('已取消代付');
        rerender?.();
    }
    return true;
}

export async function runPayRequestDecision({ chatId, peerNorm, msgId, rerender = null, notify = null }) {
    const st = getChatState(chatId);
    const peer = (st.contacts || []).find((x) => x.norm === peerNorm);
    const sentMsg = (st.chats[peerNorm] || []).find((x) => x.id === msgId);
    const cardData = sentMsg?.card;
    if (!peer || !sentMsg || !cardData) return false;
    const isPayReq = sentMsg.kind === 'pay_request';
    const cur = st.wallet.currency || '¥';

    if (isPayReq && cardData.payStatus === 'failed') {
        cardData.payStatus = 'pending';
        cardData.errorMsg = '';
        if (Number(cardData.ttlMinutes) > 0 && (!cardData.expiresAt || Date.now() >= cardData.expiresAt)) {
            cardData.expiresAt = Date.now() + Number(cardData.ttlMinutes) * 60000;
        }
        saveChatState();
        if (getActiveChatId() === chatId) rerender?.();
    }

    try {
        const reply = await generateWeChatReply(peer, {
            kind: isPayReq ? 'pay_request' : 'share_card',
            card: cardData,
            text: cardData.note,
        });
        const curSt = getChatState(chatId);
        const liveMsg = (curSt.chats[peerNorm] || []).find((x) => x.id === msgId);
        const liveCard = liveMsg?.card;
        if (reply?.affectionDelta) {
            upsertContact({ name: peer.name, affection: (peer.affection ?? 50) + reply.affectionDelta }, chatId);
        }
        if (isPayReq && liveCard) {
            // 竞态防线：AI 回复期间若用户已主动取消或现实时间已到期，严禁偷偷下单
            if (liveCard.payStatus === 'pending' && Number(liveCard.expiresAt) > 0 && Date.now() >= Number(liveCard.expiresAt)) {
                liveCard.payStatus = 'expired';
                liveCard.endedAt = Date.now();
            }
            if (liveCard.payStatus === 'pending') {
                const approved = reply?.payForOrderDecision === 'pay';
                if (approved && liveCard.item) {
                    const ord = placeShopOrder({
                        platform: liveCard.source === 'xianyu' ? 'xianyu' : 'taobao',
                        item: liveCard.item,
                        dealPrice: liveCard.price,
                        paidBy: peer.name,
                        chatId,
                    });
                    liveCard.payStatus = 'paid';
                    liveCard.paidBy = peer.name;
                    liveCard.orderId = ord.id;
                    liveCard.endedAt = Date.now();
                    if (getActiveChatId() === chatId) {
                        emitDanmakuNotice({
                            app: 'wechat',
                            title: `${peer.name} 已为你代付`,
                            body: `${liveCard.title} (${formatWorldMoney(liveCard.price, cur)}) 已下单`,
                            peerNorm: peer.norm,
                        });
                    }
                } else {
                    liveCard.payStatus = 'refused';
                    liveCard.endedAt = Date.now();
                    recordPendingStoryEvent(`请${peer.name}代付「${liveCard.title}」，对方婉拒了`, { type: 'commerce', tier: 'ambient', chatId });
                }
            }
            saveChatState();
        }
        const stillSameChat = getActiveChatId() === chatId;
        const lines = (reply?.messages || []).filter((m) => m?.text).slice(0, 3);
        if (!isPayReq || liveCard?.payStatus === 'paid' || liveCard?.payStatus === 'refused') {
            for (const m of lines) appendChatMessage(peer.norm, { sender: 'npc', kind: 'text', text: m.text, unread: !stillSameChat }, chatId);
        }
        if (!isPayReq) {
            recordPendingStoryEvent(`在微信把${cardData.sourceLabel}「${cardData.title}」转发给了${peer.name}`, { type: 'wechat', tier: 'ambient', chatId });
        }
        saveChatState();
        if (stillSameChat) { syncPromptInjectionToST(); rerender?.(); }
        return true;
    } catch (err) {
        if (isPayReq && sentMsg?.card?.payStatus === 'pending') {
            sentMsg.card.payStatus = 'failed';
            sentMsg.card.errorMsg = String(err?.message || '网络异常').slice(0, 80);
            saveChatState();
        }
        if (getActiveChatId() === chatId) {
            notify?.(`好友回复失败：${err.message}`, 'error');
            rerender?.();
        }
        return false;
    }
}

export async function openShareToWeChatDialog({
    source = 'taobao', title = '', subtitle = '', price = 0, shop = '', desc = '', item = null,
    allowPayForMe = false, openWeChatWith = null, rerender = null, notify = null,
}) {
    const originChatId = getActiveChatId();
    const st = getChatState(originChatId);
    const cur = st.wallet.currency || '¥';
    const friends = (st.contacts || []).filter((c) => c.status === 'friend');
    if (!friends.length) { notify?.('暂无微信好友，请先去通讯录添加好友', 'error'); return false; }

    const fields = [{
        name: 'peer', label: '发给哪位好友', type: 'select', value: friends[0].norm,
        options: friends.map((f) => ({ value: f.norm, label: `${f.name}（好感 ${f.affection ?? 50}）` })),
    }];
    if (allowPayForMe) {
        fields.push(
            {
                name: 'mode', label: '发送方式', type: 'select', value: 'share',
                options: [
                    { value: 'share', label: '转发分享（问意见 / 种草）' },
                    { value: 'pay_request', label: `发起好友代付（${formatWorldMoney(price, cur)}）` },
                ],
            },
            { name: 'ttl', label: '代付有效期（现实时间）', type: 'select', value: '120', options: PAY_TTL_OPTIONS, visibleWhen: (vals) => vals.mode === 'pay_request' },
        );
    }
    fields.push({ name: 'note', label: '附言（可选）', placeholder: allowPayForMe ? '如：帮我看看好看吗 / 帮我代付一下嘛' : '如：快看这个笑死我了' });

    const res = await openFormDialog({
        title: allowPayForMe ? `转发或请代付 · ${title.slice(0, 14)}` : `转发到微信 · ${SOURCE_LABEL[source] || '内容'}`,
        fields,
        submitText: '发送到微信',
    });
    if (!res) return false;

    const peer = friends.find((f) => f.norm === res.peer) || friends[0];
    const isPayReq = allowPayForMe && res.mode === 'pay_request';
    const ttlMinutes = isPayReq ? Math.max(0, Number(res.ttl) || 0) : 0;
    const now = Date.now();
    const cardData = {
        source, sourceLabel: SOURCE_LABEL[source] || '分享',
        title: String(title || '').slice(0, 56), subtitle: String(subtitle || shop || '').slice(0, 60),
        price: Number(price) || 0, shop: String(shop || '').slice(0, 28),
        desc: String(desc || '').slice(0, 90), note: String(res.note || '').trim().slice(0, 80),
        item: item ? { title: item.title, shop: item.shop, price: item.price, desc: item.desc, platform: source } : null,
        payStatus: isPayReq ? 'pending' : '', // pending | paid | refused | self_paid | cancelled | expired | failed
        paidBy: '', orderId: '', errorMsg: '',
        createdAt: now, ttlMinutes, expiresAt: ttlMinutes > 0 ? now + ttlMinutes * 60000 : 0,
    };

    const sentMsg = appendChatMessage(peer.norm, {
        sender: 'user', kind: isPayReq ? 'pay_request' : 'share_card',
        text: cardData.note || cardData.title, card: cardData,
    }, originChatId);
    notify?.(isPayReq ? `已向 ${peer.name} 发起代付，正在等待回复…` : `已转发给 ${peer.name}`);
    if (typeof openWeChatWith === 'function') openWeChatWith(peer.norm);
    else rerender?.();

    await runPayRequestDecision({ chatId: originChatId, peerNorm: peer.norm, msgId: sentMsg.id, rerender, notify });
    return true;
}
