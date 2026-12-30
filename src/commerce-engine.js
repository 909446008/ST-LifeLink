/**
 * ST-LifeLink · 淘宝与闲鱼核心交易引擎（商品流 / 原子下单 / 取件入包 / 砍价聊天 / AI 判决+代码原子退换货 / 闲鱼挂售回血）
 */

import { parseJsonLoose, uid, formatMoney, normalizeName, getActiveChatId } from './utils.js';
import { getChatState, saveChatState, adjustWallet, upsertBackpackItem, appendChatMessage, upsertContact, recordPendingStoryEvent } from './storage.js';
import { runLifeLinkAi } from './ai-router.js';
import { renderPromptMessages } from './prompts.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { tryDirectWriteMvuBalance } from './mvu-sync.js';
import { buildWorldContextSnippet } from './life-engine.js';
import { getShopState, getDefaultAddress, advanceOneOrderStep, LOGISTICS_STEPS } from './commerce-store.js';
import { bumpAppBadge } from './badges.js';
import { generateWeChatReply } from './wechat-engine.js';
import { emitDanmakuNotice } from './ui-danmaku.js';

export async function refreshShopFeed(platform = 'taobao', keyword = '') {
    const st = getChatState();
    const sh = getShopState();
    const cur = st.wallet.currency || '¥';
    const platName = platform === 'xianyu' ? '闲鱼二手' : '淘宝商城';
    const messages = renderPromptMessages('shopFeed', {
        platform: platName,
        keyword: String(keyword || '').trim() || '结合当前剧情推荐热门好物',
        currency: cur,
        context: buildWorldContextSnippet() || '现代都市日常生活',
    });
    const raw = await runLifeLinkAi({ task: 'commerce', messages, temperature: 0.9 });
    const parsed = parseJsonLoose(raw);
    const list = Array.isArray(parsed?.items) ? parsed.items : [];
    if (!list.length) throw new Error('未能刷出商品，请重试');

    const normalized = list.slice(0, 8).map((x) => ({
        id: uid(platform === 'xianyu' ? 'xyi' : 'tbi'),
        platform,
        title: String(x?.title || '神秘好物').trim().slice(0, 42),
        shop: String(x?.shop || (platform === 'xianyu' ? '同城个人卖家' : '优选小店')).trim().slice(0, 22),
        price: Math.max(1, Math.round((Number(x?.price) || 49) * 100) / 100),
        desc: String(x?.desc || '').trim().slice(0, 90),
        tag: String(x?.tag || (platform === 'xianyu' ? '九成新' : '包邮')).trim().slice(0, 8),
        sales: String(x?.sales || (platform === 'xianyu' ? '12人想要' : '月销 200+')).trim().slice(0, 16),
    }));
    if (platform === 'xianyu') sh.xyItems = normalized;
    else sh.tbItems = normalized;
    saveChatState();
    return normalized;
}

