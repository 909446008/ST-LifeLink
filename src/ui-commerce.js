/**
 * ST-LifeLink · 淘宝 & 闲鱼 UI（多收货地址 / 剧情物流取件码 / 商家买家聊天砍价 / AI 退换货闭环 / 背包挂闲鱼回血）
 */

import { escapeHtml, bindSoftConfirm } from './utils.js';
import { formatWorldMoney } from './world-profile-session.js';
import { getChatState, saveChatState, registerSessionResetHook } from './storage.js';
import { openFormDialog } from './ui-dialog.js';
import { getShopState, getDefaultAddress, upsertAddress, removeAddress, LOGISTICS_STEPS } from './commerce-store.js';
import {
    placeShopOrder, stepOrderLogistics, confirmOrderPickup,
    listItemToXianyu, acceptXianyuOffer,
} from './commerce-engine.js';
import { enqueueShopFeed, enqueueCommerceChat, enqueueAfterSale, enqueueSummonXianyuBuyers } from './gate-wiring.js';
import { clearAppBadge } from './badges.js';
import { openShareToWeChatDialog } from './share-to-wechat.js';
import { attachUniversalUpload, attachmentSummary } from './attachment-bridge.js';

let tbTab = 'shop'; // shop | orders | addr
let xyTab = 'market'; // market | mine | bought
let tbKeyword = '';
let xyKeyword = '';
let activeChatCtx = null;

export function setCommerceSubView(app, tab) {
    if (app === 'taobao' && ['shop', 'orders', 'addr'].includes(tab)) tbTab = tab;
    if (app === 'xianyu' && ['market', 'mine', 'bought'].includes(tab)) xyTab = tab;
    activeChatCtx = null;
}

registerSessionResetHook(() => {
    tbTab = 'shop'; xyTab = 'market'; tbKeyword = ''; xyKeyword = ''; activeChatCtx = null;
});

function renderCommerceChatPane(root, ctx, { rerender, notify }) {
    const st = getChatState();
    const sh = getShopState();
    const cur = st.wallet.currency || '¥';
    const msgs = sh.chats[ctx.chatKey] || [];
    const lastDeal = [...msgs].reverse().find((m) => m.deal > 0)?.deal || 0;

    root.innerHTML = `
        <div class="ll-pane" style="padding:0; gap:0; overflow:hidden;">
            <div class="ll-chat-head">
                <div style="display:flex; align-items:center; gap:8px; min-width:0;">
                    <button type="button" class="ll-btn-xs" id="ll-cc-back">‹ 返回</button>
                    <div class="ll-chat-title">
                        <b>${escapeHtml(ctx.title)}</b>
                        <span class="ll-chat-sub">${escapeHtml(ctx.item)} · ${escapeHtml(formatWorldMoney(ctx.price, cur))}</span>
                    </div>
                </div>
                ${lastDeal > 0 && ctx.onDeal ? `<button type="button" class="ll-btn-xs ll-btn-pri" id="ll-cc-deal">按 ${escapeHtml(formatWorldMoney(lastDeal, cur))} 成交</button>` : ''}
            </div>
            <div class="ll-chat-feed" id="ll-cc-feed"></div>
            <div class="ll-chat-composer">
                <input class="ll-input" id="ll-cc-in" placeholder="发消息沟通或还价…" />
                <button type="button" class="ll-btn-pri" id="ll-cc-send">发送</button>
            </div>
        </div>
    `;
    root.querySelector('#ll-cc-back').onclick = () => { activeChatCtx = null; rerender(); };
    const dealBtn = root.querySelector('#ll-cc-deal');
    if (dealBtn) dealBtn.onclick = () => { ctx.onDeal(lastDeal); activeChatCtx = null; rerender(); };

    const feed = root.querySelector('#ll-cc-feed');
    if (!msgs.length) feed.innerHTML = '<div class="ll-empty-sm">暂无聊天记录</div>';
    msgs.forEach((m) => {
        const row = document.createElement('div');
        row.className = `ll-msg-row ${m.sender === 'user' ? 'is-me' : 'is-peer'}`;
        row.innerHTML = `<div class="ll-msg-bbl">${escapeHtml(m.text)}${m.deal > 0 ? `<div class="ll-deal-tag">约定价 ${escapeHtml(formatWorldMoney(m.deal, cur))}</div>` : ''}</div>`;
        feed.appendChild(row);
    });
    feed.scrollTop = feed.scrollHeight;

    const inp = root.querySelector('#ll-cc-in');
    const sendBtn = root.querySelector('#ll-cc-send');
    const send = async () => {
        const txt = inp.value.trim();
        if (!txt) return;
        inp.value = ''; sendBtn.disabled = true; sendBtn.textContent = '…';
        try {
            const r = await enqueueCommerceChat({
                chatKey: ctx.chatKey, role: ctx.role, itemTitle: ctx.item,
                price: ctx.price, floorPrice: ctx.floorPrice, text: txt,
            });
            if (r?.deal > 0 && typeof ctx.onOfferUpdate === 'function') ctx.onOfferUpdate(r.deal);
            if (r?.leave) notify('对方似乎不太想继续谈了');
            rerender();
        } catch (err) {
            notify(`发送失败：${err.message}`, 'error');
            sendBtn.disabled = false; sendBtn.textContent = '发送';
        }
    };
    sendBtn.onclick = send;
    inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } };
    attachUniversalUpload(inp, async (att) => {
        const summary = attachmentSummary(att);
        msgs.push({ sender: 'user', text: summary, time: getChatState().worldTime.time });
        saveChatState(); rerender();
        try { await enqueueCommerceChat({ chatKey: ctx.chatKey, role: ctx.role, itemTitle: ctx.item, price: ctx.price, floorPrice: ctx.floorPrice, text: summary }); rerender(); }
        catch (err) { notify?.(`发送失败：${err.message}`, 'error'); }
    }, { container: inp.parentElement, label: '附件' });
}

