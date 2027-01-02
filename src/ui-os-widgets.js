/**
 * ST-LifeLink · 网格吸附标准尺寸桌面组件系统
 * 数据契约保持 st.wallet / st.backpack / st.quests / st.worldTime；
 * 统一订阅 osBus('state') 增量刷新 data-os-bind 节点，不整页重建。
 */

import { escapeHtml } from './utils.js';
import { formatWorldMoney } from './world-profile-session.js';
import { getSettings, saveSettings } from './settings.js';
import { getChatState, saveChatState } from './storage.js';
import { advanceWorldDay, weekdayOf } from './world-clock.js';
import { rollInitialWalletBalance } from './life-engine.js';
import { tryDirectWriteMvuBalance } from './mvu-sync.js';
import { higIcon } from './ui-hig-kit.js';
import { installOsStyles, openOsMenu, openOsPopover, osOn, osToast } from './ui-os-kit.js';

const CATALOG = {
    clock: { title: '剧情时钟', icon: 'sparkle', app: 'calendar', sizes: ['small', 'medium'] },
    wallet: { title: '零钱与背包', icon: 'wallet', app: 'wallet', sizes: ['small', 'medium'] },
    quest: { title: '委托任务', icon: 'star', app: 'calendar', sizes: ['medium', 'large'] },
    location: { title: '位置与出行', icon: 'pin', app: 'map', sizes: ['medium'] },
    messages: { title: '消息与动态', icon: 'bubble', app: 'wechat', sizes: ['medium'] },
    media: { title: '待办与推荐', icon: 'music', app: 'notes', sizes: ['medium'] },
};
const DEFAULT_ORDER = ['clock', 'wallet', 'quest'];
const DEFAULT_SIZES = { clock: 'small', wallet: 'small', quest: 'medium', location: 'medium', messages: 'medium', media: 'medium' };
const SIZE_SPAN = { small: [1, 1], medium: [2, 1], large: [2, 2] };
function spanOf(size, mode) {
    if (mode === 'phone') return size === 'small' ? [2, 1] : [4, 1];
    if (mode === 'tablet') return size === 'small' ? [2, 1] : size === 'medium' ? [3, 1] : [4, 2];
    return SIZE_SPAN[size] || [2, 1];
}

let store = null;
let unsubState = null;
let editing = false;
let layerEl = null;
let stageEl = null;
let callbacks = null;

function getStore() {
    const s = getSettings();
    if (!s.desktopWidgets || typeof s.desktopWidgets !== 'object') s.desktopWidgets = { visible: true };
    store = s.desktopWidgets;
    if (!Array.isArray(store.order) || !store.order.length) store.order = [...DEFAULT_ORDER];
    if (!store.sizes || typeof store.sizes !== 'object') store.sizes = { ...DEFAULT_SIZES };
    for (const k of Object.keys(CATALOG)) if (!store.sizes[k]) store.sizes[k] = DEFAULT_SIZES[k];
    if (store.visible === undefined) store.visible = true;
    return store;
}

function cellSize(mode, containerW) {
    if (mode === 'phone') return { col: Math.max(56, Math.floor((containerW - 24 - 3 * 8) / 4)), gap: 8 };
    if (mode === 'tablet') return { col: Math.max(70, Math.floor((containerW - 36 - 5 * 10) / 6)), gap: 10 };
    return { col: 168, gap: 14 };
}
function gridCols(mode) { return mode === 'phone' ? 4 : mode === 'tablet' ? 6 : 6; }

function nextTimelineEvent(st) {
    const events = st.calendar || st.events || [];
    const today = st.worldTime?.date || '';
    const now = String(st.worldTime?.time || '09:30');
    const todays = events.filter((e) => !e.done && (!e.date || e.date === today));
    const upcoming = todays.find((e) => String(e.time || '') >= now) || todays[0];
    if (!upcoming) return '今日无待办日程';
    const diffMin = (() => {
        const [ah, am] = now.split(':').map(Number);
        const [bh, bm] = String(upcoming.time || '').split(':').map(Number);
        if (!Number.isFinite(bh)) return null;
        return (bh * 60 + bm) - (ah * 60 + am);
    })();
    const when = diffMin == null ? '' : diffMin <= 0 ? '进行中' : diffMin >= 60 ? `${Math.floor(diffMin / 60)} 小时后` : `${diffMin} 分钟后`;
    return `${upcoming.title || '日程'}${when ? ` · ${when}` : ''}`;
}

