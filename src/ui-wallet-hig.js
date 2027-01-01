/**
 * ST-LifeLink · 钱包（Apple HIG 三端原生 Wallet 凭证卡体系）
 * macOS：凭证分类侧栏 + Unified Toolbar + Wallet pass 卡片网格 + 背面流水 Inspector
 * iPadOS：侧栏 + 凭证网格；iOS：底部 Tab 保留「钱包」，凭证堆叠卡片点击进入详情看流水
 * 余额与币种来自剧情推演，订单 / 消费 / 打车 / 外卖自动派生凭证与流水，不写死 ¥1000。
 */

import { escapeHtml, uid, getActiveChatId } from './utils.js';
import { getChatState, saveChatState, registerSessionResetHook } from './storage.js';
import { formatWorldMoney } from './world-profile-session.js';
import { higTier, higToolbar, higSearch, higBtn, higRailBtn, higEmpty, openHigMenu, attachHigContextMenu, attachHigDividers } from './ui-hig-kit.js';
import { cnIcon, installShopMapStyles } from './ui-shopmap-kit.js';
import { openFormDialog } from './ui-dialog.js';
import { enqueueRollWallet } from './gate-wiring.js';

const CATEGORIES = [
    { id: 'all', label: '所有凭证', icon: 'creditcard' },
    { id: 'card', label: '支付卡', icon: 'creditcard' },
    { id: 'ticket', label: '票券', icon: 'ticket' },
    { id: 'member', label: '会员卡', icon: 'star' },
    { id: 'order', label: '订单', icon: 'doc' },
    { id: 'bag', label: '背包物品', icon: 'bag' },
];

const state = { cat: 'all', search: '', selectedId: '', expandedId: '', phoneStage: 'list' };
registerSessionResetHook(() => { state.cat = 'all'; state.search = ''; state.selectedId = ''; state.expandedId = ''; state.phoneStage = 'list'; });

function ensurePasses(st) {
    const w = st.wallet;
    if (!Array.isArray(w.passes)) w.passes = [];
    const cur = w.currency || '¥';
    // 支付卡 pass 的余额永远动态读 st.wallet，不存死值
    let main = w.passes.find((p) => p && p.kind === 'balance');
    if (!main) {
        main = { id: 'pass_balance', kind: 'balance', type: 'card', title: '零钱余额', secondary: [], auxiliary: '', back: [], order: 0 };
        w.passes.unshift(main);
    }
    main.primary = w.initialized ? formatWorldMoney(w.balance, cur) : '未推演';
    main.secondary = [`币种 ${cur}`, w.originNote || '剧情推演资产'];
    main.back = (w.ledger || []).slice(-12).reverse().map((t) => ({
        title: t.reason || '交易', detail: t.time || '', amount: `${t.delta >= 0 ? '+' : ''}${formatWorldMoney(t.delta || 0, cur)}`,
    }));
    // 订单自动派生订单凭证
    const orders = st.shop?.tbOrders || [];
    for (const o of orders) {
        const pid = `pass_order_${o.id}`;
        if (w.passes.some((p) => p && p.id === pid)) continue;
        w.passes.push({
            id: pid, kind: 'order', type: 'order', title: o.title || '购物订单',
            primary: formatWorldMoney(o.total ?? o.price ?? 0, cur),
            secondary: [o.shop || o.platform || '订单', o.status || ''],
            auxiliary: `${o.time || st.worldTime.date} · ${o.address || ''}`.trim(),
            back: [{ title: '订单摘要', detail: o.status || '已记录', amount: '' }],
            order: 10 + w.passes.length,
        });
    }
    w.passes.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
    return w.passes;
}

function passMatches(p, cat, q) {
    if (cat === 'bag') return false;
    if (cat !== 'all' && p.type !== cat) return false;
    if (!q) return true;
    return `${p.title || ''} ${p.primary || ''} ${(p.secondary || []).join(' ')} ${p.auxiliary || ''}`.toLowerCase().includes(q);
}

