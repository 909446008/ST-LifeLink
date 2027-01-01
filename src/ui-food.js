/**
 * ST-LifeLink · 外卖 App 真身（L7 / D33）
 * 接管 ui-geo-shells.js 中 renderFoodShellApp 的主体区。
 * 业务全在 food-engine（商家菜品 AI / 计价 / 订单状态机 / 扣款 / 背包），本文件只做三端渲染与交互。
 * 三端：桌面三栏（商家 / 菜品+购物车 / 结算）、平板两栏（右栏并入底部）、手机单栏（商家列表经按钮弹层）。
 * 时间轴展示复用 ll-ride-step 组件类（D23：消费共享 token，不自造轮子）。
 */

import { escapeHtml } from './utils.js';
import { formatWorldMoney } from './world-profile-session.js';
import { getChatState } from './storage.js';
import { notifyUi } from './sync-gate.js';
import { openAnchorMenu } from './ui-controls.js';
import { ensureGeo, currentPlace, timelineSnapshot } from './geo-engine.js';
import { appFormFactorOf } from './ui-size-class.js';
import {
    listMerchants, ensureMerchants, regenerateMerchants, estimateFood,
    placeFoodOrder, foodSnapshot, advanceFoodOrder, cancelFoodOrder, settleFoodOrder,
    getActiveFoodOrder, listFoodHistory,
} from './food-engine.js';

let pickedMerId = '';
let cart = {}; // dishId -> { dishId, name, price, qty }
let addrMode = 'default'; // 'default' | 'here'
let giftPeer = null; // { norm, name } 代点对象
let generating = false;
let confirmMode = false; // 确认下单为右栏内嵌视图（非遮挡），true 时右栏展示明细与支付
let foodCols = [190, 220]; // 桌面三栏自定义列宽（拖分隔线调整，会话内记忆）

function shellModeOf(root) {
    // 按自身容器宽度分档（桌面窗口缩窄跟随降档），壳级 phone/tablet 封顶；详见 ui-size-class.appFormFactorOf
    return appFormFactorOf(root);
}

function cartCount() {
    return Object.values(cart).reduce((a, i) => a + i.qty, 0);
}

function merchantRowsHtml(st) {
    const list = listMerchants(st);
    if (!list.length) return '<div class="ll-shell-empty-sm">商家尚未生成</div>';
    return list.map((m) => `
        <div class="ll-geo-row ${m.id === pickedMerId ? 'is-cur' : ''}" data-mer="${escapeHtml(m.id)}" role="button" tabindex="0">
            <b>${escapeHtml(m.name)}</b>
            <span class="ll-geo-kind">${escapeHtml(m.category)} · 约 ${m.deliveryMin} 分钟</span>
        </div>
    `).join('');
}

function dishRowsHtml(mer, curSymbol) {
    return (mer.dishes || []).map((d) => {
        const inCart = cart[d.id]?.qty || 0;
        // 对标真实外卖：行尾是加购按钮，加购后变形为数量加减器（− qty +）
        const buy = inCart
            ? `<span class="ll-food-stepper"><button type="button" class="ll-food-step" data-minus="${escapeHtml(d.id)}" aria-label="减少一份">−</button><b>${inCart}</b><button type="button" class="ll-food-step" data-plus="${escapeHtml(d.id)}" aria-label="增加一份">+</button></span>`
            : `<button type="button" class="ll-food-add" data-add="${escapeHtml(d.id)}" aria-label="加购一份">+</button>`;
        return `
            <div class="ll-food-dish ${inCart ? 'is-in' : ''}" data-dish="${escapeHtml(d.id)}" role="button" tabindex="0" title="点击加购一份">
                <div class="ll-food-dish-info"><b>${escapeHtml(d.name)}</b><small>${escapeHtml(d.desc || '')}</small></div>
                <div class="ll-food-dish-buy"><span>${formatWorldMoney(d.price, curSymbol)}</span>${buy}</div>
            </div>
        `;
    }).join('');
}

function addrSegHtml(st) {
    const cur = currentPlace(st);
    return `
        <div class="ll-food-seg">
            <button type="button" class="ll-food-seg-btn ${addrMode === 'default' ? 'is-on' : ''}" data-addr="default">送默认地址</button>
            <button type="button" class="ll-food-seg-btn ${addrMode === 'here' ? 'is-on' : ''}" data-addr="here" ${cur ? '' : 'title="未设定当前位置"'}>送当前位置${cur ? '' : '（未设）'}</button>
        </div>
    `;
}

