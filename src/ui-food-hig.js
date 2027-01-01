/**
 * ST-LifeLink · 外卖（Apple HIG 三端原生结构）
 * macOS：商家 Sidebar + 分类菜单与底部购物车栏 + 可选 Inspector
 * iPadOS：商家列表 + 菜单与购物车双栏；iOS：商家列表 → 菜单 → 结算 sheet 压栈
 * 商家与菜品完全由 food-engine 按剧情上下文 AI 动态生成，不写死固定商家。
 */

import { escapeHtml } from './utils.js';
import { formatWorldMoney } from './world-profile-session.js';
import { getChatState } from './storage.js';
import { notifyUi } from './sync-gate.js';
import { ensureGeo, currentPlace, timelineSnapshot } from './geo-engine.js';
import {
    listMerchants, ensureMerchants, regenerateMerchants, estimateFood,
    placeFoodOrder, foodSnapshot, advanceFoodOrder, cancelFoodOrder, settleFoodOrder,
    getActiveFoodOrder, listFoodHistory,
} from './food-engine.js';
import { higTier, higToolbar, higBtn, higNavBar, higSearch, openHigMenu, attachHigContextMenu } from './ui-hig-kit.js';
import { installRideFoodStyles, attachHigDividers } from './ui-ridefood-kit.js';

const state = {
    merId: '',
    cart: {},
    addrMode: 'default',
    inspector: false,
    phoneStage: 'list',
    query: '',
    generating: false,
    generateAttempted: false,
    sheetOpen: false,
};

function wm(st, n) { return formatWorldMoney(n, st?.wallet?.currency || '¥'); }
function cartCount() { return Object.values(state.cart).reduce((a, i) => a + i.qty, 0); }
function cartTotal() { return Object.values(state.cart).reduce((a, i) => a + i.price * i.qty, 0); }

function merchantRows(st, rerender) {
    const list = listMerchants(st);
    const box = rootQuery('.ll-rf-mers');
    if (!box) return;
    if (!list.length) {
        box.innerHTML = `<div class="ll-rf-empty" style="flex:0 0 auto;padding:18px 8px"><span>暂无商家</span><small>AI 尚未生成，点下方重试</small></div>`;
        return;
    }
    box.innerHTML = list.map((m) => `
        <button type="button" class="ll-rf-mer${m.id === state.merId ? ' is-on' : ''}" data-mer="${escapeHtml(m.id)}">
            <span class="ll-rf-mer-thumb">${escapeHtml((m.name || '店').slice(0, 1))}</span>
            <span class="ll-rf-mer-info">
                <span class="ll-rf-mer-name">${escapeHtml(m.name)}</span>
                <span class="ll-rf-mer-sub">★ ${Number(m.rating || 4.6).toFixed(1)} · 月售 ${m.monthlySales || 100} · ${m.distanceKm || 1.2}km · ${m.deliveryMin || 25} 分钟</span>
            </span>
        </button>`).join('');
    box.querySelectorAll('[data-mer]').forEach((b) => {
        b.onclick = () => { state.merId = b.dataset.mer; state.cart = {}; state.sheetOpen = false; if (higTier(currentRoot) === 'phone') state.phoneStage = 'detail'; rerender(); };
        attachHigContextMenu(b, [
            { id: 'select', label: '查看菜单' },
            { id: 'regen', label: '换一批商家' },
        ], (id) => {
            if (id === 'select') { state.merId = b.dataset.mer; rerender(); }
            if (id === 'regen') doRegen(st, rerender);
        });
    });
}

let currentRoot = null;
function rootQuery(sel) { return currentRoot ? currentRoot.querySelector(sel) : null; }