function passCard(p, { expanded = false, on = false } = {}) {
    const el = document.createElement('article');
    el.className = `ll-cn-pass${on ? ' is-on' : ''}`;
    el.dataset.pass = p.id;
    el.draggable = p.kind !== 'balance';
    const backHtml = expanded ? `<div class="ll-cn-pass-back">
        ${(p.back || []).length ? p.back.map((t) => `<div class="ll-cn-tx"><span><b>${escapeHtml(t.title)}</b><br><small>${escapeHtml(t.detail || '')}</small></span><span>${escapeHtml(t.amount || '')}</span></div>`).join('') : '<div class="ll-cn-tx"><small>暂无交易流水</small></div>'}
    </div>` : '';
    el.innerHTML = `
        <div class="ll-cn-pass-primary">
            <div><span class="ll-cn-tag">${escapeHtml(p.type === 'card' ? '支付卡' : p.type === 'ticket' ? '票券' : p.type === 'member' ? '会员卡' : '订单')}</span><b style="margin-top:4px">${escapeHtml(p.title || '凭证')}</b></div>
            <div class="ll-cn-pass-num">${escapeHtml(p.primary || '')}</div>
        </div>
        <div class="ll-cn-pass-secondary">${(p.secondary || []).map((s) => `<span>${escapeHtml(s)}</span>`).join('')}</div>
        <div class="ll-cn-pass-aux"><span>${escapeHtml(p.auxiliary || '')}</span><span>${expanded ? '收起' : '查看背面'}</span></div>
        ${backHtml}
    `;
    return el;
}