export function placeShopOrder({ platform = 'taobao', item, addressId = '', dealPrice = null, giftToNorm = '', giftToName = '', paidBy = '', chatId = '' }) {
    if (!item?.title) throw new Error('商品信息无效');
    const st = getChatState(chatId);
    const sh = getShopState(chatId);
    const cur = st.wallet.currency || '¥';
    const addr = sh.addresses.find((a) => a.id === addressId) || getDefaultAddress(chatId);
    const finalGiftNorm = giftToNorm || addr?.giftPeerNorm || '';
    const finalGiftName = giftToName || addr?.giftPeerName || '';
    const pay = Math.max(0.01, Math.round((Number(dealPrice ?? item.price) || 0) * 100) / 100);
    // 若由好友代付，则不扣用户余额
    if (!paidBy) {
        const res = adjustWallet(-pay, `${platform === 'xianyu' ? '闲鱼' : '淘宝'}${finalGiftName ? `送礼(${finalGiftName})` : '购买'} · ${item.title}`, { peer: finalGiftName || item.shop, source: platform, chatId });
        if (!res.ok) throw new Error(res.error || '余额不足，无法下单');
        tryDirectWriteMvuBalance(res.balance);
    }

    const timeStr = `${st.worldTime.date} ${st.worldTime.time || '09:00'}`;
    const order = {
        id: uid('ord'),
        platform,
        title: item.title,
        shop: item.shop || '商家',
        desc: item.desc || '',
        price: pay,
        statusIdx: 0,
        pickupCode: '',
        giftToNorm: finalGiftNorm,
        giftToName: finalGiftName,
        paidBy: String(paidBy || ''),
        addressSnapshot: finalGiftName
            ? { label: `送给 ${finalGiftName}`, receiver: finalGiftName, detail: addr?.detail || `${finalGiftName} 的收件地址` }
            : (addr ? { label: addr.label, receiver: addr.receiver, detail: addr.detail } : null),
        traces: [{ time: timeStr, text: `${paidBy ? `已由 ${paidBy} 代付下单` : '已下单'}，${finalGiftName ? `收礼人「${finalGiftName}」` : `收货地「${addr?.label || '默认地址'}」`}` }],
        bagItemId: '',
        afterSale: null, // { kind:'return'|'exchange', status:'returned'|'exchanged'|'rejected', reply }
        createdAt: Date.now(),
    };
    sh.tbOrders.unshift(order);
    if (sh.tbOrders.length > 60) sh.tbOrders = sh.tbOrders.slice(0, 60);
    if (paidBy) bumpAppBadge(platform === 'xianyu' ? 'xianyu' : 'taobao', 1, chatId);
    const evSummary = paidBy
        ? `${paidBy}帮你代付了${platform === 'xianyu' ? '闲鱼' : '淘宝'}商品「${item.title}」（${formatMoney(pay, cur)}）`
        : (finalGiftName
            ? `在${platform === 'xianyu' ? '闲鱼' : '淘宝'}买了「${item.title}」寄给${finalGiftName}（实付 ${formatMoney(pay, cur)}）`
            : `在${platform === 'xianyu' ? '闲鱼' : '淘宝'}下单了「${item.title}」（实付 ${formatMoney(pay, cur)}）`);
    recordPendingStoryEvent(evSummary, {
        type: 'commerce', tier: 'core', mvuHint: paidBy ? '' : `余额减少 ${formatMoney(pay, cur)}`, chatId,
    });
    saveChatState();
    if (!chatId || chatId === getActiveChatId()) syncPromptInjectionToST();
    return order;
}

export function stepOrderLogistics(orderId) {
    const st = getChatState();
    const sh = getShopState();
    const ord = sh.tbOrders.find((o) => o.id === orderId);
    if (!ord) return null;
    const tStr = `${st.worldTime.date} ${st.worldTime.time || '09:00'}`;
    if (!advanceOneOrderStep(ord, tStr)) return ord;
    if (ord.statusIdx === 4) {
        bumpAppBadge(ord.platform === 'xianyu' ? 'xianyu' : 'taobao', 1);
        recordPendingStoryEvent(
            ord.giftToName ? `寄给${ord.giftToName}的礼物「${ord.title}」已送达待签收` : `快递「${ord.title}」已到站待取，取件码 ${ord.pickupCode}`,
            { type: 'commerce', tier: 'core' },
        );
        syncPromptInjectionToST();
    }
    saveChatState();
    return ord;
}