function dishRows(mer, st, rerender) {
    const cur = st.wallet?.currency || '¥';
    const groups = new Map();
    for (const d of (mer.dishes || [])) {
        const cat = d.category || '热销';
        const arr = groups.get(cat) || [];
        arr.push(d);
        groups.set(cat, arr);
    }
    const sections = [...groups.entries()].map(([cat, arr]) => `
        <div class="ll-rf-cat">${escapeHtml(cat)}</div>
        ${arr.map((d) => {
            const qty = state.cart[d.id]?.qty || 0;
            return `<div class="ll-rf-dish" data-dish="${escapeHtml(d.id)}">
                <span class="ll-rf-dish-info"><b>${escapeHtml(d.name)}</b><small>${escapeHtml(d.desc || '')}</small></span>
                <span class="ll-rf-dish-buy"><span>${wm(st, d.price)}</span>
                    ${qty
                        ? `<span class="ll-rf-stepper"><button type="button" data-minus="${escapeHtml(d.id)}" aria-label="减少一份">−</button><b>${qty}</b><button type="button" class="plus" data-plus="${escapeHtml(d.id)}" aria-label="增加一份">+</button></span>`
                        : `<button type="button" class="ll-rf-plus" data-plus="${escapeHtml(d.id)}" title="加入购物车" aria-label="加入购物车">+</button>`}
                </span>
            </div>`;
        }).join('')}
    `).join('');
    return `<div class="ll-rf-menu">${sections}</div>`;
}

function cartBar(st, mer) {
    const n = cartCount();
    const total = cartTotal();
    return `<div class="ll-rf-cartbar">
        <span class="ll-rf-cart-txt">${n ? `已选 <b>${n}</b> 件 · 合计 <b>${wm(st, total)}</b>` : '还没有选菜，点 + 加入购物车'}</span>
        <button type="button" class="ll-rf-cart-btn" data-act="checkout" ${n ? '' : 'disabled'}>去结算</button>
    </div>`;
}

function activeOrderHtml(st, order, snap) {
    const tl = timelineSnapshot(st, 'delivery_active');
    return `<div class="ll-rf-route">
        <div class="ll-rf-route-head"><span>${escapeHtml(order.merchantName)}</span><span>${escapeHtml(snap?.phaseLabel || '进行中')}</span></div>
        <div class="ll-rf-kv"><span>餐品</span><b>${order.items.map((i) => `${escapeHtml(i.name)}×${i.qty}`).join('、')}</b></div>
        <div class="ll-rf-kv"><span>送达地址</span><b>${escapeHtml(order.addrLabel || '')}</b></div>
        <div class="ll-rf-kv"><span>合计</span><b>${wm(st, order.total)}</b></div>
        <div class="ll-rf-grp">配送进度</div>
        <div class="ll-rf-steps">${(tl?.steps || []).map((s, i) => {
            const cls = i <= tl.idx ? 'is-done' : (i === tl.idx + 1 ? 'is-now' : '');
            return `<div class="ll-rf-step ${cls}"><i></i><b>${escapeHtml(s.label)}</b><small>${i <= tl.idx ? '已完成' : (cls === 'is-now' ? '进行中' : `约 ${s.minutes} 分钟`)}</small></div>`;
        }).join('')}</div>
        <div class="ll-rf-sheet-acts">
            ${order.status === 'done'
                ? '<button type="button" class="ll-rf-cart-btn" data-act="settle">确认收下</button>'
                : '<button type="button" class="ll-rf-cart-btn" data-act="advance">推进一步</button><button type="button" class="ll-btn-xs" data-act="cancel">取消订单</button>'}
        </div>
        ${listFoodHistory(st, 3).length ? `<div class="ll-rf-grp">近期订单</div>${listFoodHistory(st, 3).map((o) => `<div class="ll-rf-kv"><span>${escapeHtml(o.merchantName)}</span><b>${wm(st, o.total)}</b></div>`).join('')}` : ''}
    </div>`;
}