function cartHtml(st, mer) {
    const entries = Object.values(cart);
    const cur = currentPlace(st);
    const emptyBlock = () => `
        <div class="ll-shell-empty-sm">购物车是空的，点击菜品加购</div>
        ${addrSegHtml(st)}
        <div class="ll-shell-acts"><button type="button" class="ll-btn-xs" data-act="gift">${giftPeer ? `代点：${escapeHtml(giftPeer.name)}` : '给好友代点'}</button></div>
    `;
    if (confirmMode && !entries.length) confirmMode = false; // 确认态购物车被清空，回购物车视图
    if (confirmMode) return confirmViewHtml(st, mer, entries, cur);
    if (!entries.length) return emptyBlock();
    const est = estimateFood(st, { merchantId: mer.id, items: entries });
    const curSymbol = st.wallet?.currency || '¥';
    return `
        <div class="ll-food-cart">
            ${entries.map((i) => `
                <div class="ll-food-cart-row">
                    <b>${escapeHtml(i.name)}</b>
                    <span class="ll-food-stepper"><button type="button" class="ll-food-step" data-minus="${escapeHtml(i.dishId)}" aria-label="减少一份">−</button><b>${i.qty}</b><button type="button" class="ll-food-step" data-plus="${escapeHtml(i.dishId)}" aria-label="增加一份">+</button></span>
                    <small>${formatWorldMoney(i.price * i.qty, curSymbol)}</small>
                </div>
            `).join('')}
        </div>
        ${addrSegHtml(st)}
        <div class="ll-ride-est">小计 ${formatWorldMoney(est.subtotal, curSymbol)} + 配送 ${formatWorldMoney(est.deliveryFee, curSymbol)} = ${formatWorldMoney(est.total, curSymbol)} · 约 ${est.etaMin} 分钟送达</div>
        <div class="ll-food-addr">送达：${escapeHtml(addrMode === 'here' ? (cur?.name || '当前位置（未设）') : '默认收货地址')}</div>
        <div class="ll-shell-acts">
            <button type="button" class="ll-btn-xs ll-btn-pri" data-act="place">确认下单</button>
            <button type="button" class="ll-btn-xs" data-act="gift">${giftPeer ? `代点：${escapeHtml(giftPeer.name)}` : '给好友代点'}</button>
            <button type="button" class="ll-btn-xs" data-act="clearcart">清空</button>
        </div>
    `;
}

/** 确认下单视图：右栏内嵌明细（非遮挡，对标真实外卖购物车半屏展开的语义，桌面/手机同构） */
function confirmViewHtml(st, mer, entries, cur) {
    const est = estimateFood(st, { merchantId: mer.id, items: entries });
    const curSymbol = st.wallet?.currency || '¥';
    const balance = Number(st.wallet?.balance || 0);
    const poor = balance < est.total;
    return `
        <div class="ll-food-confirm">
            <div class="ll-food-confirm-row"><span>商家</span><b>${escapeHtml(mer.name)}</b></div>
            <div class="ll-food-confirm-row"><span>餐品</span><b>${escapeHtml(entries.map((i) => `${i.name}×${i.qty}`).join('、'))}</b></div>
            <div class="ll-food-confirm-row"><span>送达</span><b>${escapeHtml(addrMode === 'here' ? (cur?.name || '当前位置（未设）') : '默认收货地址')}${giftPeer ? `（代点给「${escapeHtml(giftPeer.name)}」）` : ''}</b></div>
            <div class="ll-food-confirm-row"><span>合计</span><b>${formatWorldMoney(est.total, curSymbol)}（小计 ${formatWorldMoney(est.subtotal, curSymbol)} + 配送 ${formatWorldMoney(est.deliveryFee, curSymbol)}）· 约 ${est.etaMin} 分钟送达</b></div>
            <div class="ll-food-confirm-row"><span>余额</span><b>${formatWorldMoney(balance, curSymbol)} · 下单即扣款${poor ? ' · 余额不足' : ''}</b></div>
        </div>
        <div class="ll-shell-acts">
            <button type="button" class="ll-btn-xs ll-btn-pri" data-act="pay" ${poor ? 'disabled title="余额不足"' : ''}>支付 ${formatWorldMoney(est.total, curSymbol)}</button>
            <button type="button" class="ll-btn-xs" data-act="backcart">返回修改</button>
        </div>
    `;
}

function stepsHtml(st) {
    const tl = timelineSnapshot(st, 'delivery_active');
    if (!tl) return '';
    const rows = tl.steps.map((s, i) => {
        const state = i <= tl.idx ? 'is-done' : (i === tl.idx + 1 ? 'is-now' : '');
        const doneAt = i <= tl.idx ? tl.cur?.doneAt || '' : '';
        return `
            <div class="ll-ride-step ${state}">
                <i></i><b>${escapeHtml(s.label)}</b>
                <small>${state === 'is-done' ? escapeHtml(doneAt || '已完成') : (state === 'is-now' ? '进行中' : `约 ${s.minutes} 分钟`)}</small>
            </div>
        `;
    }).join('');
    return `<div class="ll-ride-steps">${rows}</div>`;
}