export function renderWalletHigApp(root, { rerender, notify } = {}) {
    installShopMapStyles();
    const st = getChatState();
    const w = st.wallet;
    const cur = w.currency || '¥';
    const passes = ensurePasses(st);
    const tier = higTier(root);
    const isPhone = tier === 'phone';
    const isTablet = tier === 'tablet';
    const q = state.search.trim().toLowerCase();
    const list = passes.filter((p) => passMatches(p, state.cat, q));
    const selected = passes.find((p) => p.id === state.selectedId) || null;
    const showInsp = tier === 'desktop' && Boolean(selected);
    const catLabel = CATEGORIES.find((c) => c.id === state.cat)?.label || '所有凭证';
    const searchId = 'll-cn-wl-search';
    const addPass = async () => {
        const res = await openFormDialog({
            title: '添加凭证',
            fields: [
                { name: 'title', label: '凭证名称', required: true },
                { name: 'type', label: '类型', type: 'select', value: 'member', options: [{ value: 'card', label: '支付卡' }, { value: 'ticket', label: '票券' }, { value: 'member', label: '会员卡' }, { value: 'order', label: '订单' }] },
                { name: 'primary', label: '主信息（如 余额 / 券额 / 卡号）', required: true },
                { name: 'aux', label: '备注（可选）' },
            ],
            submitText: '添加',
        });
        if (!res?.title) return;
        w.passes.push({
            id: uid('pass'), kind: 'custom', type: res.type, title: String(res.title).trim().slice(0, 40),
            primary: String(res.primary).trim().slice(0, 40), secondary: [cur], auxiliary: String(res.aux || '').slice(0, 80),
            back: [], order: 20 + w.passes.length,
        });
        saveChatState(); notify?.('已添加凭证'); rerender();
    };
    const rollWallet = async () => {
        try {
            await enqueueRollWallet(getActiveChatId());
            ensurePasses(getChatState());
            notify?.('已按剧情推演资产'); rerender();
        } catch (err) { notify?.(`推演失败：${err.message}`, 'error'); }
    };

    const toolbar = isPhone
        ? `<header class="ll-hig-navbar">
            <div class="ll-hig-nav-left">${state.phoneStage === 'detail' ? `<button type="button" class="ll-hig-back" id="ll-cn-back">${cnIcon('chevLeft', 17)}<span>钱包</span></button>` : `<button type="button" class="ll-hig-btn" id="ll-cn-catmenu" title="切换分类">${cnIcon('folder', 16)}</button>`}</div>
            <div class="ll-hig-nav-title">${state.phoneStage === 'detail' ? escapeHtml(selected?.title || '凭证详情') : escapeHtml(catLabel)}</div>
            <div class="ll-hig-nav-right">${higBtn('ll-cn-tb-add', 'plus', '添加凭证')}</div>
        </header>`
        : higToolbar({
            title: tier === 'desktop' ? '钱包' : catLabel,
            subtitle: tier === 'desktop' ? `${w.initialized ? formatWorldMoney(w.balance, cur) : '未推演'} · ${cur}` : '',
            leading: `${tier === 'desktop' ? `<button type="button" class="ll-hig-btn" id="ll-cn-tb-side" title="显示或收起侧栏">${cnIcon('sidebarLeft', 16)}</button>` : ''}${higSearch(searchId, '搜索凭证', state.search)}`,
            trailing: `${higBtn('ll-cn-tb-roll', 'arrowClockwise', 'AI 推演')}${higBtn('ll-cn-tb-add', 'plus', '添加凭证')}${higBtn('ll-cn-tb-more', 'ellipsis', '更多')}`,
        });

    root.innerHTML = `
        <div class="ll-hig-app ll-cn-app ll-cn-wallet" data-hig="${tier}" data-stage="${isPhone ? state.phoneStage : 'main'}">
            ${toolbar}
            <div class="ll-cn-body">
                ${!isPhone ? `<aside class="ll-hig-rail ll-cn-sidebar" id="ll-cn-rail">
                    ${CATEGORIES.map((c) => higRailBtn(`ll-cn-cat-${c.id}`, c.icon, c.label, { active: state.cat === c.id })).join('')}
                    <div class="ll-cn-side-foot"><div class="ll-cn-bal"><span>可用余额</span><b>${w.initialized ? escapeHtml(formatWorldMoney(w.balance, cur)) : '未推演'}</b></div></div>
                </aside><div class="ll-hig-divider" data-resize="rail"></div>` : ''}
                <main class="ll-hig-detail ll-cn-main">
                    ${isPhone ? `<div class="ll-cn-chips">${CATEGORIES.map((c) => `<button type="button" class="ll-cn-chip${state.cat === c.id ? ' is-on' : ''}" data-chip="${c.id}">${escapeHtml(c.label)}</button>`).join('')}</div>` : `<div class="ll-cn-subbar"><b>${escapeHtml(catLabel)}</b><span class="ll-cn-spacer"></span><small style="color:var(--ll-muted)">${list.length} 张凭证</small></div>`}
                    <div id="ll-cn-content" style="flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:hidden;"></div>
                </main>
                ${showInsp ? '<div class="ll-hig-divider" data-resize="insp"></div>' : ''}
                <aside class="ll-hig-inspector ll-cn-insp" id="ll-cn-insp"${showInsp ? '' : ' style="display:none"'}></aside>
            </div>
        </div>
    `;

    const on = (sel, fn) => { const el = root.querySelector(sel); if (el) el.onclick = fn; };
    on('#ll-cn-tb-side', () => {
        const rail = root.querySelector('#ll-cn-rail');
        const div = root.querySelector('.ll-hig-divider[data-resize="rail"]');
        if (rail) rail.style.display = rail.style.display === 'none' ? '' : 'none';
        if (div) div.style.display = div.style.display === 'none' ? '' : 'none';
    });
    on('#ll-cn-tb-add', addPass);
    on('#ll-cn-tb-roll', rollWallet);
    on('#ll-cn-back', () => { state.phoneStage = 'list'; state.selectedId = ''; rerender(); });
    on('#ll-cn-catmenu', (e) => openHigMenu({
        x: e.clientX, y: e.clientY,
        items: CATEGORIES.map((c) => ({ id: c.id, label: c.label })),
        onPick: (id) => { state.cat = id; state.phoneStage = 'list'; rerender(); },
    }));
    on('#ll-cn-tb-more', (e) => openHigMenu({
        x: e.clientX, y: e.clientY,
        items: [{ id: 'roll', label: '让 AI 按剧情推演资产', icon: 'sparkle' }, { id: 'add', label: '添加凭证', icon: 'plus' }],
        onPick: (id) => { if (id === 'roll') rollWallet(); if (id === 'add') addPass(); },
    }));
    root.querySelectorAll('[data-chip]').forEach((b) => { b.onclick = () => { state.cat = b.dataset.chip; state.phoneStage = 'list'; rerender(); }; });
    root.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => { state.cat = b.dataset.nav.replace('ll-cn-cat-', ''); state.phoneStage = 'list'; rerender(); }; });
    const sEl = root.querySelector(`#${searchId}`);
    if (sEl) sEl.oninput = () => { state.search = sEl.value; rerender(); const again = root.querySelector(`#${searchId}`); if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); } };

    const bindPass = (el, p) => {
        const pick = () => {
            state.selectedId = p.id;
            if (p.kind === 'balance' || state.expandedId === p.id) state.expandedId = state.expandedId === p.id ? '' : p.id;
            if (isPhone) { state.phoneStage = 'detail'; }
            rerender();
        };
        el.onclick = pick;
        attachHigContextMenu(el, () => [
            { id: 'view', label: '查看背面 / 详情', icon: 'creditcard' },
            { id: 'remove', label: '移除凭证', icon: 'trash', danger: p.kind !== 'balance', disabled: p.kind === 'balance' },
            { id: 'ai', label: '让 AI 生成新凭证', icon: 'sparkle' },
        ], (id) => {
            if (id === 'view') { state.selectedId = p.id; state.expandedId = p.id; rerender(); }
            if (id === 'remove' && p.kind !== 'balance') {
                w.passes = w.passes.filter((x) => x.id !== p.id);
                saveChatState(); notify?.('已移除凭证'); rerender();
            }
            if (id === 'ai') rollWallet();
        });
        if (p.kind !== 'balance') {
            el.addEventListener('dragstart', (e) => { e.dataTransfer?.setData('text/plain', p.id); });
            el.addEventListener('dragover', (e) => e.preventDefault());
            el.addEventListener('drop', (e) => {
                e.preventDefault();
                const from = e.dataTransfer?.getData('text/plain');
                if (!from || from === p.id) return;
                const a = w.passes.findIndex((x) => x.id === from);
                const b = w.passes.findIndex((x) => x.id === p.id);
                if (a < 0 || b < 0) return;
                const [moved] = w.passes.splice(a, 1);
                w.passes.splice(b, 0, moved);
                w.passes.forEach((x, i) => { x.order = i; });
                saveChatState(); rerender();
            });
        }
    };

    const content = root.querySelector('#ll-cn-content');
    if (isPhone && state.phoneStage === 'detail') {
        const insp = root.querySelector('#ll-cn-insp');
        insp.style.display = 'flex';
        insp.className = 'll-hig-detail ll-cn-main ll-cn-insp';
        renderPassDetail(insp, selected, st, cur);
        return;
    }
    if (!list.length) {
        const wrap = document.createElement('div');
        wrap.style.cssText = 'flex:1 1 auto;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:24px;';
        wrap.innerHTML = higEmpty('添加凭证或让 AI 根据剧情生成', w.initialized ? '消费、打车、外卖会自动写入订单凭证与流水' : '先按剧情推演余额与币种');
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'll-btn-xs ll-btn-pri';
        btn.textContent = w.initialized ? '添加凭证' : 'AI 推演资产';
        btn.onclick = w.initialized ? addPass : rollWallet;
        wrap.appendChild(btn);
        content.appendChild(wrap);
        return;
    }
    const box = document.createElement('div');
    box.className = 'll-cn-passes';
    list.forEach((p) => {
        const card = passCard(p, { expanded: state.expandedId === p.id, on: state.selectedId === p.id });
        bindPass(card, p);
        box.appendChild(card);
    });
    content.appendChild(box);
    if (showInsp) renderPassDetail(root.querySelector('#ll-cn-insp'), selected, st, cur);
    attachHigDividers(root.querySelector('.ll-cn-app'), { listMin: 180, listMax: 280, inspMin: 260, inspMax: 400 });
}