function renderInspector(root, st, mer, showInsp) {
    const insp = root.querySelector('.ll-hig-inspector');
    if (!insp) return;
    if (!showInsp) { insp.style.display = 'none'; return; }
    insp.style.display = '';
    const n = cartCount();
    const est = mer ? estimateFood(st, {
        merchantId: mer.id,
        items: Object.values(state.cart).map((i) => ({ dishId: i.dishId, name: i.name, price: i.price, qty: i.qty })),
    }) : null;
    insp.innerHTML = `<div class="ll-rf-grp" style="font-size:max(12.5px,.8125rem);padding:0 0 8px;border-bottom:1px solid var(--ll-border-soft)">购物车明细</div>
        ${n && est ? `<div class="ll-rf-kv"><span>商品小计</span><b>${wm(st, est.subtotal)}</b></div>
            <div class="ll-rf-kv"><span>配送费</span><b>${wm(st, est.deliveryFee)}</b></div>
            <div class="ll-rf-kv"><span>预计送达</span><b>约 ${est.etaMin} 分钟</b></div>
            <div class="ll-rf-kv"><span>合计</span><b>${wm(st, est.total)}</b></div>`
            : '<div class="ll-rf-empty" style="flex:0 0 auto;padding:12px 0"><span>购物车为空</span><small>从菜单点 + 选菜</small></div>'}
        <div class="ll-rf-grp">配送方式</div>
        <button type="button" class="ll-rf-row${state.addrMode === 'default' ? ' is-on' : ''}" data-addr="default"><span class="ll-rf-row-main"><b>默认收货地址</b></span></button>
        <button type="button" class="ll-rf-row${state.addrMode === 'here' ? ' is-on' : ''}" data-addr="here"><span class="ll-rf-row-main"><b>当前位置</b><small>${escapeHtml(currentPlace(st)?.name || '未设定')}</small></span></button>`;
    insp.querySelectorAll('[data-addr]').forEach((b) => {
        b.onclick = () => { state.addrMode = b.dataset.addr; renderInspector(root, st, mer, showInsp); };
    });
}

function renderSheet(root, st, mer, rerender, notify) {
    const host = root.querySelector('#ll-rf-sheet-host');
    if (!host) return;
    if (!state.sheetOpen || !mer) { host.innerHTML = ''; return; }
    const n = cartCount();
    const est = estimateFood(st, {
        merchantId: mer.id,
        items: Object.values(state.cart).map((i) => ({ dishId: i.dishId, name: i.name, price: i.price, qty: i.qty })),
    });
    if (!est) { host.innerHTML = ''; return; }
    host.innerHTML = `<div class="ll-rf-sheet" role="dialog" aria-label="确认下单">
        <div class="ll-rf-sheet-head">确认订单<span>${escapeHtml(mer.name)}</span></div>
        <div class="ll-rf-kv"><span>餐品</span><b>${n} 件 · ${wm(st, est.subtotal)}</b></div>
        <div class="ll-rf-kv"><span>配送费</span><b>${wm(st, est.deliveryFee)}</b></div>
        <div class="ll-rf-kv"><span>合计</span><b>${wm(st, est.total)}</b></div>
        <div class="ll-rf-kv"><span>送达</span><b>${state.addrMode === 'here' ? (currentPlace(st)?.name || '未设定') : '默认收货地址'}</b></div>
        <div class="ll-rf-sheet-acts">
            <button type="button" class="ll-btn-xs" data-sheet="cancel">返回</button>
            <button type="button" class="ll-rf-cart-btn" data-sheet="pay">确认下单</button>
        </div>
    </div>`;
    host.querySelector('[data-sheet="cancel"]').onclick = () => { state.sheetOpen = false; rerender(); };
    host.querySelector('[data-sheet="pay"]').onclick = async () => {
        state.sheetOpen = false;
        try {
            const items = Object.values(state.cart).map((i) => ({ dishId: i.dishId, name: i.name, price: i.price, qty: i.qty }));
            placeFoodOrder(st, { merchantId: mer.id, items, addrMode: state.addrMode });
            try {
                const { addCrossModuleEvent } = await import('./ui-calendar.js');
                addCrossModuleEvent({
                    title: `等外卖 · ${mer.name}`, date: st.worldTime?.date || '', time: st.worldTime?.time || '',
                    note: `${items.map((i) => `${i.name}×${i.qty}`).join('、').slice(0, 80)}，预计 ${est.etaMin} 分钟送达`,
                    source: 'story',
                });
            } catch { /* 日历联动失败不影响下单 */ }
            state.cart = {};
            state.phoneStage = 'detail';
            notifyUi('外卖', `已下单「${mer.name}」，等外卖日程已写入日历`, 'food');
        } catch (err) {
            notifyUi('外卖', err?.message || '下单失败', 'food');
        }
        rerender();
    };
}