function lastTransaction(st) {
    const ledger = st.wallet?.ledger || [];
    const last = ledger[ledger.length - 1];
    if (last) return { label: last.note || last.title || '最近交易', amount: last.amount ?? last.delta ?? '' };
    const food = st.food?.active;
    if (food && food.status !== 'done') return { label: `外卖进行中 · ${food.merchantName || ''}`, app: 'food' };
    return null;
}

function widgetBody(key, st) {
    const cur = st.wallet?.currency || '¥';
    const ownedCount = (st.backpack || []).filter((x) => x.status !== 'sold' && (x.qty || 0) > 0).length;
    if (key === 'clock') {
        const todayCount = (st.calendar || st.events || []).filter((e) => !e.done && (!e.date || e.date === st.worldTime?.date)).length;
        return `<div class="ll-os-w-big" data-os-bind="time">${escapeHtml(st.worldTime?.time || '09:30')}</div>
            <div class="ll-os-w-sub" data-os-bind="date">${escapeHtml(st.worldTime?.date || '')} ${escapeHtml(st.worldTime?.weekday || '')}</div>
            <div class="ll-os-w-line"><span data-os-bind="flow">${st.worldTime?.paused ? '时间已暂停' : '剧情时间运行中'}</span><b data-os-bind="today">${todayCount} 项日程</b></div>
            <div class="ll-os-w-foot" data-os-bind="next">${escapeHtml(nextTimelineEvent(st))}</div>`;
    }
    if (key === 'wallet') {
        const tx = lastTransaction(st);
        return `<div class="ll-os-w-big" data-os-bind="balance">${st.wallet?.initialized ? escapeHtml(formatWorldMoney(st.wallet.balance, cur)) : '未推演'}</div>
            <div class="ll-os-w-line"><span data-os-bind="bag">背包 ${ownedCount} 件</span><b data-os-bind="txcount">${(st.wallet?.ledger || []).length} 笔流水</b></div>
            <div class="ll-os-w-foot" data-os-bind="tx">${escapeHtml(tx?.label || '暂无最近交易')}</div>`;
    }
    if (key === 'quest') {
        const active = (st.quests || []).filter((q) => !q.done);
        const first = active[0];
        return `<div class="ll-os-w-title" data-os-bind="qtitle">${escapeHtml(first?.title || '可接委托')}</div>
            <div class="ll-os-w-sub" data-os-bind="qsub">${escapeHtml(first?.client || first?.from || (active.length ? `${active.length} 项进行中` : `${(st.quests || []).length} 条线索可接`))}</div>
            <div class="ll-os-w-line"><span data-os-bind="qreward">${escapeHtml(first?.reward || (active.length ? '进行中' : '点击打开委托板'))}</span><b data-os-bind="qcount">${active.length} 进行中</b></div>`;
    }
    if (key === 'location') {
        const place = st.geo?.currentPlaceName || st.currentPlaceName || '未设定位置';
        const active = st.food?.active ? `外卖：${st.food.active.status}` : (st.rides?.active ? `打车：${st.rides.active.status}` : '暂无进行中行程');
        return `<div class="ll-os-w-title" data-os-bind="place">${escapeHtml(place)}</div>
            <div class="ll-os-w-sub" data-os-bind="worlddate">${escapeHtml(st.worldTime?.date || '')}</div>
            <div class="ll-os-w-foot" data-os-bind="trip">${escapeHtml(active)}</div>`;
    }
    if (key === 'messages') {
        const unreadWc = (st.contacts || []).reduce((n, c) => n + (st.chats?.[c.norm] || []).filter((m) => m.unread).length, 0);
        const unreadQq = Object.values(st.qqTempChats || {}).reduce((n, c) => n + Number(c?.unread || 0), 0);
        const top = st.tieba?.posts?.[0];
        return `<div class="ll-os-w-line"><span>微信 / QQ</span><b data-os-bind="unread">${unreadWc + unreadQq} 条未读</b></div>
            <div class="ll-os-w-foot" data-os-bind="hot">${escapeHtml(top ? `贴吧热帖：${top.title}` : '暂无新帖')}</div>`;
    }
    const todo = (st.notes || []).filter((n) => !n.done).length;
    const vid = st.douyin?.videos?.[st.douyin?.activeIdx || 0];
    return `<div class="ll-os-w-line"><span>备忘录待办</span><b data-os-bind="todo">${todo} 项</b></div>
        <div class="ll-os-w-foot" data-os-bind="video">${escapeHtml(vid ? `推荐：${vid.title}` : '暂无推荐视频')}</div>`;
}

