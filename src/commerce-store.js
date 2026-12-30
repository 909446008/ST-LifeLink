/**
 * ST-LifeLink · 淘宝与闲鱼会话状态仓（多收货地址 / 物流阶段与取件码 / 推进一天自动走物流）
 */

import { getSTContext, uid } from './utils.js';
import { getChatState, saveChatState, recordPendingStoryEvent } from './storage.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { registerDayAdvanceHook } from './world-clock.js';
import { bumpAppBadge } from './badges.js';

export const LOGISTICS_STEPS = ['已下单', '已发货', '运输中', '派件中', '待取件', '已签收'];

export function makePickupCode() {
    const a = 1 + Math.floor(Math.random() * 9);
    const b = 1 + Math.floor(Math.random() * 5);
    const c = String(100 + Math.floor(Math.random() * 899));
    return `${a}-${b}-${c}`;
}

export function getShopState(chatId = '') {
    const st = getChatState(chatId);
    if (!st.shop || typeof st.shop !== 'object') {
        const user = getSTContext()?.name1 || '我';
        st.shop = {
            addresses: [
                { id: uid('addr'), label: '默认住处', receiver: user, phone: '138****0000', detail: '当前住所快递柜 / 门口驿站', isDefault: true },
            ],
            tbItems: [],
            tbOrders: [],
            xyItems: [],
            xyListings: [],
            chats: {}, // chatKey -> [{ sender:'user'|'peer', text, time, deal }]
        };
    }
    const sh = st.shop;
    if (!Array.isArray(sh.addresses)) sh.addresses = [];
    if (!Array.isArray(sh.tbItems)) sh.tbItems = [];
    if (!Array.isArray(sh.tbOrders)) sh.tbOrders = [];
    if (!Array.isArray(sh.xyItems)) sh.xyItems = [];
    if (!Array.isArray(sh.xyListings)) sh.xyListings = [];
    if (!sh.chats || typeof sh.chats !== 'object') sh.chats = {};
    return sh;
}

export function getDefaultAddress(chatId = '') {
    const sh = getShopState(chatId);
    return sh.addresses.find((a) => a.isDefault) || sh.addresses[0] || null;
}

export function upsertAddress(partial, chatId = '') {
    const sh = getShopState(chatId);
    if (partial.isDefault) sh.addresses.forEach((a) => { a.isDefault = false; });
    const existing = partial.id ? sh.addresses.find((a) => a.id === partial.id) : null;
    if (existing) {
        Object.assign(existing, {
            label: String(partial.label || existing.label).trim(),
            receiver: String(partial.receiver || existing.receiver).trim(),
            phone: String(partial.phone || existing.phone).trim(),
            detail: String(partial.detail || existing.detail).trim(),
            giftPeerNorm: partial.giftPeerNorm !== undefined ? String(partial.giftPeerNorm || '') : (existing.giftPeerNorm || ''),
            giftPeerName: partial.giftPeerName !== undefined ? String(partial.giftPeerName || '') : (existing.giftPeerName || ''),
            isDefault: Boolean(partial.isDefault ?? existing.isDefault),
        });
    } else {
        sh.addresses.push({
            id: uid('addr'),
            label: String(partial.label || '新地址').trim(),
            receiver: String(partial.receiver || getSTContext()?.name1 || '我').trim(),
            phone: String(partial.phone || '138****0000').trim(),
            detail: String(partial.detail || '').trim(),
            giftPeerNorm: String(partial.giftPeerNorm || ''),
            giftPeerName: String(partial.giftPeerName || ''),
            isDefault: sh.addresses.length === 0 || Boolean(partial.isDefault),
        });
    }
    saveChatState();
    return sh.addresses;
}

export function removeAddress(addrId, chatId = '') {
    const sh = getShopState(chatId);
    sh.addresses = sh.addresses.filter((a) => a.id !== addrId);
    if (sh.addresses.length && !sh.addresses.some((a) => a.isDefault)) sh.addresses[0].isDefault = true;
    saveChatState();
}

/**
 * 推进单个订单的一步物流（已下单->已发货->运输中->派件中->待取件），到待取件时生成取件码
 */
export function advanceOneOrderStep(order, timeStr) {
    if (!order || order.statusIdx >= 4 || order.afterSale?.status === 'returned') return false;
    order.statusIdx = Math.min(4, (Number(order.statusIdx) || 0) + 1);
    const label = LOGISTICS_STEPS[order.statusIdx];
    let note = `${label}`;
    if (order.statusIdx === 1) note = `商家「${order.shop}」已打包发出`;
    else if (order.statusIdx === 2) note = '包裹已到达本市分拨中心';
    else if (order.statusIdx === 3) note = '快递员正在派送途中';
    else if (order.statusIdx === 4) {
        if (!order.pickupCode) order.pickupCode = makePickupCode();
        note = order.giftToName
            ? `礼物已送达「${order.giftToName}」所在驿站，待对方查收`
            : `已存入「${order.addressSnapshot?.label || '驿站'}」，取件码 ${order.pickupCode}`;
    }
    order.traces = order.traces || [];
    order.traces.unshift({ time: timeStr, text: note });
    return true;
}

registerDayAdvanceHook((st, nextDate) => {
    const sh = st.shop;
    if (!sh || !Array.isArray(sh.tbOrders)) return '';
    let arrived = 0;
    let moved = 0;
    const tStr = `${nextDate} ${st.worldTime?.time || '09:00'}`;
    for (const ord of sh.tbOrders) {
        if (ord.statusIdx < 4 && ord.afterSale?.status !== 'returned') {
            if (advanceOneOrderStep(ord, tStr)) {
                moved++;
                if (ord.statusIdx === 4) {
                    arrived++;
                    bumpAppBadge(ord.platform === 'xianyu' ? 'xianyu' : 'taobao', 1);
                    recordPendingStoryEvent(
                        ord.giftToName ? `寄给${ord.giftToName}的礼物「${ord.title}」已送达` : `快递「${ord.title}」已到站待取，取件码 ${ord.pickupCode}`,
                        { type: 'commerce', tier: 'core' },
                    );
                }
            }
        }
    }
    if (arrived > 0) syncPromptInjectionToST();
    if (arrived > 0) return `${arrived} 件快递已到站（含取件码）`;
    if (moved > 0) return `${moved} 件在途包裹更新了物流`;
    return '';
});