async function openBuyDialog(platform, item, dealPrice, rerender, notify) {
    const st = getChatState();
    const sh = getShopState();
    const cur = st.wallet.currency || '¥';
    const pay = dealPrice || item.price;
    if (!st.wallet.initialized && (Number(st.wallet.balance) || 0) < pay) {
        notify('余额不足，请先前往钱包初始化或记账', 'error');
        return;
    }
    const addrs = sh.addresses;
    const def = getDefaultAddress();
    const friends = (st.contacts || []).filter((c) => c.status === 'friend');
    const fields = [
        {
            name: 'addr', label: '收货地址', type: 'select', value: def?.id || '',
            options: addrs.map((a) => ({ value: a.id, label: `${a.label}${a.giftPeerName ? ` · 礼物给${a.giftPeerName}` : ''}（${a.receiver}）` })),
        },
    ];
    if (friends.length) {
        fields.push({
            name: 'giftTo', label: '直接寄给好友（可选礼物）', type: 'select', value: '',
            options: [{ value: '', label: '不指定（按上方收货地址）' }, ...friends.map((f) => ({ value: f.norm, label: `送给 ${f.name}（收货后自动涨好感+微信反馈）` }))],
        });
    }
    const res = await openFormDialog({
        title: `确认下单 · ${formatWorldMoney(pay, cur)}`,
        fields,
        submitText: `支付 ${formatWorldMoney(pay, cur)}`,
    });
    if (!res) return;
    try {
        const gf = res.giftTo ? friends.find((f) => f.norm === res.giftTo) : null;
        placeShopOrder({ platform, item, addressId: res.addr, dealPrice: pay, giftToNorm: gf?.norm || '', giftToName: gf?.name || '' });
        notify(gf ? `已下单，寄给 ${gf.name}` : '下单成功');
        if (platform === 'taobao') tbTab = 'orders';
        else xyTab = 'bought';
        rerender();
    } catch (err) { notify(err.message, 'error'); }
}

