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
import { higTier, higToolbar, higSearch, higBtn, higRailBtn, higEmpty, openHigMenu, attachHigContextMenu, attachHigDividers } from './ui-hig-kit.js';
import { cnIcon, installShopMapStyles } from './ui-shopmap-kit.js';
import { getActiveChatId } from './utils.js';
import { geoLabel } from './geo-engine.js';


let tbTab = 'shop'; // shop | orders | addr
let xyTab = 'market'; // market | mine | bought
let tbKeyword = '';
let xyKeyword = '';
let activeChatCtx = null;

/* ==================== Apple HIG 三端重构：淘宝 / 闲鱼 ==================== */


const shopUi = {
    tb: { nav: 'recommend', keyword: '', sort: 'default', selectedId: '', phoneStage: 'list', loading: false, insp: true },
    xy: { nav: 'plaza', keyword: '', sort: 'default', selectedId: '', phoneStage: 'list', loading: false, insp: true },
};

registerSessionResetHook(() => {
    shopUi.tb = { nav: 'recommend', keyword: '', sort: 'default', selectedId: '', phoneStage: 'list', loading: false, insp: true };
    shopUi.xy = { nav: 'plaza', keyword: '', sort: 'default', selectedId: '', phoneStage: 'list', loading: false, insp: true };
});

export function setCommerceSubView(app, tab) {
    if (app === 'taobao') {
        const map = { shop: 'recommend', recommend: 'recommend', orders: 'orders', cart: 'cart', addr: 'addr', fav: 'fav' };
        if (map[tab]) { shopUi.tb.nav = map[tab]; shopUi.tb.phoneStage = 'list'; }
    }
    if (app === 'xianyu') {
        const map = { market: 'plaza', plaza: 'plaza', mine: 'mine', bought: 'bought', sold: 'sold', local: 'local' };
        if (map[tab]) { shopUi.xy.nav = map[tab]; shopUi.xy.phoneStage = 'list'; }
    }
    activeChatCtx = null;
}

function ensureShopUiState(sh) {
    if (!Array.isArray(sh.cart)) sh.cart = [];
    if (!Array.isArray(sh.fav)) sh.fav = [];
    return sh;
}

function toggleIn(list, id) {
    const i = list.indexOf(id);
    if (i >= 0) { list.splice(i, 1); return false; }
    list.push(id); return true;
}

function sortItems(items, sort) {
    const list = items.slice();
    if (sort === 'priceAsc') list.sort((a, b) => Number(a.price || 0) - Number(b.price || 0));
    if (sort === 'priceDesc') list.sort((a, b) => Number(b.price || 0) - Number(a.price || 0));
    return list;
}

/** 空商品流自动触发一次 AI 生成，不让界面长期停在「暂无」 */
function autoGenerate(platform, ui, sh, chatId, rerender, notify) {
    if (ui.loading) return;
    ui.loading = true;
    setTimeout(() => {
        Promise.resolve(enqueueShopFeed(platform, ui.keyword, chatId))
            .catch((err) => notify?.(`生成失败：${err.message}`, 'error'))
            .finally(() => { ui.loading = false; rerender(); });
    }, 0);
}

function emptyBlock(text, hint, genLabel, onGen) {
    const wrap = document.createElement('div');
    wrap.className = 'll-cn-empty';
    wrap.style.cssText = 'flex:1 1 auto;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:24px;';
    wrap.innerHTML = higEmpty(text, hint);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'll-btn-xs ll-btn-pri';
    btn.textContent = genLabel;
    btn.onclick = onGen;
    wrap.appendChild(btn);
    return wrap;
}