export async function confirmOrderPickup(orderId) {
    const st = getChatState();
    const sh = getShopState();
    const ord = sh.tbOrders.find((o) => o.id === orderId);
    if (!ord || ord.statusIdx >= 5) return null;
    ord.statusIdx = 5;
    const tStr = `${st.worldTime.date} ${st.worldTime.time || '09:00'}`;
    if (ord.giftToName) {
        ord.traces.unshift({ time: tStr, text: `${ord.giftToName} 已签收你寄出的礼物「${ord.title}」` });
        const peer = st.contacts.find((c) => c.norm === normalizeName(ord.giftToNorm || ord.giftToName));
        if (peer) {
            const gain = Math.max(2, Math.min(8, Math.round(2 + Math.log10(Math.max(10, ord.price)) * 2)));
            upsertContact({ name: peer.name, affection: (Number(peer.affection) || 50) + gain });
            recordPendingStoryEvent(`寄给${peer.name}的礼物「${ord.title}」已签收，好感 +${gain}`, { type: 'commerce', tier: 'core' });
            saveChatState(); syncPromptInjectionToST();
            // 异步触发好友在微信主动发晒礼/感谢/吐槽消息（锁原始会话，绝不串会话）
            const originChatId = getActiveChatId();
            generateWeChatReply(peer, {
                kind: 'text',
                text: `（系统触发：你刚拆开用户网购寄给你的快递礼物「${ord.title}」，价值 ${formatMoney(ord.price, st.wallet.currency || '¥')}，简介：${ord.desc || '无'}。请按你的性格主动发 1~2 条微信给用户反馈收礼心情）`,
            }).then((reply) => {
                const lines = (reply?.messages || []).filter((m) => m?.text).slice(0, 2);
                if (!lines.length) lines.push({ text: `刚收到你寄的「${ord.title}」啦，谢谢你！` });
                lines.forEach((m) => appendChatMessage(peer.norm, { sender: 'npc', kind: 'text', text: m.text, unread: true }, originChatId));
                if (getActiveChatId() === originChatId) {
                    emitDanmakuNotice({ app: 'wechat', title: `${peer.name} 收到礼物`, body: lines[0].text.slice(0, 38), peerNorm: peer.norm });
                }
            }).catch(() => {
                appendChatMessage(peer.norm, { sender: 'npc', kind: 'text', text: `快递收到了！你寄的「${ord.title}」我拆开看了，真有心。`, unread: true }, originChatId);
                if (getActiveChatId() === originChatId) {
                    emitDanmakuNotice({ app: 'wechat', title: `${peer.name} 收到礼物`, body: `拆开了你寄的「${ord.title}」`, peerNorm: peer.norm });
                }
            });
            return { order: ord, giftDelivered: true, peerName: peer.name };
        }
        saveChatState(); syncPromptInjectionToST();
        return { order: ord, giftDelivered: true, peerName: ord.giftToName };
    }
    ord.traces.unshift({ time: tStr, text: `已凭取件码 ${ord.pickupCode || '本人'} 签收并收入背包` });
    const bag = upsertBackpackItem({ name: ord.title, qtyDelta: 1, desc: ord.desc || `购自 ${ord.shop}`, estimatedPrice: ord.price, source: ord.platform });
    ord.bagItemId = bag?.id || '';
    recordPendingStoryEvent(`取回了快递「${ord.title}」并放入背包`, {
        type: 'commerce', tier: 'core', mvuHint: `背包新增物品「${ord.title}」`,
    });
    saveChatState(); syncPromptInjectionToST();
    return { order: ord, bagItem: bag };
}