function renderOrdersList(body, orders, { backApp, cur, rerender, notify }) {
    if (!orders.length) {
        body.innerHTML = '<div class="ll-empty-sm">暂无订单</div>';
        return;
    }
    orders.forEach((ord) => {
        const stage = LOGISTICS_STEPS[ord.statusIdx] || '已签收';
        const card = document.createElement('div'); card.className = 'll-card-col';
        const platTag = ord.platform === 'xianyu' ? '<span class="ll-chip">闲鱼</span>' : '';
        const giftTag = ord.giftToName ? `<span class="ll-chip ll-chip-gift">送给 ${escapeHtml(ord.giftToName)}</span>` : '';
        const paidTag = ord.paidBy ? `<span class="ll-chip ll-chip-paid">${escapeHtml(ord.paidBy)}代付</span>` : '';
        const asBadge = ord.afterSale
            ? `<span class="ll-chip">${ord.afterSale.status === 'returned' ? '已退货退款' : (ord.afterSale.status === 'exchanged' ? '已换货' : '售后被拒')}</span>`
            : '';
        card.innerHTML = `
            <div class="ll-pane-head">
                <div class="ll-row-title"><b>${escapeHtml(ord.title)}</b>${platTag}${giftTag}${paidTag}</div>
                <div style="display:flex; gap:4px; align-items:center;">${asBadge}<span class="ll-chip">${escapeHtml(stage)}</span></div>
            </div>
            <small class="ll-muted">${escapeHtml(ord.shop)} · ${ord.paidBy ? `${escapeHtml(ord.paidBy)}代付` : '实付'} ${escapeHtml(formatWorldMoney(ord.price, cur))}${ord.addressSnapshot ? ` · ${escapeHtml(ord.addressSnapshot.label)}` : ''}</small>
            ${ord.pickupCode && ord.statusIdx === 4 ? `<div class="ll-pickup-box">${ord.giftToName ? `礼物已达 <b>${escapeHtml(ord.giftToName)}</b><span>点确认签收触发对方反馈</span>` : `取件码 <b>${escapeHtml(ord.pickupCode)}</b><span>凭码签收自动入背包</span>`}</div>` : ''}
            ${ord.traces?.[0] ? `<div class="ll-trace-line">${escapeHtml(ord.traces[0].time)} · ${escapeHtml(ord.traces[0].text)}</div>` : ''}
            ${ord.afterSale?.reply ? `<div class="ll-trace-line">售后回复：${escapeHtml(ord.afterSale.reply)}</div>` : ''}
            <div class="ll-row-acts" style="flex-wrap:wrap;">
                ${ord.statusIdx < 4 && ord.afterSale?.status !== 'returned' ? '<button type="button" class="ll-btn-xs" data-a="step">推进物流</button>' : ''}
                ${ord.statusIdx === 4 && ord.afterSale?.status !== 'returned' ? `<button type="button" class="ll-btn-xs ll-btn-pri" data-a="pick">${ord.giftToName ? '确认对方签收' : '取件签收'}</button>` : ''}
                <button type="button" class="ll-btn-xs" data-a="chat">${ord.platform === 'xianyu' ? '联系卖家' : '联系商家'}</button>
                ${(!ord.afterSale || ord.afterSale.status === 'rejected') && !ord.giftToName ? '<button type="button" class="ll-btn-xs" data-a="as">退换货</button>' : ''}
            </div>
        `;
        const stepBtn = card.querySelector('[data-a="step"]');
        if (stepBtn) stepBtn.onclick = () => { stepOrderLogistics(ord.id); rerender(); };
        const pickBtn = card.querySelector('[data-a="pick"]');
        if (pickBtn) pickBtn.onclick = async () => {
            const r = await confirmOrderPickup(ord.id);
            notify(r?.giftDelivered ? `${r.peerName} 已签收礼物` : '已签收并存入背包');
            rerender();
        };
        card.querySelector('[data-a="chat"]').onclick = () => {
            activeChatCtx = { backApp, chatKey: `ord_${ord.id}`, role: `${ord.platform === 'xianyu' ? '闲鱼卖家' : '店铺客服'}「${ord.shop}」`, title: ord.shop, item: ord.title, price: ord.price, floorPrice: ord.price };
            rerender();
        };
        const asBtn = card.querySelector('[data-a="as"]');
        if (asBtn) asBtn.onclick = async () => {
            const res = await openFormDialog({
                title: `申请售后 · ${ord.title}`,
                fields: [
                    { name: 'kind', label: '售后类型', type: 'select', value: 'return', options: [{ value: 'return', label: '退货退款（退钱删物）' }, { value: 'exchange', label: '换货（更换同价新品）' }] },
                    { name: 'reason', label: '申请理由', type: 'textarea', rows: 2, placeholder: '如：尺码不合、有瑕疵、拍错了', required: true },
                ],
                submitText: '提交审核',
            });
            if (!res) return;
            asBtn.disabled = true; asBtn.textContent = '审核中…';
            try {
                const r = await enqueueAfterSale({ orderId: ord.id, kind: res.kind, reason: res.reason });
                notify(r.approve ? `售后通过：${r.reply}` : `商家拒绝：${r.reply}`, r.approve ? 'info' : 'error');
                rerender();
            } catch (err) { notify(`申请失败：${err.message}`, 'error'); asBtn.disabled = false; asBtn.textContent = '退换货'; }
        };
        body.appendChild(card);
    });
}