/** 两个电商 App 共用的 HIG 三端骨架，保证工具栏分组 / 侧栏选中态 / 空状态 / 手机导航手感一致 */
function renderShopHig(root, cfg, deps) {
    installShopMapStyles();
    const { rerender, notify, openApp, openWeChatWith } = deps;
    const ui = cfg.ui;
    const st = getChatState();
    const sh = ensureShopUiState(getShopState());
    const cur = st.wallet.currency || '¥';
    const tier = higTier(root);
    const isPhone = tier === 'phone';
    const isTablet = tier === 'tablet';
    if (ui.selectedId && !cfg.allItems(sh).some((x) => x.id === ui.selectedId)) ui.selectedId = '';
    const selected = cfg.allItems(sh).find((x) => x.id === ui.selectedId) || null;
    const showInsp = tier === 'desktop' && ui.insp && Boolean(selected);
    const navLabel = cfg.rail.find((r) => r.id === ui.nav)?.label || cfg.title;
    const balanceText = st.wallet.initialized ? formatWorldMoney(st.wallet.balance, cur) : '未推演';

    const sortMenu = (e) => openHigMenu({
        x: e.clientX, y: e.clientY,
        items: [
            { id: 'default', label: '默认排序' },
            { id: 'priceAsc', label: '价格从低到高' },
            { id: 'priceDesc', label: '价格从高到低' },
        ],
        onPick: (id) => { ui.sort = id; rerender(); },
    });

    const searchId = `ll-cn-${cfg.app}-search`;
    const refresh = () => { ui.keyword = root.querySelector(`#${searchId}`)?.value.trim() || ''; cfg.generate(ui.keyword, rerender, notify); };
    const toggleNav = (id) => { ui.nav = id; ui.phoneStage = 'list'; ui.selectedId = ''; rerender(); };

    const toolbar = isPhone
        ? `<header class="ll-hig-navbar">
            <div class="ll-hig-nav-left">${ui.phoneStage === 'detail'
                ? `<button type="button" class="ll-hig-back" id="ll-cn-back">${cnIcon('chevLeft', 17)}<span>${escapeHtml(cfg.title)}</span></button>`
                : `<button type="button" class="ll-hig-btn" id="ll-cn-navmenu" title="切换分类">${cnIcon('folder', 16)}</button>`}</div>
            <div class="ll-hig-nav-title">${ui.phoneStage === 'detail' ? escapeHtml(selected?.title || cfg.title) : escapeHtml(navLabel)}</div>
            <div class="ll-hig-nav-right">${higBtn('ll-cn-tb-refresh', 'arrowClockwise', '换一批')}</div>
        </header>`
        : higToolbar({
            title: tier === 'desktop' ? cfg.title : navLabel,
            subtitle: tier === 'desktop' ? `${st.worldTime.date} · ${st.worldTime.time}` : '',
            leading: `${tier === 'desktop' ? `<button type="button" class="ll-hig-btn" id="ll-cn-tb-side" title="显示或收起侧栏">${cnIcon('sidebarLeft', 16)}</button>` : ''}${higSearch(searchId, cfg.searchPlaceholder, ui.keyword)}${isTablet ? higBtn('ll-cn-tb-filter', 'sliders', '筛选') : ''}`,
            trailing: `${isTablet ? '' : higBtn('ll-cn-tb-filter', 'sliders', '筛选')}${higBtn('ll-cn-tb-refresh', 'arrowClockwise', '换一批')}${tier === 'desktop' ? higBtn('ll-cn-tb-insp', 'infoCircle', '商品详情', { active: showInsp }) : ''}${cfg.sideAction ? higBtn('ll-cn-tb-act', cfg.sideAction.icon, cfg.sideAction.label) : ''}`,
        });

    root.innerHTML = `
        <div class="ll-hig-app ll-cn-app ll-cn-shop ll-cn-${cfg.app}" data-hig="${tier}" data-stage="${isPhone ? ui.phoneStage : 'main'}">
            ${toolbar}
            <div class="ll-cn-body">
                ${!isPhone ? `<aside class="ll-hig-rail ll-cn-sidebar" id="ll-cn-rail">
                    ${cfg.rail.map((r) => higRailBtn(`ll-cn-nav-${r.id}`, r.icon, r.label, { active: ui.nav === r.id, badge: r.badge || 0 })).join('')}
                    <div class="ll-cn-side-foot">
                        ${cfg.sideAction ? `<button type="button" class="ll-hig-rail-btn" id="ll-cn-side-act">${cnIcon(cfg.sideAction.icon, 18)}<span>${escapeHtml(cfg.sideAction.label)}</span></button>` : ''}
                        <div class="ll-cn-bal" id="ll-cn-bal" title="打开钱包"><span>余额</span><b>${escapeHtml(balanceText)}</b></div>
                    </div>
                </aside><div class="ll-hig-divider" data-resize="rail"></div>` : ''}
                <main class="ll-hig-detail ll-cn-main">
                    ${isPhone ? `<div class="ll-cn-chips">${cfg.rail.map((r) => `<button type="button" class="ll-cn-chip${ui.nav === r.id ? ' is-on' : ''}" data-chip="${escapeHtml(r.id)}">${escapeHtml(r.label)}</button>`).join('')}</div>
                    <div class="ll-cn-subbar">${higSearch(searchId, cfg.searchPlaceholder, ui.keyword)}</div>` : `<div class="ll-cn-subbar"><b>${escapeHtml(navLabel)}</b><span class="ll-cn-spacer"></span><small style="color:var(--ll-muted)">${cfg.countText(sh, ui)}</small></div>`}
                    <div id="ll-cn-content" style="flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:hidden;"></div>
                </main>
                ${showInsp ? '<div class="ll-hig-divider" data-resize="insp"></div>' : ''}
                <aside class="ll-hig-inspector ll-cn-insp" id="ll-cn-insp"${showInsp ? '' : ' style="display:none"'}></aside>
            </div>
        </div>
    `;

    const on = (selector, fn) => { const el = root.querySelector(selector); if (el) el.onclick = fn; };
    on('#ll-cn-tb-side', () => {
        const rail = root.querySelector('#ll-cn-rail');
        const div = root.querySelector('.ll-hig-divider[data-resize="rail"]');
        if (rail) rail.style.display = rail.style.display === 'none' ? '' : 'none';
        if (div) div.style.display = div.style.display === 'none' ? '' : 'none';
    });
    on('#ll-cn-tb-filter', sortMenu);
    on('#ll-cn-tb-refresh', refresh);
    on('#ll-cn-tb-insp', () => { ui.insp = !ui.insp; rerender(); });
    on('#ll-cn-bal', () => openApp?.('wallet'));
    on('#ll-cn-navmenu', (e) => openHigMenu({
        x: e.clientX, y: e.clientY,
        items: cfg.rail.map((r) => ({ id: r.id, label: r.label })),
        onPick: toggleNav,
    }));
    on('#ll-cn-back', () => { ui.phoneStage = 'list'; ui.selectedId = ''; rerender(); });
    root.querySelectorAll('[data-chip]').forEach((b) => { b.onclick = () => toggleNav(b.dataset.chip); });
    root.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => toggleNav(b.dataset.nav.replace('ll-cn-nav-', '')); });
    const sEl = root.querySelector(`#${searchId}`);
    if (sEl) sEl.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); refresh(); } };

    const ctx = { rerender, notify, openApp, openWeChatWith, st, sh, cur, ui, searchEl: sEl, refresh, sortMenu };
    if (cfg.sideAction) { on('#ll-cn-side-act', cfg.sideAction.run); on('#ll-cn-tb-act', cfg.sideAction.run); }

    const content = root.querySelector('#ll-cn-content');
    if (isPhone && ui.phoneStage === 'detail') {
        const insp = root.querySelector('#ll-cn-insp');
        insp.style.display = 'flex';
        insp.className = 'll-hig-detail ll-cn-main ll-cn-insp';
        cfg.renderInspector(insp, selected, ctx);
        return;
    }
    cfg.renderContent(content, ctx);
    if (showInsp) cfg.renderInspector(root.querySelector('#ll-cn-insp'), selected, ctx);
    attachHigDividers(root.querySelector('.ll-cn-app'), { listMin: 180, listMax: 280, inspMin: 260, inspMax: 400 });
}