async function doRegen(st, rerender, notify, query = '') {
    if (state.generating) return;
    state.generating = true;
    state.merId = '';
    state.cart = {};
    state.sheetOpen = false;
    rerender();
    try {
        await regenerateMerchants(st, { query });
        if (notify) notify('已重新生成商家');
    } catch {
        notify?.('AI 生成失败，请稍后重试', 'error');
    }
    state.generating = false;
    rerender();
}

export function renderFoodApp(root, { rerender, notify } = {}) {
    installRideFoodStyles();
    currentRoot = root;
    const st = getChatState();
    ensureGeo(st);
    const snap = foodSnapshot(st);
    const order = getActiveFoodOrder(st);
    const merchants = listMerchants(st);
    const mer = merchants.find((m) => m.id === state.merId) || merchants[0] || null;
    if (mer) state.merId = mer.id;
    if (order) state.phoneStage = 'detail';
    else if (state.phoneStage === 'detail') state.phoneStage = 'list';

    if (!merchants.length && !state.generateAttempted && !state.generating) {
        state.generateAttempted = true;
        state.generating = true;
        const done = () => { state.generating = false; if (root.isConnected) renderFoodApp(root, { rerender, notify }); };
        ensureMerchants(st).then(done).catch(done);
    }

    const tier = higTier(root);
    const isPhone = tier === 'phone';
    const showInsp = state.inspector && tier === 'desktop';
    const rerenderLocal = () => renderFoodApp(root, { rerender, notify });

    const toolbar = isPhone
        ? higNavBar({
            title: state.phoneStage === 'detail' && order ? '订单追踪' : (state.phoneStage === 'detail' && mer ? mer.name : '外卖'),
            backLabel: state.phoneStage === 'detail' ? (order ? '外卖' : '商家') : '',
            backId: 'll-rf-food-back',
            trailing: higBtn('ll-rf-food-more', 'ellipsis', '更多'),
        })
        : higToolbar({
            title: order ? '订单追踪' : '外卖',
            leading: higSearch('ll-rf-food-search', '搜索或换一批商家', state.query),
            trailing: `${higBtn('ll-rf-food-regen', 'arrowClockwise', '换一批商家')}${higBtn('ll-rf-food-insp', 'infoCircle', '购物车明细', { active: showInsp })}${higBtn('ll-rf-food-more', 'ellipsis', '更多')}`,
        });

    root.innerHTML = `
        <div class="ll-hig-app ll-rf-app" data-app="food" data-hig="${tier}" data-stage="${isPhone ? state.phoneStage : 'main'}">
            ${toolbar}
            <div class="ll-rf-body">
                ${!isPhone ? `<aside class="ll-hig-rail ll-rf-mers"></aside><div class="ll-hig-divider" data-resize="rail"></div>` : ''}
                <main class="ll-hig-detail" id="ll-rf-food-main"></main>
                ${showInsp ? '<div class="ll-hig-divider" data-resize="insp"></div>' : ''}
                <aside class="ll-hig-inspector"${showInsp ? '' : ' style="display:none"'}></aside>
            </div>
            <div id="ll-rf-sheet-host"></div>
        </div>
    `;
    if (isPhone) {
        const rail = document.createElement('aside');
        rail.className = 'll-hig-rail ll-rf-mers';
        root.querySelector('.ll-rf-body').appendChild(rail);
        const back = root.querySelector('#ll-rf-food-back');
        if (back) back.onclick = () => { state.sheetOpen = false; state.phoneStage = order ? 'list' : 'list'; rerenderLocal(); };
    }

    const searchEl = root.querySelector('#ll-rf-food-search');
    if (searchEl) searchEl.onkeydown = (e) => {
        if (e.key !== 'Enter') return;
        state.query = searchEl.value.trim();
        doRegen(st, rerenderLocal, notify, state.query);
    };
    const regenBtn = root.querySelector('#ll-rf-food-regen');
    if (regenBtn) regenBtn.onclick = () => doRegen(st, rerenderLocal, notify, state.query);
    const inspBtn = root.querySelector('#ll-rf-food-insp');
    if (inspBtn) inspBtn.onclick = () => { state.inspector = !state.inspector; rerenderLocal(); };
    const moreBtn = root.querySelector('#ll-rf-food-more');
    if (moreBtn) moreBtn.onclick = (e) => openHigMenu({
        x: e.clientX, y: e.clientY,
        items: [
            { id: 'regen', label: '让 AI 再生成一批商家' },
            { id: 'insp', label: showInsp ? '收起购物车明细' : '显示购物车明细' },
        ],
        onPick: (id) => {
            if (id === 'regen') doRegen(st, rerenderLocal, notify, state.query);
            if (id === 'insp') { state.inspector = !state.inspector; rerenderLocal(); }
        },
    });

    merchantRows(st, rerenderLocal);
    const main = root.querySelector('#ll-rf-food-main');
    if (order) {
        main.innerHTML = activeOrderHtml(st, order, snap);
        main.querySelectorAll('[data-act]').forEach((b) => {
            b.onclick = () => {
                const act = b.dataset.act;
                if (act === 'advance') advanceFoodOrder(st);
                if (act === 'settle') { settleFoodOrder(st); notifyUi('外卖', '订单已收下', 'food'); }
                if (act === 'cancel') {
                    try { cancelFoodOrder(st); notifyUi('外卖', '订单已取消，餐款全额退回', 'food'); }
                    catch (err) { notifyUi('外卖', err?.message || '取消失败', 'food'); }
                }
                rerenderLocal();
            };
        });
    } else if (state.generating) {
        main.innerHTML = '<div class="ll-rf-empty"><span>正在结合当前位置、时间与预算生成商家…</span></div>';
    } else if (!mer || !merchants.length) {
        main.innerHTML = `<div class="ll-rf-empty"><span>AI 暂时没能生成商家</span><small>可重试生成，或换个搜索倾向</small>
            <button type="button" class="ll-rf-cart-btn" id="ll-rf-empty-regen">让 AI 再生成一批商家</button></div>`;
        main.querySelector('#ll-rf-empty-regen').onclick = () => doRegen(st, rerenderLocal, notify, state.query);
    } else {
        main.innerHTML = `${dishRows(mer, st, rerenderLocal)}${cartBar(st, mer)}`;
        main.querySelectorAll('[data-plus]').forEach((b) => {
            b.onclick = () => {
                const d = (mer.dishes || []).find((x) => x.id === b.dataset.plus);
                if (!d) return;
                const item = state.cart[d.id] || { dishId: d.id, name: d.name, price: d.price, qty: 0 };
                item.qty = Math.min(9, item.qty + 1);
                state.cart[d.id] = item;
                rerenderLocal();
            };
        });
        main.querySelectorAll('[data-minus]').forEach((b) => {
            b.onclick = () => {
                const item = state.cart[b.dataset.minus];
                if (!item) return;
                item.qty--;
                if (item.qty <= 0) delete state.cart[item.dishId];
                rerenderLocal();
            };
        });
        main.querySelector('[data-act="checkout"]').onclick = () => { state.sheetOpen = true; renderSheet(root, st, mer, rerenderLocal, notify); };
    }
    if (!isPhone) renderInspector(root, st, mer, showInsp);
    renderSheet(root, st, mer, rerenderLocal, notify);
    attachHigDividers(root.querySelector('.ll-hig-app'), { listMin: 200, listMax: 340, inspMin: 240, inspMax: 380 });
}