export function renderTaobaoApp(root, { rerender, notify, openApp, openWeChatWith }) {
    clearAppBadge('taobao');
    if (activeChatCtx?.backApp === 'taobao') { renderCommerceChatPane(root, activeChatCtx, { rerender, notify }); return; }
    const st = getChatState();
    const sh = getShopState();
    const cur = st.wallet.currency || '¥';
    const pendingCnt = sh.tbOrders.filter((o) => o.statusIdx < 5 && o.afterSale?.status !== 'returned').length;

    root.innerHTML = `
        <div class="ll-pane" style="padding:0; gap:0; overflow:hidden;">
            <div class="ll-chat-head">
                <div class="ll-sub-tabs" style="border:none; padding:0;">
                    <button type="button" class="ll-stab ${tbTab === 'shop' ? 'active' : ''}" data-t="shop">逛逛</button>
                    <button type="button" class="ll-stab ${tbTab === 'orders' ? 'active' : ''}" data-t="orders">订单${pendingCnt ? ` (${pendingCnt})` : ''}</button>
                    <button type="button" class="ll-stab ${tbTab === 'addr' ? 'active' : ''}" data-t="addr">地址</button>
                </div>
                <button type="button" class="ll-chip" id="ll-tb-bal" style="cursor:pointer;" title="打开钱包背包">余额 ${st.wallet.initialized ? escapeHtml(formatWorldMoney(st.wallet.balance, cur)) : '未推演'}</button>
            </div>
            <div class="ll-pane" id="ll-tb-body"></div>
        </div>
    `;
    root.querySelectorAll('[data-t]').forEach((b) => { b.onclick = () => { tbTab = b.dataset.t; rerender(); }; });
    root.querySelector('#ll-tb-bal').onclick = () => openApp?.('wallet');
    const body = root.querySelector('#ll-tb-body');

    if (tbTab === 'shop') {
        body.innerHTML = `
            <div class="ll-shop-search">
                <input class="ll-input" id="ll-tb-kw" placeholder="搜索想要的商品…" value="${escapeHtml(tbKeyword)}" />
                <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-tb-go">${sh.tbItems.length ? '换一批' : '逛一逛'}</button>
            </div>
            <div class="ll-shop-grid" id="ll-tb-grid"></div>
        `;
        const kwIn = body.querySelector('#ll-tb-kw');
        const goBtn = body.querySelector('#ll-tb-go');
        const doRefresh = async () => {
            tbKeyword = kwIn.value.trim();
            goBtn.disabled = true; goBtn.textContent = '加载中…';
            try { const items = await enqueueShopFeed('taobao', tbKeyword, chatId); rerender(); }
            catch (err) { notify(`加载失败：${err.message}`, 'error'); goBtn.disabled = false; goBtn.textContent = '换一批'; }
        };
        goBtn.onclick = doRefresh;
        kwIn.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); doRefresh(); } };

        const grid = body.querySelector('#ll-tb-grid');
        if (!sh.tbItems.length) { grid.innerHTML = '<div class="ll-empty-sm" style="grid-column:1/-1;">暂无商品</div>'; return; }
        sh.tbItems.forEach((it) => {
            const card = document.createElement('div'); card.className = 'll-shop-card';
            card.innerHTML = `
                <div class="ll-shop-top"><span class="ll-chip">${escapeHtml(it.tag)}</span><small>${escapeHtml(it.sales)}</small></div>
                <b class="ll-shop-title">${escapeHtml(it.title)}</b>
                <div class="ll-shop-desc">${escapeHtml(it.desc)}</div>
                <div class="ll-shop-meta"><span class="ll-shop-price">${escapeHtml(formatWorldMoney(it.price, cur))}</span><small>${escapeHtml(it.shop)}</small></div>
                <div class="ll-shop-acts">
                    <button type="button" class="ll-btn-xs" data-a="share" title="转发给好友或请 TA 代付">代付</button>
                    <button type="button" class="ll-btn-xs" data-a="chat">客服</button>
                    <button type="button" class="ll-btn-xs ll-btn-pri" data-a="buy">购买</button>
                </div>
            `;
            card.querySelector('[data-a="share"]').onclick = () => openShareToWeChatDialog({
                source: 'taobao', title: it.title, subtitle: it.shop, price: it.price, shop: it.shop, desc: it.desc,
                item: it, allowPayForMe: true, openWeChatWith, rerender, notify,
            });
            card.querySelector('[data-a="chat"]').onclick = () => {
                activeChatCtx = {
                    backApp: 'taobao', chatKey: `tb_${it.id}`, role: `淘宝店铺「${it.shop}」客服`,
                    title: it.shop, item: it.title, price: it.price, floorPrice: Math.round(it.price * 0.9),
                    onDeal: (p) => openBuyDialog('taobao', it, p, rerender, notify),
                };
                rerender();
            };
            card.querySelector('[data-a="buy"]').onclick = () => openBuyDialog('taobao', it, null, rerender, notify);
            grid.appendChild(card);
        });
        return;
    }

    if (tbTab === 'orders') {
        renderOrdersList(body, sh.tbOrders, { backApp: 'taobao', cur, rerender, notify });
        return;
    }

    // 收货地址管理（支持一键导入好友地址寄送礼物）
    body.innerHTML = `<div class="ll-pane-head"><b>收货地址 (${sh.addresses.length})</b><div style="display:flex; gap:5px;"><button type="button" class="ll-btn-xs" id="ll-addr-friend">导入好友地址</button><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-addr-add">新增地址</button></div></div><div class="ll-list" id="ll-addr-list"></div>`;
    body.querySelector('#ll-addr-friend').onclick = async () => {
        const friends = (st.contacts || []).filter((c) => c.status === 'friend');
        if (!friends.length) { notify('通讯录暂无好友可导入', 'error'); return; }
        const res = await openFormDialog({
            title: '导入好友收件地址',
            fields: [
                { name: 'peer', label: '选择好友', type: 'select', value: friends[0].norm, options: friends.map((f) => ({ value: f.norm, label: `${f.name}（${f.relation || '好友'}）` })) },
                { name: 'detail', label: '好友地址说明', value: '对方常用住址 / 门口快递柜', required: true },
            ],
            submitText: '导入地址',
        });
        if (!res) return;
        const f = friends.find((x) => x.norm === res.peer);
        if (!f) return;
        upsertAddress({ label: `送给 ${f.name}`, receiver: f.name, phone: '好友隐私号码', detail: res.detail, giftPeerNorm: f.norm, giftPeerName: f.name, isDefault: false });
        notify(`已导入 ${f.name} 的收件地址`); rerender();
    };
    body.querySelector('#ll-addr-add').onclick = async () => {
        const res = await openFormDialog({
            title: '新增收货地址',
            fields: [
                { name: 'label', label: '地址标签', placeholder: '如 家 / 公司 / 宿舍 / 秘密据点', required: true },
                { name: 'receiver', label: '收件人', required: true },
                { name: 'phone', label: '联系电话', value: '138****0000' },
                { name: 'detail', label: '详细地址', required: true },
            ],
            submitText: '保存',
        });
        if (!res) return;
        upsertAddress({ ...res, isDefault: sh.addresses.length === 0 });
        rerender();
    };
    const list = body.querySelector('#ll-addr-list');
    sh.addresses.forEach((a) => {
        const row = document.createElement('div'); row.className = 'll-card-row';
        row.innerHTML = `<div class="ll-row-main"><div class="ll-row-title"><b>${escapeHtml(a.label)}</b>${a.isDefault ? '<span class="ll-chip">默认</span>' : ''}</div><small>${escapeHtml(a.receiver)} · ${escapeHtml(a.phone)}</small><small>${escapeHtml(a.detail)}</small></div><div class="ll-row-acts">${!a.isDefault ? '<button type="button" class="ll-btn-xs" data-a="def">设默认</button>' : ''}${sh.addresses.length > 1 ? '<button type="button" class="ll-btn-xs ll-btn-danger">删</button>' : ''}</div>`;
        const db = row.querySelector('[data-a="def"]');
        if (db) db.onclick = () => { upsertAddress({ id: a.id, isDefault: true }); rerender(); };
        const del = row.querySelector('.ll-btn-danger');
        if (del) bindSoftConfirm(del, () => { removeAddress(a.id); rerender(); }, { confirmText: '确认' });
        list.appendChild(row);
    });
}