function renderPassDetail(host, p, st, cur) {
    if (!p) { host.innerHTML = higEmpty('选择凭证查看详情'); return; }
    host.innerHTML = `
        <div class="ll-cn-insp-hero">${cnIcon(p.type === 'ticket' ? 'ticket' : p.type === 'order' ? 'doc' : 'creditcard', 34)}</div>
        <h3>${escapeHtml(p.title)}</h3>
        <div class="ll-cn-price" style="font-size:17px">${escapeHtml(p.primary || '')}</div>
        <p>${(p.secondary || []).map(escapeHtml).join(' · ')}</p>
        <p>${escapeHtml(p.auxiliary || '')}</p>
        <div class="ll-cn-pass-back" style="border-top:1px solid var(--ll-border-soft);margin-top:8px;"><b>背面流水 / 详情</b>
            ${(p.back || []).length ? p.back.map((t) => `<div class="ll-cn-tx"><span><b>${escapeHtml(t.title)}</b><br><small>${escapeHtml(t.detail || '')}</small></span><span>${escapeHtml(t.amount || '')}</span></div>`).join('') : '<div class="ll-cn-tx"><small>暂无流水，消费、打车、外卖完成后自动写入</small></div>'}
        </div>
        <p style="margin-top:6px">钱包余额：${st.wallet.initialized ? escapeHtml(formatWorldMoney(st.wallet.balance, cur)) : '未推演'}</p>
    `;
}