/** 商品 / 闲置卡：缩略占位 + 标题 + 价格 + 商家 + 悬停快捷操作 + 系统右键菜单 */
function buildItemCard(it, cur, icon, { quickIcon = 'plus', quickLabel = '收藏', faved = false, meta = '' } = {}) {
    const card = document.createElement('article');
    card.className = 'll-cn-card';
    card.dataset.item = it.id;
    card.innerHTML = `
        <div class="ll-cn-thumb">${cnIcon(icon, 30)}</div>
        <button type="button" class="ll-cn-card-quick${faved ? ' is-on' : ''}" title="${escapeHtml(quickLabel)}" aria-label="${escapeHtml(quickLabel)}">${cnIcon(quickIcon, 15)}</button>
        <div class="ll-cn-card-body">
            <div class="ll-cn-card-title">${escapeHtml(it.title || it.name || '未命名')}</div>
            <div class="ll-cn-card-meta">${escapeHtml(meta || it.desc || '')}</div>
            <div class="ll-cn-card-foot"><span class="ll-cn-price">${escapeHtml(formatWorldMoney(it.price, cur))}</span><span class="ll-cn-tag">${escapeHtml(it.tag || '推荐')}</span></div>
        </div>
    `;
    return card;
}

export function renderTaobaoApp(root, deps) {
    const { rerender, notify, openApp, openWeChatWith } = deps;
    clearAppBadge('taobao');
    if (activeChatCtx?.backApp === 'taobao') { renderCommerceChatPane(root, activeChatCtx, { rerender, notify }); return; }
    const ui = shopUi.tb;
    const allItems = (sh) => sh.tbItems || [];
    const pendingCnt = getShopState().tbOrders.filter((o) => o.statusIdx < 5 && o.afterSale?.status !== 'returned').length;
    const visibleItems = (sh) => {
        let list = allItems(sh).slice();
        if (ui.nav === 'fav') list = list.filter((x) => sh.fav.includes(x.id));
        if (ui.nav === 'cart') list = list.filter((x) => sh.cart.includes(x.id));
        if (ui.keyword) {
            const q = ui.keyword.toLowerCase();
            list = list.filter((x) => `${x.title || ''} ${x.desc || ''} ${x.shop || ''}`.toLowerCase().includes(q));
        }
        return sortItems(list, ui.sort);
    };

    const generate = (kw, rr, nt) => {
        ui.keyword = String(kw || '').trim();
        ui.loading = true;
        Promise.resolve(enqueueShopFeed('taobao', ui.keyword, getActiveChatId()))
            .catch((err) => nt?.(`生成失败：${err.message}`, 'error'))
            .finally(() => { ui.loading = false; rr(); });
    };

    renderShopHig(root, {
        app: 'taobao', title: '淘宝', searchPlaceholder: '搜索商品，回车生成推荐',
        ui, allItems, generate,
        rail: [
            { id: 'recommend', label: '推荐', icon: 'bag' },
            { id: 'orders', label: '我的订单', icon: 'doc', badge: pendingCnt },
            { id: 'cart', label: '购物车', icon: 'cart', badge: getShopState().cart?.length || 0 },
            { id: 'addr', label: '地址管理', icon: 'pin' },
            { id: 'fav', label: '收藏', icon: 'heart', badge: getShopState().fav?.length || 0 },
        ],
        sideAction: null,
        countText: (sh) => `${visibleItems(sh).length} 件商品`,
        renderContent: (box, ctx) => {
            const { sh, cur } = ctx;
            if (ui.nav === 'orders') { renderOrdersList(box, sh.tbOrders, { backApp: 'taobao', cur, rerender, notify }); return; }
            if (ui.nav === 'addr') { renderTaobaoAddressPane(box, ctx); return; }
            const items = visibleItems(sh);
            if (!items.length) {
                const empty = emptyBlock('没有找到商品，调整关键词或让 AI 生成推荐商品', ui.loading ? '正在生成…' : '按回车搜索或点击生成', 'AI 生成推荐', () => generate(ui.keyword, rerender, notify));
                box.appendChild(empty);
                if (!sh.tbItems.length) autoGenerate('taobao', ui, sh, getActiveChatId(), rerender, notify);
                return;
            }
            const grid = document.createElement('div');
            grid.className = 'll-cn-grid';
            items.forEach((it) => {
                const card = buildItemCard(it, cur, 'bag', {
                    quickIcon: 'cart', quickLabel: '加入购物车',
                    faved: sh.fav.includes(it.id),
                    meta: `${it.shop || ''}${it.sales ? ' · ' + it.sales : ''}`,
                });
                card.querySelector('.ll-cn-card-quick').onclick = (e) => {
                    e.stopPropagation();
                    if (!sh.cart.includes(it.id)) sh.cart.push(it.id);
                    saveChatState(); notify(`已加入购物车：${it.title}`); rerender();
                };
                const pick = () => { ui.selectedId = it.id; if (root.querySelector('.ll-cn-app')?.dataset.hig === 'phone') ui.phoneStage = 'detail'; rerender(); };
                card.onclick = pick;
                card.ondblclick = pick;
                attachHigContextMenu(card, () => [
                    { id: 'similar', label: '看相似商品', icon: 'sparkle' },
                    { id: 'fav', label: sh.fav.includes(it.id) ? '取消收藏' : '收藏', icon: 'heart' },
                    { id: 'alt', label: '让 AI 推荐替代品', icon: 'sparkle' },
                    { id: 'share', label: '转发或请 TA 代付', icon: 'link' },
                    { id: 'chat', label: '联系客服', icon: 'bubble' },
                ], (id) => {
                    if (id === 'similar' || id === 'alt') generate(it.title, rerender, notify);
                    if (id === 'fav') { toggleIn(sh.fav, it.id); saveChatState(); rerender(); }
                    if (id === 'share') openShareToWeChatDialog({ source: 'taobao', title: it.title, subtitle: it.shop, price: it.price, shop: it.shop, desc: it.desc, item: it, allowPayForMe: true, openWeChatWith, rerender, notify });
                    if (id === 'chat') {
                        activeChatCtx = { backApp: 'taobao', chatKey: `tb_${it.id}`, role: `淘宝店铺「${it.shop}」客服`, title: it.shop, item: it.title, price: it.price, floorPrice: Math.round(it.price * 0.9), onDeal: (p) => openBuyDialog('taobao', it, p, rerender, notify) };
                        rerender();
                    }
                });
                grid.appendChild(card);
            });
            box.appendChild(grid);
        },
        renderInspector: (insp, it, ctx) => {
            const { st, sh, cur } = ctx;
            if (!it) { insp.innerHTML = higEmpty('选择商品查看详情'); return; }
            insp.innerHTML = `
                <div class="ll-cn-insp-hero">${cnIcon('bag', 34)}</div>
                <h3>${escapeHtml(it.title)}</h3>
                <div class="ll-cn-price" style="font-size:17px">${escapeHtml(formatWorldMoney(it.price, cur))}</div>
                <p>${escapeHtml(it.desc || '')}</p>
                <p>店铺：${escapeHtml(it.shop || '—')}${it.sales ? ' · ' + escapeHtml(it.sales) : ''}</p>
                <p>规格：${escapeHtml(it.tag || '标准款')} · 当前余额 ${st.wallet.initialized ? escapeHtml(formatWorldMoney(st.wallet.balance, cur)) : '未推演'}</p>
                <div class="ll-cn-insp-acts">
                    <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-cn-buy">立即购买</button>
                    <button type="button" class="ll-btn-xs" id="ll-cn-cart">加入购物车</button>
                    <button type="button" class="ll-btn-xs" id="ll-cn-fav">${sh.fav.includes(it.id) ? '已收藏' : '收藏'}</button>
                    <button type="button" class="ll-btn-xs" id="ll-cn-chat">客服</button>
                    <button type="button" class="ll-btn-xs" id="ll-cn-share">代付</button>
                </div>
            `;
            insp.querySelector('#ll-cn-buy').onclick = () => openBuyDialog('taobao', it, null, rerender, notify);
            insp.querySelector('#ll-cn-cart').onclick = () => { if (!sh.cart.includes(it.id)) sh.cart.push(it.id); saveChatState(); notify('已加入购物车'); rerender(); };
            insp.querySelector('#ll-cn-fav').onclick = () => { toggleIn(sh.fav, it.id); saveChatState(); rerender(); };
            insp.querySelector('#ll-cn-chat').onclick = () => {
                activeChatCtx = { backApp: 'taobao', chatKey: `tb_${it.id}`, role: `淘宝店铺「${it.shop}」客服`, title: it.shop, item: it.title, price: it.price, floorPrice: Math.round(it.price * 0.9), onDeal: (p) => openBuyDialog('taobao', it, p, rerender, notify) };
                rerender();
            };
            insp.querySelector('#ll-cn-share').onclick = () => openShareToWeChatDialog({ source: 'taobao', title: it.title, subtitle: it.shop, price: it.price, shop: it.shop, desc: it.desc, item: it, allowPayForMe: true, openWeChatWith, rerender, notify });
        },
    }, deps);
}