function activeOrderHtml(st, order, mode, snap) {
    const done = order.status === 'done';
    // 起始相位的「下一步」就是本相位（商家接单），不重复展示；配送末段同理
    const nextText = snap?.snap?.next && snap.snap.next.id !== 'deliver' && snap.snap.next.id !== 'accept' ? ` · 下一步：${snap.snap.next.label}` : '';
    const stepText = done
        ? '已送达'
        : (snap?.phaseLabel ? `${snap.phaseLabel}${nextText} · 总剩余约 ${snap.snap?.etaMin ?? 0} 分钟` : '订单进行中');
    return `
        <div class="ll-ride-driver">
            <div class="ll-ride-plate"><b>${escapeHtml(order.merchantName)}</b><span>${escapeHtml(order.merchantCategory || '')}</span></div>
            <div class="ll-ride-meta">${escapeHtml(order.items.map((i) => `${i.name}×${i.qty}`).join('、'))}${order.giftName ? ` · 代点给「${escapeHtml(order.giftName)}」` : ''}</div>
            <div class="ll-ride-meta">送达「${escapeHtml(order.addrLabel)}」${done ? '' : ' · 订单随剧情时间推进'}</div>
        </div>
        ${stepsHtml(st)}
        <div class="ll-ride-now">${escapeHtml(stepText)}</div>
        <div class="ll-shell-acts">
            ${done
                ? '<button type="button" class="ll-btn-xs ll-btn-pri" data-act="settle">收下</button>'
                : `<button type="button" class="ll-btn-xs ll-btn-pri" data-act="advance">推进一步</button>
                   <button type="button" class="ll-btn-xs" data-act="cancel">取消订单</button>`}
        </div>
    `;
}

function historyHtml(st) {
    const list = listFoodHistory(st, 5);
    if (!list.length) return '';
    const statusText = { done: '已送达', settled: '已完成', refunded: '已取消退款' };
    return `
        <div class="ll-shell-side-t">近期订单</div>
        ${list.map((o) => `
            <div class="ll-ride-hist">
                <b>${escapeHtml(o.merchantName)} · ${escapeHtml(o.items.map((i) => `${i.name}×${i.qty}`).join('、'))}</b>
                <small>${escapeHtml(o.createdAt)} · ${formatWorldMoney(o.total, o.currency)} · ${statusText[o.status] || o.status}${o.giftName ? ` · 代点给${escapeHtml(o.giftName)}` : ''}</small>
            </div>
        `).join('')}
    `;
}

/** 打开好友代点选择（仅好友列表，无好友时提示） */
function openGiftMenu(st, anchor, rerender) {
    const friends = (st.contacts || []).filter((c) => c.status === 'friend');
    if (!friends.length) { notifyUi('外卖', '通讯录里还没有好友，先在微信加好友再代点', 'food'); return; }
    openAnchorMenu({
        anchor,
        items: [{ id: '__none__', label: '不代点，自己吃' }, ...friends.map((c) => ({ id: c.norm, label: c.name }))],
        onPick: (id) => {
            if (id === '__none__') giftPeer = null;
            else {
                const c = friends.find((x) => x.norm === id);
                giftPeer = c ? { norm: c.norm, name: c.name } : null;
            }
            rerender();
        },
    });
}

/** 确认下单：右栏切换为内嵌明细视图（非遮挡）；支付动作在这里执行 */
function confirmOrder(st, mer, rerender) {
    const entries = Object.values(cart);
    if (!entries.length) { notifyUi('外卖', '购物车是空的，先加购菜品', 'food'); return; }
    confirmMode = true;
    rerender();
}

function payNow(st, mer, rerender) {
    const entries = Object.values(cart);
    const est = estimateFood(st, { merchantId: mer.id, items: entries });
    try {
        const order = placeFoodOrder(st, { merchantId: mer.id, items: entries, addrMode, giftPeer });
        cart = {};
        confirmMode = false;
        notifyUi('外卖', `${order.merchantName} 已接单，预计 ${est.etaMin} 分钟送达`, 'food');
    } catch (err) {
        notifyUi('外卖', err?.message || '下单失败', 'food');
    }
    rerender();
}