function buildCard(key, st, mode, col) {
    const def = CATALOG[key];
    const size = store.sizes[key] || DEFAULT_SIZES[key];
    const [cw, ch] = spanOf(size, mode);
    const card = document.createElement('section');
    card.className = `ll-os-widget ll-os-w-${key}`;
    card.dataset.wid = key;
    card.dataset.size = size;
    card.style.gridColumn = `span ${Math.min(cw, gridCols(mode))}`;
    card.style.gridRow = `span ${ch}`;
    card.innerHTML = `<div class="ll-os-w-head"><span class="ll-os-w-ico">${higIcon(def.icon, 13)}</span><b>${escapeHtml(def.title)}</b>
        ${editing ? `<span class="ll-os-w-edit"><button type="button" data-wsize="${key}" title="切换尺寸">${higIcon('squarePencil', 12)}</button><button type="button" data-wdel="${key}" title="移除组件">${higIcon('xmark', 12)}</button></span>` : ''}
    </div><div class="ll-os-w-body">${widgetBody(key, st)}</div>`;
    // 单击主体打开对应应用；编辑模式不触发
    card.addEventListener('click', (e) => {
        if (editing || e.target.closest('button')) return;
        callbacks?.onOpenApp?.(def.app);
    });
    card.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        openOsMenu({
            x: e.clientX, y: e.clientY,
            items: [
                { id: 'open', label: '打开应用', icon: 'bubble' },
                { id: 'refresh', label: '刷新数据', icon: 'arrowClockwise' },
                { id: 'size', label: '切换尺寸', icon: 'squarePencil' },
                { id: 'edit', label: editing ? '完成编辑' : '编辑组件', icon: 'gear' },
                ...(key === 'clock' ? [
                    { id: 'nextday', label: '推进一天', icon: 'arrowClockwise' },
                    { id: 'today', label: '回到今天', icon: 'sparkle' },
                    { id: 'pause', label: st.worldTime?.paused ? '恢复时间' : '暂停时间', icon: 'pause' },
                ] : []),
                ...(key === 'wallet' ? [{ id: 'roll', label: 'AI 推演初始资金…', icon: 'sparkle' }] : []),
                { id: 'remove', label: '移除组件', icon: 'trash', danger: true },
            ],
            onPick: (id) => handleWidgetAction(id, key, e.clientX, e.clientY),
        });
    });
    if (editing) {
        card.classList.add('is-editing');
        card.querySelectorAll('[data-wsize]').forEach((b) => { b.onclick = (e) => { e.stopPropagation(); cycleSize(key); }; });
        card.querySelectorAll('[data-wdel]').forEach((b) => { b.onclick = (e) => { e.stopPropagation(); removeWidget(key); }; });
        attachReorderDrag(card, key);
    }
    return card;
}

function attachReorderDrag(card, key) {
    const head = card.querySelector('.ll-os-w-head');
    if (!head) return;
    head.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button')) return;
        e.preventDefault();
        const originX = e.clientX, originY = e.clientY;
        let moved = false, lastEv = null;
        const onMove = (ev) => {
            lastEv = ev;
            if (!moved && Math.hypot(ev.clientX - originX, ev.clientY - originY) > 8) moved = true;
            if (moved) card.style.transform = `translate3d(${ev.clientX - originX}px, ${ev.clientY - originY}px, 0)`;
        };
        const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            card.style.transform = '';
            if (!moved || !lastEv) return;
            const cards = [...layerEl.querySelectorAll('.ll-os-widget')];
            const target = cards.find((c) => {
                if (c === card) return false;
                const r = c.getBoundingClientRect();
                return lastEv.clientX >= r.left && lastEv.clientX <= r.right && lastEv.clientY >= r.top && lastEv.clientY <= r.bottom;
            });
            if (target) reorderWidget(key, target.dataset.wid);
        };
        const evPointInside = (ev, r) => {
            const x = ev.clientX, y = ev.clientY;
            return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
    });
}