export async function sendCommerceChat({ chatKey, role, itemTitle, price, floorPrice, text }) {
    const st = getChatState();
    const sh = getShopState();
    if (!Array.isArray(sh.chats[chatKey])) sh.chats[chatKey] = [];
    const list = sh.chats[chatKey];
    const tStr = st.worldTime.time || '09:00';
    list.push({ sender: 'user', text: String(text || '').trim(), time: tStr });
    const history = list.slice(-10).map((m) => `${m.sender === 'user' ? '用户' : '对方'}：${m.text}`).join('\n');
    const messages = renderPromptMessages('shopChat', {
        role, item: itemTitle, price: String(price), floor: String(floorPrice || Math.round(price * 0.72)),
        history, text, context: buildWorldContextSnippet() || '日常生活',
    });
    const raw = await runLifeLinkAi({ task: 'commerce', messages, temperature: 0.85 });
    const parsed = parseJsonLoose(raw);
    let replies = [];
    if (Array.isArray(parsed?.messages) && parsed.messages.length) {
        replies = parsed.messages.slice(0, 3);
    } else {
        const rawStr = String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        const looksJson = /^\s*[{[]/.test(rawStr) || /"(?:messages|deal|leave)"\s*:/.test(rawStr);
        replies = [(!looksJson && rawStr ? rawStr.slice(0, 80) : '好的，我看一下')];
    }
    const deal = Number(parsed?.deal) > 0 ? Math.round(Number(parsed.deal) * 100) / 100 : 0;
    replies.forEach((r, idx) => {
        list.push({ sender: 'peer', text: String(r).trim(), time: tStr, deal: idx === replies.length - 1 ? deal : 0 });
    });
    if (list.length > 60) sh.chats[chatKey] = list.slice(-60);
    saveChatState();
    return { replies, deal, leave: Boolean(parsed?.leave) };
}

/**
 * AI 判决 + 代码原子执行退货 / 换货（绝不靠 AI 编造余额与背包变更）
 */
export async function applyAfterSale({ orderId, kind = 'return', reason = '' }) {
    const st = getChatState();
    const sh = getShopState();
    const cur = st.wallet.currency || '¥';
    const ord = sh.tbOrders.find((o) => o.id === orderId);
    if (!ord) throw new Error('订单不存在');
    const messages = renderPromptMessages('afterSale', {
        item: ord.title, price: formatMoney(ord.price, cur),
        kind: kind === 'exchange' ? '换货' : '退货退款',
        reason: reason || '不太合适，想申请售后',
        shop: ord.shop, context: buildWorldContextSnippet() || '日常生活',
    });
    const raw = await runLifeLinkAi({ task: 'commerce', messages, temperature: 0.7 });
    const p = parseJsonLoose(raw) || {};
    const approve = Boolean(p.approve);
    const reply = String(p.reply || (approve ? '好的，已为您通过售后申请。' : '抱歉，暂不符合退换条件。')).trim().slice(0, 120);

    if (!approve) {
        ord.afterSale = { kind, status: 'rejected', reply, at: Date.now() };
        saveChatState();
        return { approve: false, reply };
    }

    // 代码原子扣减旧背包物品（若已签收入包）
    if (ord.statusIdx >= 5) {
        const bag = st.backpack.find((x) => (ord.bagItemId && x.id === ord.bagItemId) || x.name === ord.title);
        if (bag && bag.qty > 0) {
            bag.qty = Math.max(0, bag.qty - 1);
            if (bag.qty === 0) bag.status = 'sold';
        }
    }

    if (kind === 'return') {
        const refund = Math.max(0.01, Math.min(ord.price, Number(p.refund) > 0 ? Number(p.refund) : ord.price));
        const r = adjustWallet(refund, `售后退款 · ${ord.title}`, { peer: ord.shop, source: ord.platform });
        if (r.ok) tryDirectWriteMvuBalance(r.balance);
        ord.afterSale = { kind, status: 'returned', reply, refund, at: Date.now() };
        recordPendingStoryEvent(`「${ord.title}」退货成功，退款 ${formatMoney(refund, cur)} 已退回零钱`, {
            type: 'commerce', tier: 'core', mvuHint: `余额增加 ${formatMoney(refund, cur)}；背包减少「${ord.title}」`,
        });
    } else {
        const repName = String(p.replacement?.name || `${ord.title}（换新款）`).trim().slice(0, 40);
        const repDesc = String(p.replacement?.desc || '售后换货新发').trim().slice(0, 80);
        const repPrice = Number(p.replacement?.price) > 0 ? Number(p.replacement.price) : ord.price;
        upsertBackpackItem({ name: repName, qtyDelta: 1, desc: repDesc, estimatedPrice: repPrice, source: ord.platform });
        ord.afterSale = { kind, status: 'exchanged', reply, replacementName: repName, at: Date.now() };
        recordPendingStoryEvent(`「${ord.title}」换货成功，换得「${repName}」`, {
            type: 'commerce', tier: 'core', mvuHint: `背包中「${ord.title}」已更换为「${repName}」`,
        });
    }
    saveChatState(); syncPromptInjectionToST();
    return { approve: true, reply, afterSale: ord.afterSale };
}

export function listItemToXianyu({ bagItemId, price, desc = '' }) {
    const st = getChatState();
    const sh = getShopState();
    const bag = st.backpack.find((x) => x.id === bagItemId && x.qty > 0 && x.status !== 'sold');
    if (!bag) throw new Error('背包中找不到该物品');
    const activeListed = sh.xyListings.filter((x) => x.bagItemId === bag.id && x.status === 'active').length;
    if (activeListed >= (Number(bag.qty) || 1)) {
        throw new Error(`「${bag.name}」可用数量 (${bag.qty}) 已全部在售中，请勿重复挂单`);
    }
    const listing = {
        id: uid('xyl'),
        bagItemId: bag.id,
        name: bag.name,
        price: Math.max(1, Math.round(Number(price) * 100) / 100),
        desc: String(desc || bag.desc || '闲置转手').trim().slice(0, 100),
        status: 'active', // active | sold | off
        buyers: [], // { id, name, style, offer, maxPrice, chatKey }
        createdAt: Date.now(),
    };
    sh.xyListings.unshift(listing);
    saveChatState();
    return listing;
}

export async function summonXianyuBuyers(listingId) {
    const st = getChatState();
    const sh = getShopState();
    const l = sh.xyListings.find((x) => x.id === listingId && x.status === 'active');
    if (!l) throw new Error('该宝贝已不在架上');
    const messages = renderPromptMessages('xianyuBuyers', {
        item: l.name, price: String(l.price), desc: l.desc,
        currency: st.wallet.currency || '¥', context: buildWorldContextSnippet() || '日常生活',
    });
    const raw = await runLifeLinkAi({ task: 'commerce', messages, temperature: 0.92 });
    const parsed = parseJsonLoose(raw);
    const arr = Array.isArray(parsed?.buyers) ? parsed.buyers : [];
    if (!arr.length) throw new Error('暂时还没刷出新买家，稍后再试');
    const added = [];
    for (const b of arr.slice(0, 3)) {
        const bid = uid('xyb');
        const chatKey = `xyl_${l.id}_${bid}`;
        const offer = Math.max(1, Math.round((Number(b?.offer) || l.price * 0.8) * 100) / 100);
        const buyer = {
            id: bid, name: String(b?.name || '同城买家').trim().slice(0, 18),
            style: String(b?.style || '砍价').trim().slice(0, 8),
            offer, maxPrice: Math.max(offer, Math.round((Number(b?.maxPrice) || l.price) * 100) / 100),
            chatKey,
        };
        l.buyers.unshift(buyer);
        sh.chats[chatKey] = [{ sender: 'peer', text: String(b?.message || `老板，${offer} 出不出？`).trim(), time: st.worldTime.time || '09:00', deal: offer }];
        added.push(buyer);
    }
    if (added.length) bumpAppBadge('xianyu', added.length);
    saveChatState();
    return added;
}

export function acceptXianyuOffer(listingId, buyerId, finalPrice = null) {
    const st = getChatState();
    const sh = getShopState();
    const cur = st.wallet.currency || '¥';
    const l = sh.xyListings.find((x) => x.id === listingId && x.status === 'active');
    if (!l) throw new Error('宝贝已售出或下架');
    const b = l.buyers.find((x) => x.id === buyerId);
    const pay = Math.max(1, Math.round((Number(finalPrice ?? b?.offer ?? l.price) || l.price) * 100) / 100);
    const bag = st.backpack.find((x) => x.id === l.bagItemId && x.qty > 0 && x.status !== 'sold');
    if (!bag) {
        l.status = 'off';
        saveChatState();
        throw new Error('背包中已无该物品，挂单已自动下架');
    }
    bag.qty = Math.max(0, bag.qty - 1);
    if (bag.qty === 0) {
        bag.status = 'sold';
        sh.xyListings.forEach((x) => { if (x.id !== l.id && x.bagItemId === bag.id && x.status === 'active') x.status = 'off'; });
    }
    l.status = 'sold'; l.soldPrice = pay; l.soldTo = b?.name || '闲鱼买家';
    const r = adjustWallet(pay, `闲鱼回血 · ${l.name}`, { peer: l.soldTo, source: 'xianyu' });
    if (r.ok) tryDirectWriteMvuBalance(r.balance);
    recordPendingStoryEvent(`在闲鱼把「${l.name}」卖给了${l.soldTo}，回血 ${formatMoney(pay, cur)}`, {
        type: 'commerce', tier: 'core', mvuHint: `余额增加 ${formatMoney(pay, cur)}；背包减少「${l.name}」`,
    });
    saveChatState(); syncPromptInjectionToST();
    return { listing: l, pay };
}

export async function runProactiveCommerceEvent() {
    const st = getChatState();
    const sh = getShopState();
    const inTransit = sh.tbOrders.find((o) => o.statusIdx < 4 && o.afterSale?.status !== 'returned');
    if (inTransit) {
        stepOrderLogistics(inTransit.id);
        const stage = LOGISTICS_STEPS[inTransit.statusIdx];
        const isXy = inTransit.platform === 'xianyu';
        const body = inTransit.statusIdx === 4 ? `「${inTransit.title}」已到站，取件码 ${inTransit.pickupCode}` : `「${inTransit.title}」物流更新：${stage}`;
        return { app: isXy ? 'xianyu' : 'taobao', subView: isXy ? 'bought' : 'orders', title: isXy ? '闲鱼物流提醒' : '淘宝物流提醒', body };
    }
    const activeListing = sh.xyListings.find((x) => x.status === 'active');
    if (activeListing) {
        const added = await summonXianyuBuyers(activeListing.id);
        const first = added[0];
        if (first) return { app: 'xianyu', subView: 'mine', title: `闲鱼 · ${first.name}`, body: `咨询「${activeListing.name}」，出价 ${formatMoney(first.offer, st.wallet.currency || '¥')}` };
    }
    return null;
}