export function renderFoodApp(root) {
    const st = getChatState();
    ensureGeo(st);
    const mode = shellModeOf(root);
    // 渲染先跑一次声明式快照：剧情时间已越过「送达」边界时自动收尾（入背包、转 done）
    const snap = foodSnapshot(st);
    const order = getActiveFoodOrder(st);
    const merchants = listMerchants(st);
    const mer = merchants.find((m) => m.id === pickedMerId) || merchants[0] || null;
    if (mer) pickedMerId = mer.id;

    // 首次惰生成商家（AI 失败本地兜底）；进行中不重复发起；完成后刷新在屏视图（否则首开一直空白）
    if (!merchants.length && !generating) {
        generating = true;
        const done = () => { generating = false; if (typeof document !== 'undefined' && document.contains(root)) rerender(); };
        ensureMerchants(st).then(done).catch(done);
    }

    const headNote = order ? '' : '<span class="ll-shell-note">剧情模拟 · 不会真实下单</span>';
    const genTip = (!merchants.length && generating) ? '<div class="ll-shell-empty">正在结合世界观生成商家与菜品…</div>' : '';

    const bookingHtml = order || !mer ? '' : `
        <aside class="ll-shell-side">
            <div class="ll-shell-side-t">商家</div>
            ${merchantRowsHtml(st)}
            <button type="button" class="ll-btn-xs" data-act="regen">换一批商家</button>
        </aside>
        ${mode === 'desktop' ? '<div class="ll-food-divider" data-div="0" title="拖动调整栏宽"></div>' : ''}
        <main class="ll-shell-main">
            <div class="ll-geo-banner">
                <span class="ll-geo-banner-t">${escapeHtml(mer.name)} · ${escapeHtml(mer.category)}</span>
                ${mode !== 'desktop' ? '<button type="button" class="ll-btn-xs" data-act="list">商家列表</button>' : ''}
            </div>
            ${genTip || dishRowsHtml(mer, st.wallet?.currency || '¥')}
            ${historyHtml(st)}
        </main>
        ${mode === 'desktop' ? '<div class="ll-food-divider" data-div="1" title="拖动调整栏宽"></div>' : ''}
        <aside class="ll-shell-insp">
            <div class="ll-shell-side-t">${confirmMode ? '确认下单' : '购物车与配送'}</div>
            ${cartHtml(st, mer)}
        </aside>
    `;

    const activeHtml = order ? `
        <aside class="ll-shell-side">
            <div class="ll-shell-side-t">订单</div>
            <div class="ll-geo-row is-cur"><b>${escapeHtml(order.merchantName)}</b><span class="ll-geo-kind">${order.items.length} 件餐品</span></div>
        </aside>
        <main class="ll-shell-main">
            <div class="ll-geo-banner"><span class="ll-geo-banner-t">${order.status === 'done' ? '外卖已送达' : '订单进行中'}${order.status !== 'done' && snap?.phaseLabel ? ` · ${escapeHtml(snap.phaseLabel)}` : ''}</span></div>
            ${activeOrderHtml(st, order, mode, snap)}
            ${historyHtml(st)}
        </main>
        <aside class="ll-shell-insp">
            <div class="ll-shell-side-t">订单详情</div>
            <div class="ll-shell-empty-sm">送达后自动入背包（代点则推微信消息）；订单随剧情时间推进，也可点「推进一步」。</div>
        </aside>
    ` : '';

    root.innerHTML = `
        <div class="ll-shell-app ll-shell-food ll-shell-${mode}">
            <div class="ll-shell-head"><b>外卖</b>${headNote}</div>
            <div class="ll-shell-body">${bookingHtml}${activeHtml}</div>
        </div>
    `;

    const rerender = () => renderFoodApp(root);

    // 事件委托绑在 root 上，rerender 复用同一 root 必须防重复绑定（否则一次点击触发 N 次 bump）
    if (root.__llFoodClick) root.removeEventListener('click', root.__llFoodClick);

    // 桌面三栏自定义列宽：divider 占独立列（side/div/main/div/insp 共 5 列），拖拽实时调整
    if (mode === 'desktop' && !order) {
        const body = root.querySelector('.ll-shell-body');
        if (body) {
            body.style.gridTemplateColumns = `${foodCols[0]}px 8px minmax(0, 1fr) 8px ${foodCols[1]}px`;
            body.classList.add('has-divider');
        }
    }

    const bump = (id, delta) => {
        const d = (mer?.dishes || []).find((x) => x.id === id);
        if (!d) return;
        const item = cart[id] || { dishId: d.id, name: d.name, price: d.price, qty: 0 };
        item.qty = item.qty + delta;
        if (item.qty <= 0) delete cart[id];
        else cart[id] = item;
        rerender();
    };

    const onFoodClick = (e) => {
        const addEl = e.target.closest('[data-add]');
        const plusEl = e.target.closest('[data-plus]');
        const minusEl = e.target.closest('[data-minus]');
        if (addEl) { bump(addEl.dataset.add || '', 1); return; }
        if (plusEl) { bump(plusEl.dataset.plus || '', 1); return; }
        if (minusEl) { bump(minusEl.dataset.minus || '', -1); return; }
        const merEl = e.target.closest('[data-mer]');
        if (merEl) { pickedMerId = merEl.dataset.mer || ''; confirmMode = false; cart = {}; rerender(); return; }
        const dishEl = e.target.closest('[data-dish]');
        if (dishEl && !e.target.closest('button')) { bump(dishEl.dataset.dish || '', 1); return; } // 行点击=加购，按钮区不重复计
        const addrEl = e.target.closest('[data-addr]');
        if (addrEl) { addrMode = addrEl.dataset.addr === 'here' ? 'here' : 'default'; rerender(); return; }
        const actEl = e.target.closest('[data-act]');
        if (!actEl) return;
        const act = actEl.dataset.act || '';
        if (act === 'place') { confirmOrder(st, mer, rerender); return; }
        if (act === 'pay') { payNow(st, mer, rerender); return; }
        if (act === 'backcart') { confirmMode = false; rerender(); return; }
        if (act === 'clearcart') { cart = {}; confirmMode = false; rerender(); return; }
        if (act === 'gift') { e.stopPropagation(); openGiftMenu(st, actEl, rerender); return; }
    };
    root.__llFoodClick = onFoodClick;
    root.addEventListener('click', onFoodClick);

    // 桌面栏宽分隔线拖拽：pointer capture + 实时改 grid 列，松手记忆
    root.querySelectorAll('.ll-food-divider').forEach((divEl) => {
        divEl.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            const idx = Number(divEl.dataset.div) === 1 ? 1 : 0;
            const body = root.querySelector('.ll-shell-body');
            if (!body) return;
            const startX = e.clientX;
            const start = foodCols[idx];
            try { divEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
            divEl.classList.add('is-dragging');
            const move = (ev) => {
                const dx = ev.clientX - startX;
                const bodyW = body.clientWidth - 16;
                const next = Math.max(120, Math.min(bodyW - 240 - foodCols[idx === 0 ? 1 : 0], start + (idx === 0 ? dx : -dx)));
                foodCols[idx] = Math.round(next);
                body.style.gridTemplateColumns = `${foodCols[0]}px 8px minmax(0, 1fr) 8px ${foodCols[1]}px`;
            };
            const up = () => {
                divEl.classList.remove('is-dragging');
                divEl.removeEventListener('pointermove', move);
                divEl.removeEventListener('pointerup', up);
                divEl.removeEventListener('pointercancel', up);
            };
            divEl.addEventListener('pointermove', move);
            divEl.addEventListener('pointerup', up);
            divEl.addEventListener('pointercancel', up);
        });
    });

    const regenBtn = root.querySelector('[data-act="regen"]');
    if (regenBtn) regenBtn.onclick = async () => {
        regenBtn.disabled = true;
        pickedMerId = '';
        cart = {};
        await regenerateMerchants(st);
        notifyUi('外卖', '已换一批商家', 'food');
        rerender();
    };
    const advBtn = root.querySelector('[data-act="advance"]');
    if (advBtn) advBtn.onclick = () => {
        advBtn.disabled = true;
        const r = advanceFoodOrder(st); // 送达提示由引擎在送达分支统一推（含代点文案），UI 层不重复弹
        rerender();
    };
    const settleBtn = root.querySelector('[data-act="settle"]');
    if (settleBtn) settleBtn.onclick = () => {
        settleFoodOrder(st);
        notifyUi('外卖', '订单已收下', 'food');
        rerender();
    };
    const cancelBtn = root.querySelector('[data-act="cancel"]');
    if (cancelBtn) cancelBtn.onclick = () => {
        try {
            cancelFoodOrder(st);
            notifyUi('外卖', '订单已取消，餐款全额退回', 'food');
        } catch (err) {
            notifyUi('外卖', err?.message || '取消失败', 'food');
        }
        rerender();
    };
    const listBtn = root.querySelector('[data-act="list"]');
    if (listBtn) listBtn.onclick = () => {
        openAnchorMenu({
            anchor: listBtn,
            items: listMerchants(st).map((m) => ({ id: m.id, label: `${m.name}（${m.category}）` })),
            onPick: (id) => { pickedMerId = id; cart = {}; rerender(); },
        });
    };
}