function handleWidgetAction(id, key, x, y) {
    const st = getChatState();
    if (id === 'open') callbacks?.onOpenApp?.(CATALOG[key].app);
    else if (id === 'refresh') { window.dispatchEvent(new CustomEvent('stll:os-refresh')); syncWidgetNodes(); osToast('组件已刷新'); }
    else if (id === 'size') cycleSize(key);
    else if (id === 'edit') { editing = !editing; renderOsWidgets(layerEl, stageEl, callbacks); }
    else if (id === 'remove') removeWidget(key);
    else if (id === 'nextday') {
        const r = advanceWorldDay(st, 1);
        saveChatState(); callbacks?.onRerender?.();
        if (r?.notes?.length) osToast(r.notes.join('；'), { duration: 3200 });
    } else if (id === 'today') {
        const wt = st.worldTime || {};
        const target = wt.todayDate || wt.date;
        const diff = Math.round((Date.parse(wt.date) - Date.parse(target)) / 86400000);
        wt.date = target;
        wt.weekday = weekdayOf(target);
        wt.dayCount = Math.max(1, (Number(wt.dayCount) || 1) - Math.max(0, Number.isFinite(diff) ? diff : 0));
        wt.source = 'story';
        saveChatState(); callbacks?.onRerender?.(); osToast('已回到剧情当天');
    } else if (id === 'pause') {
        st.worldTime.paused = !st.worldTime.paused;
        saveChatState(); callbacks?.onRerender?.();
        osToast(st.worldTime.paused ? '剧情时间已暂停' : '剧情时间已恢复');
    } else if (id === 'roll') {
        openOsPopover({
            anchor: document.elementFromPoint(x, y) || document.body,
            html: `<div class="ll-os-confirm"><p>按当前剧情重新推演初始余额？现有流水不会删除。</p><div class="ll-os-confirm-acts"><button type="button" class="is-cancel" data-r="0">取消</button><button type="button" class="is-danger" data-r="1">重新推演</button></div></div>`,
            onMount: (pop) => {
                pop.querySelector('[data-r="0"]').onclick = () => pop.remove();
                pop.querySelector('[data-r="1"]').onclick = async (e) => {
                    pop.remove(); e.currentTarget.disabled = true;
                    try {
                        const res = await rollInitialWalletBalance();
                        tryDirectWriteMvuBalance(res.balance);
                        osToast(`已推演初始资金 ${formatWorldMoney(res.balance, res.currency)}`);
                        callbacks?.onRerender?.();
                    } catch (err) { osToast(`推演失败：${err.message}`); }
                };
            },
        });
    }
}

function cycleSize(key) {
    const opts = CATALOG[key].sizes;
    const cur = store.sizes[key] || opts[0];
    store.sizes[key] = opts[(opts.indexOf(cur) + 1) % opts.length];
    saveSettings();
    renderOsWidgets(layerEl, stageEl, callbacks);
}
function removeWidget(key) {
    store.order = store.order.filter((k) => k !== key);
    saveSettings();
    renderOsWidgets(layerEl, stageEl, callbacks);
}
function reorderWidget(from, to) {
    const arr = store.order;
    const a = arr.indexOf(from), b = arr.indexOf(to);
    if (a < 0 || b < 0 || a === b) return;
    arr.splice(a, 1); arr.splice(b, 0, from);
    saveSettings();
    renderOsWidgets(layerEl, stageEl, callbacks);
}
export function toggleWidgetsEditing() {
    editing = !editing;
    if (layerEl) renderOsWidgets(layerEl, stageEl, callbacks);
    return editing;
}
export function addOsWidget(key) {
    if (!CATALOG[key]) return;
    getStore();
    if (!store.order.includes(key)) store.order.push(key);
    saveSettings();
    if (layerEl) renderOsWidgets(layerEl, stageEl, callbacks);
}