export function renderXianyuApp(root, { rerender, notify, openWeChatWith }) {
    clearAppBadge('xianyu');
    if (activeChatCtx?.backApp === 'xianyu') { renderCommerceChatPane(root, activeChatCtx, { rerender, notify }); return; }
    const st = getChatState();
    const sh = getShopState();
    const cur = st.wallet.currency || '¥';
    const activeCnt = sh.xyListings.filter((l) => l.status === 'active').length;
    const xyOrders = sh.tbOrders.filter((o) => o.platform === 'xianyu');
    const boughtPending = xyOrders.filter((o) => o.statusIdx < 5 && o.afterSale?.status !== 'returned').length;

    root.innerHTML = `
        <div class="ll-pane" style="padding:0; gap:0; overflow:hidden;">
            <div class="ll-chat-head">
                <div class="ll-sub-tabs" style="border:none; padding:0;">
                    <button type="button" class="ll-stab ${xyTab === 'market' ? 'active' : ''}" data-x="market">淘二手</button>
                    <button type="button" class="ll-stab ${xyTab === 'mine' ? 'active' : ''}" data-x="mine">卖出的${activeCnt ? ` (${activeCnt})` : ''}</button>
                    <button type="button" class="ll-stab ${xyTab === 'bought' ? 'active' : ''}" data-x="bought">买到的${boughtPending ? ` (${boughtPending})` : ''}</button>
                </div>
                <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-xy-sell">挂闲置</button>
            </div>
            <div class="ll-pane" id="ll-xy-body"></div>
        </div>
    `;
    root.querySelectorAll('[data-x]').forEach((b) => { b.onclick = () => { xyTab = b.dataset.x; rerender(); }; });
    root.querySelector('#ll-xy-sell').onclick = async () => {
        const owned = st.backpack.filter((x) => x.status !== 'sold' && x.qty > 0);
        if (!owned.length) { notify('背包里暂无可挂售物品', 'error'); return; }
        const res = await openFormDialog({
            title: '背包物品挂闲鱼',
            fields: [
                { name: 'id', label: '选择物品', type: 'select', value: owned[0].id, options: owned.map((x) => ({ value: x.id, label: `${x.name} ×${x.qty}（参考 ${formatWorldMoney(x.customPrice ?? x.estimatedPrice, cur)}）` })) },
                { name: 'price', label: `挂售价 (${cur})`, type: 'number', value: String(Math.max(1, Math.round((owned[0].customPrice ?? owned[0].estimatedPrice ?? 50) * 0.8))), required: true },
                { name: 'desc', label: '转手文案', value: '九成新闲置出，可小刀' },
            ],
            submitText: '上架闲鱼',
        });
        if (!res || !Number.isFinite(res.price) || res.price <= 0) return;
        try {
            listItemToXianyu({ bagItemId: res.id, price: res.price, desc: res.desc });
            xyTab = 'mine'; notify('已发布到闲鱼'); rerender();
        } catch (err) { notify(err.message, 'error'); }
    };

    const body = root.querySelector('#ll-xy-body');
    if (xyTab === 'bought') {
        renderOrdersList(body, xyOrders, { backApp: 'xianyu', cur, rerender, notify });
        return;
    }
    if (xyTab === 'market') {
        body.innerHTML = `
            <div class="ll-shop-search">
                <input class="ll-input" id="ll-xy-kw" placeholder="搜二手好物 / 同城捡漏…" value="${escapeHtml(xyKeyword)}" />
                <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-xy-go">${sh.xyItems.length ? '换一批' : '逛广场'}</button>
            </div>
            <div class="ll-shop-grid" id="ll-xy-grid"></div>
        `;
        const kwIn = body.querySelector('#ll-xy-kw');
        const goBtn = body.querySelector('#ll-xy-go');
        const doRefresh = async () => {
            xyKeyword = kwIn.value.trim();
            goBtn.disabled = true; goBtn.textContent = '刷新中…';
            try { const items = await enqueueShopFeed('xianyu', xyKeyword, chatId); rerender(); }
            catch (err) { notify(`刷新失败：${err.message}`, 'error'); goBtn.disabled = false; goBtn.textContent = '换一批'; }
        };
        goBtn.onclick = doRefresh;
        kwIn.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); doRefresh(); } };

        const grid = body.querySelector('#ll-xy-grid');
        if (!sh.xyItems.length) { grid.innerHTML = '<div class="ll-empty-sm" style="grid-column:1/-1;">暂无闲置商品</div>'; return; }
        sh.xyItems.forEach((it) => {
            const card = document.createElement('div'); card.className = 'll-shop-card';
            card.innerHTML = `
                <div class="ll-shop-top"><span class="ll-chip">${escapeHtml(it.tag)}</span><small>${escapeHtml(it.sales)}</small></div>
                <b class="ll-shop-title">${escapeHtml(it.title)}</b>
                <div class="ll-shop-desc">${escapeHtml(it.desc)}</div>
                <div class="ll-shop-meta"><span class="ll-shop-price">${escapeHtml(formatWorldMoney(it.price, cur))}</span><small>${escapeHtml(it.shop)}</small></div>
                <div class="ll-shop-acts">
                    <button type="button" class="ll-btn-xs" data-a="share" title="转发给好友或请 TA 代付">代付</button>
                    <button type="button" class="ll-btn-xs" data-a="haggle">砍价</button>
                    <button type="button" class="ll-btn-xs ll-btn-pri" data-a="buy">拍下</button>
                </div>
            `;
            card.querySelector('[data-a="share"]').onclick = () => openShareToWeChatDialog({
                source: 'xianyu', title: it.title, subtitle: it.shop, price: it.price, shop: it.shop, desc: it.desc,
                item: it, allowPayForMe: true, openWeChatWith, rerender, notify,
            });
            card.querySelector('[data-a="haggle"]').onclick = () => {
                activeChatCtx = {
                    backApp: 'xianyu', chatKey: `xy_${it.id}`, role: `闲鱼个人卖家「${it.shop}」`,
                    title: it.shop, item: it.title, price: it.price, floorPrice: Math.round(it.price * 0.72),
                    onDeal: (p) => openBuyDialog('xianyu', it, p, rerender, notify),
                };
                rerender();
            };
            card.querySelector('[data-a="buy"]').onclick = () => openBuyDialog('xianyu', it, null, rerender, notify);
            grid.appendChild(card);
        });
        return;
    }

    // 我发布的闲置（改价 / 召买家 / 聊砍价 / 成交回血）
    if (!sh.xyListings.length) { body.innerHTML = '<div class="ll-empty-sm">暂无在售商品</div>'; return; }
    sh.xyListings.forEach((l) => {
        const card = document.createElement('div'); card.className = 'll-card-col';
        const stTag = l.status === 'sold' ? `已售出 ${formatWorldMoney(l.soldPrice, cur)}` : (l.status === 'off' ? '已下架' : '在售');
        card.innerHTML = `
            <div class="ll-pane-head"><b>${escapeHtml(l.name)}</b><span class="ll-chip">${escapeHtml(stTag)}</span></div>
            <small class="ll-muted">标价 ${escapeHtml(formatWorldMoney(l.price, cur))} · ${escapeHtml(l.desc)}</small>
            ${l.status === 'active' ? `
                <div class="ll-row-acts" style="flex-wrap:wrap;">
                    <button type="button" class="ll-btn-xs ll-btn-pri" data-a="summon">召唤买家</button>
                    <button type="button" class="ll-btn-xs" data-a="reprice">改价</button>
                    <button type="button" class="ll-btn-xs ll-btn-danger" data-a="off">下架</button>
                </div>
            ` : ''}
            <div class="ll-list" data-buyers></div>
        `;
        if (l.status === 'active') {
            card.querySelector('[data-a="summon"]').onclick = async (e) => {
                const b = e.currentTarget; b.disabled = true; b.textContent = '找买家中…';
                try { const arr = await enqueueSummonXianyuBuyers(l.id, chatId); notify(`来了 ${arr.length} 位咨询买家`); rerender(); }
                catch (err) { notify(err.message, 'error'); b.disabled = false; b.textContent = '召唤买家'; }
            };
            card.querySelector('[data-a="reprice"]').onclick = async () => {
                const res = await openFormDialog({ title: `修改售价 · ${l.name}`, fields: [{ name: 'p', label: `新价格 (${cur})`, type: 'number', value: String(l.price), required: true }], submitText: '保存' });
                if (res && Number.isFinite(res.p) && res.p > 0) { l.price = res.p; saveChatState(); rerender(); }
            };
            bindSoftConfirm(card.querySelector('[data-a="off"]'), () => { l.status = 'off'; saveChatState(); rerender(); }, { confirmText: '确认下架' });
        }
        const bBox = card.querySelector('[data-buyers]');
        (l.buyers || []).forEach((by) => {
            const row = document.createElement('div'); row.className = 'll-card-row';
            const lastMsg = (sh.chats[by.chatKey] || []).slice(-1)[0]?.text || '';
            row.innerHTML = `<div class="ll-row-main"><div class="ll-row-title"><b>${escapeHtml(by.name)}</b><span class="ll-chip">${escapeHtml(by.style)}</span><span class="ll-chip">出价 ${escapeHtml(formatWorldMoney(by.offer, cur))}</span></div><small>${escapeHtml(lastMsg.slice(0, 44))}</small></div>${l.status === 'active' ? '<div class="ll-row-acts"><button type="button" class="ll-btn-xs" data-a="talk">聊</button><button type="button" class="ll-btn-xs ll-btn-pri" data-a="deal">卖给他</button></div>' : ''}`;
            const talkBtn = row.querySelector('[data-a="talk"]');
            if (talkBtn) talkBtn.onclick = () => {
                activeChatCtx = {
                    backApp: 'xianyu', chatKey: by.chatKey, role: `想买「${l.name}」的闲鱼买家「${by.name}」（性格：${by.style}，心理上限 ${by.maxPrice}）`,
                    title: by.name, item: l.name, price: l.price, floorPrice: by.maxPrice,
                    onOfferUpdate: (p) => { by.offer = p; saveChatState(); },
                    onDeal: (p) => {
                        try { const r = acceptXianyuOffer(l.id, by.id, p); notify(`已售出回血 ${formatWorldMoney(r.pay, cur)}`); }
                        catch (err) { notify(err.message, 'error'); }
                    },
                };
                rerender();
            };
            const dealBtn = row.querySelector('[data-a="deal"]');
            if (dealBtn) dealBtn.onclick = () => {
                try {
                    const r = acceptXianyuOffer(l.id, by.id);
                    notify(`已卖给 ${by.name}，回血 ${formatWorldMoney(r.pay, cur)}`);
                    rerender();
                } catch (err) { notify(err.message, 'error'); }
            };
            bBox.appendChild(row);
        });
        body.appendChild(card);
    });
}