function renderOrdersList(box, orders = [], { backApp = 'taobao', cur = '¥', rerender, notify } = {}) {
    const list = Array.isArray(orders) ? orders : [];
    if (!list.length) { box.innerHTML = higEmpty('暂无订单'); return; }
    box.innerHTML = list.map((o) => `
        <div class="ll-hig-insp-block">
            <div class="ll-hig-insp-kv"><span>${escapeHtml(o.createdAt || o.time || '')}</span><b>${escapeHtml(o.status || '已完成')}</b></div>
            <div class="ll-hig-insp-kv"><span>${escapeHtml((o.items || o.goods || []).map((i) => `${i.name || ''}×${i.qty || 1}`).join('、') || o.title || '订单')}</span><b>${escapeHtml(formatWorldMoney(o.total || o.amount || 0, cur))}</b></div>
        </div>`).join('');
}

function renderTaobaoAddressPane(box, ctx) {
    const { st, sh, rerender, notify } = ctx;
    box.innerHTML = `<div class="ll-cn-subbar"><b>收货地址 (${sh.addresses.length})</b><span class="ll-cn-spacer"></span><button type="button" class="ll-btn-xs" id="ll-cn-addr-friend">导入好友地址</button><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-cn-addr-add">新增地址</button></div><div class="ll-cn-scroll" id="ll-cn-addr-list"></div>`;
    box.querySelector('#ll-cn-addr-friend').onclick = async () => {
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
    box.querySelector('#ll-cn-addr-add').onclick = async () => {
        const res = await openFormDialog({
            title: '新增收货地址',
            fields: [
                { name: 'label', label: '地址标签', placeholder: '如 家 / 公司 / 宿舍', required: true },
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
    const list = box.querySelector('#ll-cn-addr-list');
    if (!sh.addresses.length) { list.innerHTML = higEmpty('暂无收货地址'); return; }
    sh.addresses.forEach((a) => {
        const row = document.createElement('div');
        row.className = 'll-card-row';
        row.innerHTML = `<div class="ll-row-main"><div class="ll-row-title"><b>${escapeHtml(a.label)}</b>${a.isDefault ? '<span class="ll-chip">默认</span>' : ''}</div><small>${escapeHtml(a.receiver)} · ${escapeHtml(a.phone)}</small><small>${escapeHtml(a.detail)}</small></div><div class="ll-row-acts">${!a.isDefault ? '<button type="button" class="ll-btn-xs" data-a="def">设默认</button>' : ''}${sh.addresses.length > 1 ? '<button type="button" class="ll-btn-xs ll-btn-danger">删</button>' : ''}</div>`;
        row.querySelector('[data-a="def"]')?.addEventListener('click', () => { upsertAddress({ id: a.id, isDefault: true }); rerender(); });
        const del = row.querySelector('.ll-btn-danger');
        if (del) bindSoftConfirm(del, () => { removeAddress(a.id); rerender(); }, { confirmText: '确认' });
        list.appendChild(row);
    });
}

export function renderXianyuApp(root, deps) {
    const { rerender, notify, openWeChatWith } = deps;
    clearAppBadge('xianyu');
    if (activeChatCtx?.backApp === 'xianyu') { renderCommerceChatPane(root, activeChatCtx, { rerender, notify }); return; }
    const ui = shopUi.xy;
    const allItems = (sh) => sh.xyItems || [];
    const activeCnt = getShopState().xyListings.filter((l) => l.status === 'active').length;
    const xyOrders = getShopState().tbOrders.filter((o) => o.platform === 'xianyu');
    const boughtPending = xyOrders.filter((o) => o.statusIdx < 5 && o.afterSale?.status !== 'returned').length;

    const generate = (kw, rr, nt) => {
        ui.keyword = String(kw || '').trim();
        ui.loading = true;
        Promise.resolve(enqueueShopFeed('xianyu', ui.keyword, getActiveChatId()))
            .catch((err) => nt?.(`生成失败：${err.message}`, 'error'))
            .finally(() => { ui.loading = false; rr(); });
    };

    const openSellDialog = async () => {
        const st = getChatState();
        const cur = st.wallet.currency || '¥';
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
        try { listItemToXianyu({ bagItemId: res.id, price: res.price, desc: res.desc }); ui.nav = 'mine'; notify('已发布到闲鱼'); rerender(); }
        catch (err) { notify(err.message, 'error'); }
    };

    const visibleItems = (sh) => {
        let list = allItems(sh).slice();
        if (ui.nav === 'local') list = list.filter((x) => /同城|附近|本地|自提|当面/.test(`${x.desc || ''} ${x.sales || ''} ${x.tag || ''}`));
        if (ui.nav === 'fav') list = list.filter((x) => sh.fav.includes(x.id));
        if (ui.keyword) {
            const q = ui.keyword.toLowerCase();
            list = list.filter((x) => `${x.title || ''} ${x.desc || ''} ${x.shop || ''}`.toLowerCase().includes(q));
        }
        return sortItems(list, ui.sort);
    };

    renderShopHig(root, {
        app: 'xianyu', title: '闲鱼', searchPlaceholder: '搜二手好物，回车生成闲置',
        ui, allItems, generate,
        rail: [
            { id: 'plaza', label: '广场推荐', icon: 'sparkle' },
            { id: 'local', label: '同城', icon: 'pin' },
            { id: 'mine', label: '我的闲置', icon: 'bag', badge: activeCnt },
            { id: 'bought', label: '我买到的', icon: 'cart', badge: boughtPending },
            { id: 'sold', label: '我卖出的', icon: 'tag' },
            { id: 'fav', label: '想要', icon: 'heart', badge: getShopState().fav?.length || 0 },
        ],
        sideAction: { icon: 'plus', label: '挂闲置', run: openSellDialog },
        countText: (sh) => `${visibleItems(sh).length} 件闲置`,
        renderContent: (box, ctx) => {
            const { sh, cur } = ctx;
            if (ui.nav === 'bought') { renderOrdersList(box, xyOrders, { backApp: 'xianyu', cur, rerender, notify }); return; }
            if (ui.nav === 'sold') { renderXianyuSoldPane(box, ctx); return; }
            if (ui.nav === 'mine') { renderXianyuMinePane(box, ctx); return; }
            const items = visibleItems(sh);
            if (!items.length) {
                box.appendChild(emptyBlock('附近暂无闲置，让 AI 生成一批试试', ui.loading ? '正在生成…' : '按回车搜索或点击生成', 'AI 生成闲置', () => generate(ui.keyword, rerender, notify)));
                if (!sh.xyItems.length) autoGenerate('xianyu', ui, sh, getActiveChatId(), rerender, notify);
                return;
            }
            const grid = document.createElement('div');
            grid.className = 'll-cn-grid';
            items.forEach((it) => {
                const card = buildItemCard(it, cur, 'tag', {
                    quickIcon: 'heart', quickLabel: '想要', faved: sh.fav.includes(it.id),
                    meta: `${it.shop || ''}${it.sales ? ' · ' + it.sales : ''}`,
                });
                card.querySelector('.ll-cn-card-quick').onclick = (e) => {
                    e.stopPropagation();
                    toggleIn(sh.fav, it.id); saveChatState(); notify(sh.fav.includes(it.id) ? '已标记想要' : '已取消想要'); rerender();
                };
                const pick = () => { ui.selectedId = it.id; if (root.querySelector('.ll-cn-app')?.dataset.hig === 'phone') ui.phoneStage = 'detail'; rerender(); };
                card.onclick = pick;
                card.ondblclick = pick;
                attachHigContextMenu(card, () => [
                    { id: 'contact', label: '联系卖家', icon: 'bubble' },
                    { id: 'want', label: sh.fav.includes(it.id) ? '取消想要' : '想要', icon: 'heart' },
                    { id: 'similar', label: '让 AI 生成类似商品', icon: 'sparkle' },
                    { id: 'share', label: '转发或请 TA 代付', icon: 'link' },
                ], (id) => {
                    if (id === 'contact') {
                        activeChatCtx = { backApp: 'xianyu', chatKey: `xy_${it.id}`, role: `闲鱼个人卖家「${it.shop}」`, title: it.shop, item: it.title, price: it.price, floorPrice: Math.round(it.price * 0.72), onDeal: (p) => openBuyDialog('xianyu', it, p, rerender, notify) };
                        rerender();
                    }
                    if (id === 'want') { toggleIn(sh.fav, it.id); saveChatState(); rerender(); }
                    if (id === 'similar') generate(it.title, rerender, notify);
                    if (id === 'share') openShareToWeChatDialog({ source: 'xianyu', title: it.title, subtitle: it.shop, price: it.price, shop: it.shop, desc: it.desc, item: it, allowPayForMe: true, openWeChatWith, rerender, notify });
                });
                grid.appendChild(card);
            });
            box.appendChild(grid);
        },
        renderInspector: (insp, it, ctx) => {
            const { st, sh, cur } = ctx;
            if (!it) { insp.innerHTML = higEmpty('选择闲置查看详情'); return; }
            insp.innerHTML = `
                <div class="ll-cn-insp-hero">${cnIcon('tag', 34)}</div>
                <h3>${escapeHtml(it.title)}</h3>
                <div class="ll-cn-price" style="font-size:17px">${escapeHtml(formatWorldMoney(it.price, cur))}</div>
                <p>${escapeHtml(it.desc || '')}</p>
                <p>卖家：${escapeHtml(it.shop || '—')}${it.sales ? ' · ' + escapeHtml(it.sales) : ''}</p>
                <p>当前位置：${escapeHtml(geoLabel(st) || '未设定')} · 余额 ${st.wallet.initialized ? escapeHtml(formatWorldMoney(st.wallet.balance, cur)) : '未推演'}</p>
                <div class="ll-cn-insp-acts">
                    <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-cn-buy">拍下</button>
                    <button type="button" class="ll-btn-xs" id="ll-cn-haggle">联系卖家</button>
                    <button type="button" class="ll-btn-xs" id="ll-cn-want">${sh.fav.includes(it.id) ? '已想要' : '想要'}</button>
                    <button type="button" class="ll-btn-xs" id="ll-cn-share">代付</button>
                </div>
            `;
            insp.querySelector('#ll-cn-buy').onclick = () => openBuyDialog('xianyu', it, null, rerender, notify);
            insp.querySelector('#ll-cn-haggle').onclick = () => {
                activeChatCtx = { backApp: 'xianyu', chatKey: `xy_${it.id}`, role: `闲鱼个人卖家「${it.shop}」`, title: it.shop, item: it.title, price: it.price, floorPrice: Math.round(it.price * 0.72), onDeal: (p) => openBuyDialog('xianyu', it, p, rerender, notify) };
                rerender();
            };
            insp.querySelector('#ll-cn-want').onclick = () => { toggleIn(sh.fav, it.id); saveChatState(); rerender(); };
            insp.querySelector('#ll-cn-share').onclick = () => openShareToWeChatDialog({ source: 'xianyu', title: it.title, subtitle: it.shop, price: it.price, shop: it.shop, desc: it.desc, item: it, allowPayForMe: true, openWeChatWith, rerender, notify });
        },
    }, deps);
}

function renderXianyuMinePane(box, ctx) {
    const { st, sh, rerender, notify } = ctx;
    const cur = st.wallet.currency || '¥';
    box.innerHTML = `<div class="ll-cn-scroll" style="padding:12px;display:flex;flex-direction:column;gap:10px;"></div>`;
    const wrap = box.querySelector('.ll-cn-scroll');
    if (!sh.xyListings.length) { wrap.innerHTML = higEmpty('暂无在售闲置，点侧栏「挂闲置」发布', '让 AI 生成一批闲置或把背包物品挂上去'); return; }
    sh.xyListings.forEach((l) => {
        const stTag = l.status === 'sold' ? `已售出 ${formatWorldMoney(l.soldPrice, cur)}` : (l.status === 'off' ? '已下架' : '在售');
        const card = document.createElement('div');
        card.className = 'll-cn-card';
        card.style.cssText = 'cursor:default;';
        card.innerHTML = `<div class="ll-cn-card-body"><div class="ll-cn-card-title">${escapeHtml(l.name)}</div><div class="ll-cn-card-meta">${escapeHtml(stTag)} · 标价 ${escapeHtml(formatWorldMoney(l.price, cur))}</div><div class="ll-cn-card-meta">${escapeHtml(l.desc || '')}</div>${l.status === 'active' ? '<div class="ll-cn-insp-acts"><button type="button" class="ll-btn-xs ll-btn-pri" data-a="summon">召唤买家</button><button type="button" class="ll-btn-xs" data-a="reprice">改价</button><button type="button" class="ll-btn-xs ll-btn-danger" data-a="off">下架</button></div>' : ''}<div class="ll-list" data-buyers></div></div>`;
        if (l.status === 'active') {
            card.querySelector('[data-a="summon"]').onclick = async (e) => {
                const b = e.currentTarget; b.disabled = true; b.textContent = '找买家中…';
                try { const arr = await enqueueSummonXianyuBuyers(l.id, getActiveChatId()); notify(`来了 ${arr.length} 位咨询买家`); rerender(); }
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
            const row = document.createElement('div');
            row.className = 'll-card-row';
            const lastMsg = (sh.chats[by.chatKey] || []).slice(-1)[0]?.text || '';
            row.innerHTML = `<div class="ll-row-main"><div class="ll-row-title"><b>${escapeHtml(by.name)}</b><span class="ll-chip">${escapeHtml(by.style)}</span><span class="ll-chip">出价 ${escapeHtml(formatWorldMoney(by.offer, cur))}</span></div><small>${escapeHtml(lastMsg.slice(0, 44))}</small></div>${l.status === 'active' ? '<div class="ll-row-acts"><button type="button" class="ll-btn-xs" data-a="talk">聊</button><button type="button" class="ll-btn-xs ll-btn-pri" data-a="deal">卖给他</button></div>' : ''}`;
            row.querySelector('[data-a="talk"]')?.addEventListener('click', () => {
                activeChatCtx = { backApp: 'xianyu', chatKey: by.chatKey, role: `想买「${l.name}」的闲鱼买家「${by.name}」（性格：${by.style}，心理上限 ${by.maxPrice}）`, title: by.name, item: l.name, price: l.price, floorPrice: by.maxPrice, onOfferUpdate: (p) => { by.offer = p; saveChatState(); }, onDeal: (p) => { try { const r = acceptXianyuOffer(l.id, by.id, p); notify(`已售出回血 ${formatWorldMoney(r.pay, cur)}`); } catch (err) { notify(err.message, 'error'); } } };
                rerender();
            });
            row.querySelector('[data-a="deal"]')?.addEventListener('click', () => {
                try { const r = acceptXianyuOffer(l.id, by.id); notify(`已卖给 ${by.name}，回血 ${formatWorldMoney(r.pay, cur)}`); rerender(); }
                catch (err) { notify(err.message, 'error'); }
            });
            bBox.appendChild(row);
        });
        wrap.appendChild(card);
    });
}

function renderXianyuSoldPane(box, ctx) {
    const sold = ctx.sh.tbOrders.filter((o) => o.platform === 'xianyu');
    if (!sold.length) { box.innerHTML = higEmpty('暂无卖出的订单'); return; }
    renderOrdersList(box, sold, { backApp: 'xianyu', cur: ctx.cur, rerender: ctx.rerender, notify: ctx.notify });
}