/** 增量刷新变化节点：只写 textContent，不重建卡片 */
export function syncWidgetNodes() {
    if (!layerEl || !layerEl.isConnected) return;
    const st = getChatState();
    const cur = st.wallet?.currency || '¥';
    const ownedCount = (st.backpack || []).filter((x) => x.status !== 'sold' && (x.qty || 0) > 0).length;
    const put = (key, text) => {
        layerEl.querySelectorAll(`[data-os-bind="${key}"]`).forEach((el) => {
            const v = String(text);
            if (el.textContent !== v) el.textContent = v;
        });
    };
    put('time', st.worldTime?.time || '09:30');
    put('date', `${st.worldTime?.date || ''} ${st.worldTime?.weekday || ''}`);
    put('flow', st.worldTime?.paused ? '时间已暂停' : '剧情时间运行中');
    const todayCount = (st.events || []).filter((e) => !e.done && (!e.date || e.date === st.worldTime?.date)).length;
    put('today', `${todayCount} 项日程`);
    put('next', nextTimelineEvent(st));
    put('balance', st.wallet?.initialized ? formatWorldMoney(st.wallet.balance, cur) : '未推演');
    put('bag', `背包 ${ownedCount} 件`);
    put('txcount', `${(st.wallet?.ledger || []).length} 笔流水`);
    const tx = lastTransaction(st);
    put('tx', tx?.label || '暂无最近交易');
    const active = (st.quests || []).filter((q) => !q.done);
    put('qtitle', active[0]?.title || '可接委托');
    put('qsub', active[0]?.client || active[0]?.from || (active.length ? `${active.length} 项进行中` : `${(st.quests || []).length} 条线索可接`));
    put('qreward', active[0]?.reward || (active.length ? '进行中' : '点击打开委托板'));
    put('qcount', `${active.length} 进行中`);
    put('place', st.geo?.currentPlaceName || st.currentPlaceName || '未设定位置');
    put('worlddate', st.worldTime?.date || '');
    put('trip', st.food?.active ? `外卖：${st.food.active.status}` : st.rides?.active ? `打车：${st.rides.active.status}` : '暂无进行中行程');
    const unreadWc = (st.contacts || []).reduce((n, c) => n + (st.chats?.[c.norm] || []).filter((m) => m.unread).length, 0);
    const unreadQq = Object.values(st.qqTempChats || {}).reduce((n, c) => n + Number(c?.unread || 0), 0);
    put('unread', `${unreadWc + unreadQq} 条未读`);
    put('hot', st.tieba?.posts?.[0] ? `贴吧热帖：${st.tieba.posts[0].title}` : '暂无新帖');
    put('todo', `${(st.notes || []).filter((n) => !n.done).length} 项`);
    const vid = st.douyin?.videos?.[st.douyin?.activeIdx || 0];
    put('video', vid ? `推荐：${vid.title}` : '暂无推荐视频');
}

export function renderOsWidgets(targetEl, stage, cbs) {
    installOsStyles();
    layerEl = targetEl; stageEl = stage; callbacks = cbs;
    const cfg = getStore();
    if (!targetEl || !cfg.visible) {
        if (targetEl) targetEl.innerHTML = '';
        return;
    }
    if (!unsubState) unsubState = osOn('state', () => syncWidgetNodes());
    const st = getChatState();
    const mode = (cbs?.getMode ? cbs.getMode() : 'desktop');
    const containerW = (stage?.clientWidth || window.innerWidth || 1200);
    const { col, gap } = cellSize(mode, containerW);
    const grid = document.createElement('div');
    grid.className = `ll-os-wgrid is-${mode}${editing ? ' is-editing' : ''}`;
    grid.style.gridTemplateColumns = `repeat(${gridCols(mode)}, ${col}px)`;
    grid.style.gap = `${gap}px`;
    for (const key of cfg.order) {
        if (!CATALOG[key]) continue;
        grid.appendChild(buildCard(key, st, mode, col));
    }
    targetEl.innerHTML = '';
    targetEl.appendChild(grid);
    if (editing) {
        const add = document.createElement('div');
        add.className = 'll-os-w-add';
        add.innerHTML = `<span>添加组件</span>${Object.entries(CATALOG).filter(([k]) => !cfg.order.includes(k)).map(([k, d]) => `<button type="button" data-add="${k}">${higIcon(d.icon, 12)} ${escapeHtml(d.title)}</button>`).join('') || '<small>已全部添加</small>'}`;
        add.querySelectorAll('[data-add]').forEach((b) => { b.onclick = () => addOsWidget(b.dataset.add); });
        targetEl.appendChild(add);
    }
}

export function handleOsWidgetCommand(action) {
    if (action === 'nextday' || action === 'pause' || action === 'today') handleWidgetAction(action, 'clock', 0, 0);
}

export function disposeOsWidgets() {
    if (unsubState) { unsubState(); unsubState = null; }
    layerEl = null; stageEl = null; callbacks = null;
}
