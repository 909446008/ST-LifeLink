/**
 * ST-LifeLink · Apple HIG 三端原生布局工具箱
 * 统一提供 SF Symbols 语义图标、Unified Toolbar、NSSearchField、
 * Segmented Control、Navigation Bar、Sidebar / Split View 语义与上下文菜单。
 * 样式自注入，只作用于 .ll-hig-* 命名空间，不影响其他 App。
 */

import { escapeHtml } from './utils.js';
import { svgIcon } from './ui-icons.js';
import { appFormFactorOf } from './ui-size-class.js';

const HIG_PATHS = {
    bubble: '<path d="M20.5 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.3 0-2.6-.3-3.7-.8L4 20.5l1.3-4.1A8.5 8.5 0 1 1 20.5 11.5Z"/>',
    bubbleFill: '<path d="M20.5 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.3 0-2.6-.3-3.7-.8L4 20.5l1.3-4.1A8.5 8.5 0 1 1 20.5 11.5Z" fill="currentColor" stroke="none"/>',
    person: '<circle cx="12" cy="8" r="3.6"/><path d="M4.8 20a7.2 7.2 0 0 1 14.4 0"/>',
    personFill: '<circle cx="12" cy="8" r="3.8" fill="currentColor" stroke="none"/><path d="M4.5 20.2a7.5 7.5 0 0 1 15 0Z" fill="currentColor" stroke="none"/>',
    person2: '<circle cx="9" cy="8" r="3.2"/><path d="M2.8 19.5a6.2 6.2 0 0 1 12.4 0"/><path d="M16.4 5.4a3.2 3.2 0 0 1 0 6.2"/><path d="M17.5 14.2a5.8 5.8 0 0 1 3.7 5.3"/>',
    photo: '<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="8.8" cy="9.6" r="1.5"/><path d="m20.5 15.5-4.6-4.3-6.4 6.8"/>',
    photoFill: '<rect x="3.5" y="4.5" width="17" height="15" rx="3" fill="currentColor" stroke="none"/><circle cx="8.8" cy="9.6" r="1.5" fill="var(--ll-card, #fff)" stroke="none"/><path d="m20.5 15.5-4.6-4.3-6.4 6.8Z" fill="var(--ll-card, #fff)" stroke="none"/>',
    bookmark: '<path d="M6.5 4.5h11v15L12 16l-5.5 3.5v-15Z"/>',
    house: '<path d="m3.5 10.8 8.5-7 8.5 7"/><path d="M5.8 9.7V20h12.4V9.7"/><path d="M10 20v-5.5h4V20"/>',
    houseFill: '<path d="m3.5 10.8 8.5-7 8.5 7" fill="currentColor" stroke="none"/><path d="M5.8 9.7V20h12.4V9.7Z" fill="currentColor" stroke="none"/>',
    magnifyingglass: '<circle cx="10.8" cy="10.8" r="6.5"/><path d="m15.8 15.8 4.4 4.4"/>',
    plusBubble: '<path d="M20.5 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.3 0-2.6-.3-3.7-.8L4 20.5l1.3-4.1A8.5 8.5 0 1 1 20.5 11.5Z"/><path d="M12 8v7M8.5 11.5h7"/>',
    squarePencil: '<path d="M12 4H6.5A2.5 2.5 0 0 0 4 6.5v11A2.5 2.5 0 0 0 6.5 20h11a2.5 2.5 0 0 0 2.5-2.5V12"/><path d="m16.4 4.4 3.2 3.2-8 8-3.8.6.6-3.8 8-8Z"/>',
    arrowClockwise: '<path d="M20 11a8 8 0 1 1-2.2-5.5"/><path d="M20 4v5h-5"/>',
    ellipsis: '<circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
    sidebarLeft: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M9 4.5v15"/><path d="M5.8 8.5h1M5.8 12h1M5.8 15.5h1"/>',
    infoCircle: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><circle cx="12" cy="7.8" r="1" fill="currentColor" stroke="none"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3.2v2M12 18.8v2M4.8 4.8l1.4 1.4M17.8 17.8l1.4 1.4M3.2 12h2M18.8 12h2M4.8 19.2l1.4-1.4M17.8 6.2l1.4-1.4"/>',
    video: '<rect x="3" y="6" width="12.5" height="12" rx="2.5"/><path d="m15.5 10 5.5-3v10l-5.5-3"/>',
    phone: '<path d="M6.5 3.5h3l1.3 4-2 1.5a12.5 12.5 0 0 0 6.2 6.2l1.5-2 4 1.3v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.5 5.7a2 2 0 0 1 2-2.2Z"/>',
    paperclip: '<path d="m8.5 12.5 6.8-6.8a3.2 3.2 0 0 1 4.5 4.5l-8 8a5.2 5.2 0 0 1-7.4-7.4l7.8-7.8"/>',
    squareAndArrowUp: '<path d="M12 16V4.5m0 0-4 4m4-4 4 4"/><path d="M4.5 15.5v3A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-3"/>',
    play: '<path d="M8 5.5 18.5 12 8 18.5V5.5Z" fill="currentColor" stroke="none"/>',
    pause: '<rect x="7" y="5.5" width="3.5" height="13" rx="1" fill="currentColor" stroke="none"/><rect x="13.5" y="5.5" width="3.5" height="13" rx="1" fill="currentColor" stroke="none"/>',
    checkmark: '<path d="m5 12.5 4.5 4.5L19 7"/>',
    xmark: '<path d="m6 6 12 12M18 6 6 18"/>',
    chevRight: '<path d="m9 6 6 6-6 6"/>',
    star: '<path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8L12 3.5Z"/>',
    bellSlash: '<path d="M18 9a6 6 0 0 0-11.4-2.6M6.2 9.5A6 6 0 0 0 17 14"/><path d="M6 18h12M10 20.5h4"/><path d="m3.5 3.5 17 17"/>',
    link: '<path d="M10 13.8a4.2 4.2 0 0 0 6 0l2.2-2.2a4.2 4.2 0 0 0-6-6L11 6.8"/><path d="M14 10.2a4.2 4.2 0 0 0-6 0l-2.2 2.2a4.2 4.2 0 0 0 6 6l1.2-1.2"/>',
    docOnDoc: '<rect x="8" y="8" width="11.5" height="12.5" rx="2"/><path d="M15.5 8V5.5A2 2 0 0 0 13.5 3.5H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h2"/>',
    trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12.2a1.5 1.5 0 0 0 1.5 1.3h6.4a1.5 1.5 0 0 0 1.5-1.3L17.5 7"/>',
    personCropCircle: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="9.5" r="3"/><path d="M6.5 18.8a6.2 6.2 0 0 1 11 0"/>',
    twoPeople: '<circle cx="9" cy="8" r="3.2"/><path d="M3 19.5a6 6 0 0 1 12 0"/><path d="M16.5 5.2a3 3 0 0 1 0 5.8"/><path d="M17.8 14.2a5.6 5.6 0 0 1 3.2 5.3"/>',
    sparkle: '<path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6-5.6-1.9 5.6-1.9L12 3Z"/>',
};

const FILLED_TABS = new Set(['bubbleFill', 'personFill', 'photoFill', 'houseFill', 'personCropCircle']);

/** 统一 SF Symbols 风格线性 / 实心图标 */
export function higIcon(name, size = 17) {
    const body = HIG_PATHS[name];
    if (body) {
        const filled = FILLED_TABS.has(name);
        return `<svg class="ll-hig-ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="${filled ? 'none' : 'currentColor'}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
    }
    return svgIcon(name, size);
}

/** 三端档位：phone / tablet / desktop（按 App 容器宽度，受壳级档位封顶） */
export function higTier(root) {
    return appFormFactorOf(root);
}

/** Unified Toolbar：标题 + 分组操作，禁止在内容区堆文字按钮 */
export function higToolbar({ title = '', subtitle = '', leading = '', center = '', trailing = '', className = '' } = {}) {
    const hasTitle = Boolean(title);
    return `<header class="ll-hig-toolbar ${className}">
        <div class="ll-hig-tb-group ll-hig-tb-leading">${leading}</div>
        <div class="ll-hig-tb-title">${hasTitle ? `<span>${escapeHtml(title)}${subtitle ? `<span class="ll-hig-tb-sub">${escapeHtml(subtitle)}</span>` : ''}</span>` : center}</div>
        <div class="ll-hig-tb-group ll-hig-tb-trailing">${trailing}</div>
    </header>`;
}

/** NSSearchField 风格搜索框 */
export function higSearch(id, placeholder = '搜索', value = '') {
    return `<label class="ll-hig-search" for="${escapeHtml(id)}">
        ${higIcon('magnifyingglass', 14)}
        <input id="${escapeHtml(id)}" type="search" autocomplete="off" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(value || '')}" />
    </label>`;
}

/** 工具栏图标按钮（系统语义，带 tooltip / aria-label） */
export function higBtn(id, icon, label, { active = false, title = '', compact = false, danger = false } = {}) {
    return `<button type="button" class="ll-hig-btn${active ? ' is-on' : ''}${compact ? ' is-compact' : ''}${danger ? ' is-danger' : ''}"${id ? ` id="${escapeHtml(id)}"` : ''} title="${escapeHtml(title || label)}" aria-label="${escapeHtml(title || label)}" aria-pressed="${active ? 'true' : 'false'}">${higIcon(icon, 16)}</button>`;
}

/** 侧栏图标 + 短标签入口 */
export function higRailBtn(id, icon, label, { active = false, badge = 0 } = {}) {
    return `<button type="button" class="ll-hig-rail-btn${active ? ' is-on' : ''}"${id ? ` id="${escapeHtml(id)}"` : ''} data-nav="${escapeHtml(id)}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" aria-current="${active ? 'page' : 'false'}">
        ${higIcon(icon, 20)}
        <span>${escapeHtml(label)}</span>
        ${Number(badge) > 0 ? `<i class="ll-hig-rail-badge">${Number(badge) > 99 ? '99+' : badge}</i>` : ''}
    </button>`;
}

/** Segmented Control（系统分段控件） */
export function higSegmented(id, options, active) {
    return `<div class="ll-hig-seg" id="${escapeHtml(id)}" role="tablist">${options.map((o) => `
        <button type="button" role="tab" aria-selected="${o.id === active ? 'true' : 'false'}" class="${o.id === active ? 'is-on' : ''}" data-seg="${escapeHtml(o.id)}">${escapeHtml(o.label)}</button>
    `).join('')}</div>`;
}

/** iOS Navigation Bar：标准返回按钮 + 居中标题 + 右侧操作 */
export function higNavBar({ title = '', backLabel = '', backId = 'll-hig-back', trailing = '' } = {}) {
    return `<header class="ll-hig-navbar">
        <div class="ll-hig-nav-side ll-hig-nav-left">${backLabel ? `<button type="button" class="ll-hig-back" id="${escapeHtml(backId)}">${higIcon('chevLeft', 17)}<span>${escapeHtml(backLabel)}</span></button>` : ''}</div>
        <div class="ll-hig-nav-title">${escapeHtml(title)}</div>
        <div class="ll-hig-nav-side ll-hig-nav-right">${trailing}</div>
    </header>`;
}

/** 系统 secondary text 空状态：不占据整个窗口后让导航消失 */
export function higEmpty(text, hint = '') {
    return `<div class="ll-hig-empty"><span>${escapeHtml(text)}</span>${hint ? `<small>${escapeHtml(hint)}</small>` : ''}</div>`;
}

let menuEl = null;
let menuCleanup = null;

export function closeHigMenu() {
    if (menuCleanup) { menuCleanup(); menuCleanup = null; }
    if (menuEl) { menuEl.remove(); menuEl = null; }
}

/**
 * NSMenu / UIContextMenu 风格上下文菜单：右键或长按调用
 * @param {{x:number,y:number,items:Array<{id:string,label:string,icon?:string,danger?:boolean,disabled?:boolean}>,onPick:Function}} opts
 */
export function openHigMenu({ x, y, items = [], onPick }) {
    installHigStyles();
    closeHigMenu();
    const menu = document.createElement('div');
    menu.className = 'll-hig-menu';
    menu.setAttribute('role', 'menu');
    menu.innerHTML = items.map((it) => `<button type="button" role="menuitem" class="ll-hig-menu-item${it.danger ? ' is-danger' : ''}" data-mid="${escapeHtml(it.id)}" ${it.disabled ? 'disabled' : ''}>${it.icon ? higIcon(it.icon, 14) : '<span class="ll-hig-menu-dot"></span>'}<span>${escapeHtml(it.label)}</span></button>`).join('');
    (document.getElementById('ll-overlay') || document.body).appendChild(menu);
    menuEl = menu;
    const mw = menu.offsetWidth || 176;
    const mh = menu.offsetHeight || 100;
    const left = Math.max(6, Math.min((window.innerWidth || 1200) - mw - 6, Number(x) || 6));
    const top = Math.max(6, Math.min((window.innerHeight || 800) - mh - 6, Number(y) || 6));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
    menu.querySelectorAll('[data-mid]').forEach((btn) => {
        btn.onclick = (e) => {
            e.stopPropagation();
            const id = btn.dataset.mid;
            closeHigMenu();
            try { onPick?.(id); } catch { /* ignore */ }
        };
    });
    const onDown = (e) => { if (!menu.contains(e.target)) closeHigMenu(); };
    const onKey = (e) => { if (e.key === 'Escape') closeHigMenu(); };
    const onScroll = () => closeHigMenu();
    setTimeout(() => {
        document.addEventListener('pointerdown', onDown, true);
        document.addEventListener('keydown', onKey, true);
        window.addEventListener('resize', onScroll);
    }, 0);
    menuCleanup = () => {
        document.removeEventListener('pointerdown', onDown, true);
        document.removeEventListener('keydown', onKey, true);
        window.removeEventListener('resize', onScroll);
    };
    return menu;
}

/** 给列表行绑定系统右键菜单 */
export function attachHigContextMenu(el, items, onPick) {
    if (!el) return;
    el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openHigMenu({ x: e.clientX, y: e.clientY, items: typeof items === 'function' ? items() : items, onPick });
    });
}

/** NSSplitView 1pt 细分隔线，支持拖拽调整相邻栏宽 */
export function attachHigDividers(appEl, { listMin = 220, listMax = 360, inspMin = 260, inspMax = 400 } = {}) {
    if (!appEl) return;
    appEl.querySelectorAll('.ll-hig-divider').forEach((div) => {
        const target = div.dataset.resize; // 'list' | 'insp' | 'rail'
        if (!target) return;
        div.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            div.classList.add('is-dragging');
            const startX = e.clientX;
            const pane = appEl.querySelector(target === 'insp' ? '.ll-hig-inspector' : target === 'rail' ? '.ll-hig-rail' : '.ll-hig-listpane');
            if (!pane) return;
            const startW = pane.getBoundingClientRect().width;
            const sign = target === 'insp' ? -1 : 1;
            const min = target === 'insp' ? inspMin : target === 'rail' ? 56 : listMin;
            const max = target === 'insp' ? inspMax : target === 'rail' ? 220 : listMax;
            const onMove = (ev) => {
                const w = Math.max(min, Math.min(max, startW + sign * (ev.clientX - startX)));
                pane.style.flexBasis = `${Math.round(w)}px`;
            };
            const onUp = () => {
                div.classList.remove('is-dragging');
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
            };
            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
        });
    });
}

/** 手机底部 Tab Bar：3–5 个带 SF Symbols 的顶级入口 */
export function setHigPhoneTabs(setPhoneTabs, { tabs, active, onSelect, visible = true }) {
    if (typeof setPhoneTabs !== 'function') return;
    setPhoneTabs({
        visible,
        tabs: (Array.isArray(tabs) ? tabs : []).map((t) => ({ ...t, iconHtml: higIcon(t.icon, 21) })),
        active,
        onSelect,
    });
}

const HIG_CSS = `
/* ===== Apple HIG 三端原生布局（QQ / 微信 / 贴吧 / 抖音） ===== */
#ll-overlay .ll-hig-app {
    --ll-hig-rail-w: 72px;
    --ll-hig-list-w: 272px;
    --ll-hig-insp-w: 300px;
    --ll-hig-font: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Microsoft YaHei", sans-serif;
    font-family: var(--ll-hig-font);
    display: flex; align-items: stretch; height: 100%; min-height: 0; min-width: 0;
    overflow: hidden; color: var(--ll-fg); background: var(--ll-bg);
}
#ll-overlay .ll-hig-app button,
#ll-overlay .ll-hig-app input { font-family: var(--ll-hig-font); }
#ll-overlay .ll-hig-ico { flex: 0 0 auto; vertical-align: middle; }
#ll-overlay .ll-hig-rail {
    flex: 0 0 var(--ll-hig-rail-w); width: var(--ll-hig-rail-w);
    display: flex; flex-direction: column; align-items: center; gap: 5px;
    padding: 10px 6px calc(10px + env(safe-area-inset-bottom, 0px));
    background: var(--ll-sub); min-height: 0; overflow-y: auto; overflow-x: hidden;
}
#ll-overlay .ll-hig-rail.is-collapsed { --ll-hig-rail-w: 52px; }
#ll-overlay .ll-hig-rail.is-collapsed .ll-hig-rail-btn span { display: none; }
#ll-overlay .ll-hig-rail-avatar {
    width: 34px; height: 34px; border-radius: 50%; position: relative; margin: 2px 0 12px; flex: 0 0 auto;
}
#ll-overlay .ll-hig-rail-avatar .ll-av { width: 34px; height: 34px; }
#ll-overlay .ll-hig-rail-avatar::after {
    content: ''; position: absolute; right: 0; bottom: 0; width: 9px; height: 9px;
    border-radius: 50%; background: #30d158; border: 2px solid var(--ll-bg);
}
#ll-overlay .ll-hig-rail-btn {
    position: relative; flex: 0 0 auto; width: 56px; min-height: 52px;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
    border-radius: 9px; color: var(--ll-muted); cursor: pointer;
    font-size: max(10px, 0.6875rem); line-height: 1.1; white-space: nowrap;
}
#ll-overlay .ll-hig-rail-btn:hover { background: color-mix(in srgb, var(--ll-sub) 80%, var(--ll-fg) 8%); color: var(--ll-fg); }
#ll-overlay .ll-hig-rail-btn.is-on { background: var(--ll-acc-soft); color: var(--ll-acc); font-weight: 600; }
#ll-overlay .ll-hig-rail-btn.is-on::before {
    content: ''; position: absolute; left: -6px; top: 14px; bottom: 14px; width: 3px; border-radius: 2px; background: var(--ll-acc);
}
#ll-overlay .ll-hig-rail-btn .ll-hig-rail-badge {
    position: absolute; top: 4px; right: 6px; min-width: 15px; height: 15px; padding: 0 4px;
    border-radius: 8px; background: #ff3b30; color: #fff; font-size: 10px; font-style: normal;
    display: inline-flex; align-items: center; justify-content: center;
}
#ll-overlay .ll-hig-rail-foot { margin-top: auto; display: flex; flex-direction: column; gap: 4px; align-items: center; flex: 0 0 auto; }
#ll-overlay .ll-hig-rail-foot .ll-hig-btn { width: 28px; height: 28px; }
#ll-overlay .ll-mac-win[data-size="compact"] .ll-hig-rail { gap: 2px; padding: 6px 4px; }
#ll-overlay .ll-mac-win[data-size="compact"] .ll-hig-rail-avatar { margin: 0 0 4px; }
#ll-overlay .ll-mac-win[data-size="compact"] .ll-hig-rail-btn { min-height: 42px; }
#ll-overlay .ll-hig-listpane {
    flex: 0 0 var(--ll-hig-list-w); width: var(--ll-hig-list-w);
    display: flex; flex-direction: column; min-height: 0; min-width: 0; overflow: hidden;
    background: color-mix(in srgb, var(--ll-bg) 92%, var(--ll-sub) 8%);
}
#ll-overlay .ll-hig-detail,
#ll-overlay .ll-hig-inspector {
    flex: 1 1 auto; min-width: 0; min-height: 0; display: flex; flex-direction: column; overflow: hidden;
    background: var(--ll-bg);
}
#ll-overlay .ll-hig-inspector {
    flex: 0 0 var(--ll-hig-insp-w); width: var(--ll-hig-insp-w);
    background: color-mix(in srgb, var(--ll-bg) 94%, var(--ll-sub) 6%);
    overflow-y: auto;
}
#ll-overlay .ll-hig-divider { flex: 0 0 1px; position: relative; background: var(--ll-border-soft); cursor: col-resize; z-index: 2; }
#ll-overlay .ll-hig-divider::after { content: ''; position: absolute; top: 0; bottom: 0; left: -3px; right: -3px; }
#ll-overlay .ll-hig-divider:hover, #ll-overlay .ll-hig-divider.is-dragging { background: var(--ll-acc); }
#ll-overlay .ll-hig-toolbar {
    flex: 0 0 auto; min-height: 44px; display: flex; align-items: center; gap: 8px;
    padding: 0 10px; border-bottom: 1px solid var(--ll-border-soft);
    padding-top: env(safe-area-inset-top, 0px);
    background: color-mix(in srgb, var(--ll-bg) 90%, var(--ll-panel) 10%);
}
#ll-overlay .ll-hig-tb-group { display: flex; align-items: center; gap: 4px; flex: 0 0 auto; min-width: 0; }
#ll-overlay .ll-hig-tb-title {
    flex: 1 1 auto; min-width: 0; text-align: center;
    font-size: max(13px, 0.875rem); font-weight: 600; line-height: 1.25;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
#ll-overlay .ll-hig-tb-title .ll-hig-tb-sub {
    display: block; font-size: max(10.5px, 0.6875rem); font-weight: 400; color: var(--ll-muted);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
#ll-overlay .ll-hig-tb-group + .ll-hig-tb-group { padding-left: 4px; }
#ll-overlay .ll-hig-btn {
    width: 30px; height: 30px; border-radius: 7px; display: inline-flex; align-items: center; justify-content: center;
    color: var(--ll-muted); cursor: pointer; flex: 0 0 auto;
}
#ll-overlay .ll-hig-btn:hover { background: var(--ll-sub); color: var(--ll-fg); }
#ll-overlay .ll-hig-btn.is-on { background: var(--ll-acc-soft); color: var(--ll-acc); }
#ll-overlay .ll-hig-btn.is-danger { color: #ff453a; }
#ll-overlay .ll-hig-btn:disabled { opacity: 0.45; cursor: default; }
#ll-overlay .ll-hig-search {
    flex: 1 1 auto; width: 100%; min-width: 0; height: 28px; padding: 0 8px; gap: 5px;
    display: inline-flex; align-items: center; border-radius: 7px;
    background: var(--ll-sub); border: 1px solid var(--ll-border-soft); color: var(--ll-muted);
}
#ll-overlay .ll-hig-search:focus-within { border-color: var(--ll-acc); box-shadow: 0 0 0 2px var(--ll-acc-soft); }
#ll-overlay .ll-hig-search input {
    flex: 1 1 auto; min-width: 0; width: 100%; border: none; outline: none; background: transparent;
    color: var(--ll-fg); font-size: max(11.5px, 0.75rem); line-height: 1.2;
}
#ll-overlay .ll-hig-search input::placeholder { color: var(--ll-muted); }
#ll-overlay .ll-hig-seg {
    display: inline-flex; align-items: center; padding: 2px; gap: 2px; flex: 0 0 auto;
    border-radius: 8px; background: var(--ll-sub); border: 1px solid var(--ll-border-soft);
}
#ll-overlay .ll-hig-seg button {
    padding: 4px 10px; min-height: 24px; border-radius: 6px; font-size: max(11.5px, 0.75rem);
    color: var(--ll-muted); cursor: pointer; white-space: nowrap;
}
#ll-overlay .ll-hig-seg button.is-on {
    background: var(--ll-card); color: var(--ll-fg); font-weight: 600;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.14);
}
#ll-overlay .ll-hig-list-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 6px; }
#ll-overlay .ll-hig-group-title {
    padding: 10px 8px 4px; font-size: max(10.5px, 0.6875rem); font-weight: 600;
    color: var(--ll-muted); letter-spacing: 0.02em;
}
#ll-overlay .ll-hig-row {
    display: flex; align-items: center; gap: 9px; width: 100%; text-align: left;
    padding: 7px 8px; min-height: 50px; border-radius: 8px; cursor: pointer;
    background: transparent; color: var(--ll-fg); border: none;
}
#ll-overlay .ll-hig-row:hover { background: var(--ll-sub); }
#ll-overlay .ll-hig-row.is-on { background: var(--ll-acc-soft); }
#ll-overlay .ll-hig-row.is-on .ll-hig-row-title { color: var(--ll-acc); }
#ll-overlay .ll-hig-row-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
#ll-overlay .ll-hig-row-title {
    font-size: max(12.5px, 0.8125rem); font-weight: 600; line-height: 1.25;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
#ll-overlay .ll-hig-row-sub {
    font-size: max(11px, 0.6875rem); color: var(--ll-muted); line-height: 1.3;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
#ll-overlay .ll-hig-row-meta { flex: 0 0 auto; display: flex; flex-direction: column; align-items: flex-end; gap: 3px; font-size: max(10px, 0.625rem); color: var(--ll-muted); }
#ll-overlay .ll-hig-row-av { width: 36px; height: 36px; border-radius: 9px; flex: 0 0 auto; overflow: hidden; }
#ll-overlay .ll-hig-row-av .ll-av { width: 100%; height: 100%; }
#ll-overlay .ll-hig-row-av.is-round { border-radius: 50%; }
#ll-overlay .ll-hig-badge {
    min-width: 17px; height: 17px; padding: 0 5px; border-radius: 9px; background: #ff3b30; color: #fff;
    font-size: 10px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center;
}
#ll-overlay .ll-hig-navbar {
    flex: 0 0 auto; min-height: 44px; display: grid; grid-template-columns: 1fr auto 1fr; align-items: center;
    gap: 6px; padding: env(safe-area-inset-top, 0px) 8px 0;
    border-bottom: 1px solid var(--ll-border-soft); background: var(--ll-bg);
}
#ll-overlay .ll-hig-nav-side { display: flex; align-items: center; gap: 4px; min-width: 0; }
#ll-overlay .ll-hig-nav-right { justify-content: flex-end; }
#ll-overlay .ll-hig-nav-title {
    font-size: max(15px, 1rem); font-weight: 600; text-align: center;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 60vw;
}
#ll-overlay .ll-hig-back {
    display: inline-flex; align-items: center; gap: 1px; color: var(--ll-acc); cursor: pointer;
    font-size: max(13px, 0.8125rem); min-height: 34px; padding: 0 4px; white-space: nowrap;
}
#ll-overlay .ll-hig-empty {
    flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
    gap: 5px; text-align: center; padding: 24px; color: var(--ll-muted); font-size: max(12.5px, 0.8125rem);
}
#ll-overlay .ll-hig-empty small { font-size: max(11px, 0.6875rem); opacity: 0.78; }
#ll-overlay .ll-hig-menu {
    position: fixed; z-index: 100099; min-width: 172px; max-width: 240px; padding: 5px;
    border-radius: 9px; border: 1px solid var(--ll-border); background: var(--ll-panel);
    box-shadow: 0 12px 34px rgba(0, 0, 0, 0.32);
    -webkit-backdrop-filter: blur(22px); backdrop-filter: blur(22px);
    display: flex; flex-direction: column; gap: 1px;
}
#ll-overlay .ll-hig-menu-item {
    display: flex; align-items: center; gap: 8px; width: 100%; min-height: 30px;
    padding: 5px 8px; border-radius: 6px; text-align: left; cursor: pointer;
    font-size: max(12px, 0.75rem); color: var(--ll-fg);
}
#ll-overlay .ll-hig-menu-item:hover { background: var(--ll-acc); color: var(--ll-acc-contrast, #fff); }
#ll-overlay .ll-hig-menu-item.is-danger { color: #ff453a; }
#ll-overlay .ll-hig-menu-item.is-danger:hover { background: #ff3b30; color: #fff; }
#ll-overlay .ll-hig-menu-dot { width: 14px; flex: 0 0 14px; }
#ll-overlay .ll-hig-sidebar-section { display: flex; flex-direction: column; gap: 2px; }
#ll-overlay .ll-hig-sidebar-item {
    display: flex; align-items: center; gap: 8px; width: 100%; min-height: 38px;
    padding: 6px 8px; border-radius: 8px; text-align: left; cursor: pointer; color: var(--ll-fg);
}
#ll-overlay .ll-hig-sidebar-item:hover { background: var(--ll-sub); }
#ll-overlay .ll-hig-sidebar-item.is-on { background: var(--ll-acc-soft); color: var(--ll-acc); font-weight: 600; }
#ll-overlay .ll-hig-sidebar-item .ll-hig-row-main { flex: 1 1 auto; }
#ll-overlay .ll-hig-sidebar-item.is-icon-only { justify-content: center; padding: 6px; }
#ll-overlay .ll-hig-sidebar-item.is-icon-only .ll-hig-row-main,
#ll-overlay .ll-hig-sidebar-item.is-icon-only .ll-hig-row-meta { display: none; }
#ll-overlay .ll-hig-bar-av { width: 28px; height: 28px; border-radius: 8px; flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 700; background: var(--ll-acc-soft); color: var(--ll-acc); }
#ll-overlay .ll-hig-sidebar-item.is-on .ll-hig-bar-av { background: var(--ll-acc); color: var(--ll-acc-contrast, #fff); }
#ll-overlay .ll-hig-pane { display: none; flex: 1 1 auto; min-height: 0; min-width: 0; flex-direction: column; overflow: hidden; }
#ll-overlay .ll-hig-pane.is-current { display: flex; }
#ll-overlay .ll-hig-nav-group { display: flex; align-items: center; gap: 4px; }
#ll-overlay .ll-hig-subtoolbar {
    flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 6px;
    padding: 8px 10px; border-bottom: 1px solid var(--ll-border-soft);
}
#ll-overlay .ll-hig-insp-head { padding: 12px 12px 8px; font-size: max(12.5px, 0.8125rem); font-weight: 600; }
#ll-overlay .ll-hig-insp-block { padding: 10px 12px; border-bottom: 1px solid var(--ll-border-soft); }
#ll-overlay .ll-hig-insp-block h4 { margin: 0 0 6px; font-size: max(11px, 0.6875rem); font-weight: 600; color: var(--ll-muted); }
#ll-overlay .ll-hig-insp-kv { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: max(12px, 0.75rem); padding: 3px 0; }
#ll-overlay .ll-hig-insp-kv span { color: var(--ll-muted); }
#ll-overlay .ll-hig-chat-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; }
#ll-overlay .ll-hig-profile-sheet {
    position: fixed; inset: 0; z-index: 100098; display: flex; align-items: center; justify-content: center;
    background: rgba(0, 0, 0, 0.32);
}
#ll-overlay .ll-hig-profile-card {
    width: min(320px, calc(100vw - 32px)); border-radius: 14px; border: 1px solid var(--ll-border);
    background: var(--ll-card); box-shadow: 0 18px 48px rgba(0, 0, 0, 0.3); overflow: hidden;
}
#ll-overlay .ll-wc-hig { --ll-hig-rail-w: 62px; --ll-hig-list-w: 288px; }
#ll-overlay .ll-wc-hig[data-hig="tablet"] { --ll-hig-list-w: 248px; }

/* iPadOS NavigationSplitView 双栏：侧栏功能入口 + 列表，右侧详情 */
#ll-overlay .ll-hig-app[data-hig="tablet"] { --ll-hig-list-w: 248px; }
#ll-overlay .ll-hig-app[data-hig="tablet"] .ll-hig-inspector { display: none !important; }
#ll-overlay .ll-hig-app[data-hig="tablet"] .ll-hig-rail { --ll-hig-rail-w: 64px; }
#ll-overlay .ll-hig-app[data-hig="tablet"] .ll-hig-rail.is-collapsed { --ll-hig-rail-w: 52px; }
#ll-overlay .ll-hig-app.is-list-hidden > .ll-hig-listpane,
#ll-overlay .ll-hig-app.is-list-hidden > .ll-hig-divider[data-resize="list"] { display: none !important; }

/* iOS 单列栈 + 底部 Tab Bar */
#ll-overlay .ll-hig-app[data-hig="phone"] { --ll-hig-rail-w: 0px; --ll-hig-list-w: 0px; }
#ll-overlay .ll-hig-app[data-hig="phone"] > .ll-hig-rail,
#ll-overlay .ll-hig-app[data-hig="phone"] > .ll-hig-listpane,
#ll-overlay .ll-hig-app[data-hig="phone"] > .ll-hig-divider,
#ll-overlay .ll-hig-app[data-hig="phone"] > .ll-hig-inspector { display: none !important; }
#ll-overlay .ll-hig-app[data-hig="phone"] > .ll-hig-detail { flex: 1 1 auto; }
#ll-overlay.ll-mode-phone .ll-phone-tabs {
    border-top: 1px solid var(--ll-border-soft); background: var(--ll-panel);
    -webkit-backdrop-filter: blur(20px); backdrop-filter: blur(20px);
    padding: 4px 4px max(6px, env(safe-area-inset-bottom, 0px));
}
#ll-overlay.ll-mode-phone .ll-hig-app ~ .ll-phone-tabs .ll-phone-tab,
#ll-overlay.ll-mode-phone #ll-phone-tabs .ll-phone-tab {
    flex-direction: column; gap: 2px; min-height: 50px; font-size: max(10px, 0.625rem);
}
#ll-overlay.ll-mode-phone #ll-phone-tabs .ll-phone-tab.is-on { color: var(--ll-acc); }
#ll-overlay.ll-mode-phone #ll-phone-tabs .ll-hig-tab-ico { display: inline-flex; align-items: center; justify-content: center; }
#ll-overlay.ll-mode-phone #ll-phone-tabs .ll-badge {
    position: absolute; top: 3px; right: calc(50% - 22px); min-width: 16px; height: 16px; padding: 0 4px;
    border-radius: 8px; background: #ff3b30; color: #fff; font-size: 10px;
}
#ll-overlay.ll-mode-phone #ll-phone-tabs .ll-phone-tab { position: relative; }

/* 触控命中 44px + Dynamic Type 文本不裁切 */
@media (pointer: coarse) {
    #ll-overlay .ll-hig-btn { width: 40px; height: 40px; }
    #ll-overlay .ll-hig-search { height: 34px; }
    #ll-overlay .ll-hig-menu-item { min-height: 44px; }
    #ll-overlay .ll-hig-seg button { min-height: 34px; }
    #ll-overlay .ll-hig-back { min-height: 44px; }
    #ll-overlay .ll-hig-row { min-height: 56px; }
}
#ll-overlay .ll-hig-app [data-dynamic-text] { line-height: 1.4; overflow-wrap: anywhere; }

/* 桌面视频流网格 / 沉浸播放器 */
#ll-overlay .ll-hig-video-grid {
    flex: 1 1 auto; min-height: 0; overflow-y: auto;
    display: grid; grid-template-columns: repeat(auto-fill, minmax(196px, 1fr));
    gap: 14px; padding: 16px; align-content: start;
}
#ll-overlay .ll-hig-video-card {
    position: relative; border-radius: 11px; overflow: hidden; cursor: pointer;
    border: 1px solid var(--ll-border-soft); background: var(--ll-card);
    display: flex; flex-direction: column; min-width: 0;
}
#ll-overlay .ll-hig-video-card:hover { border-color: var(--ll-acc); }
#ll-overlay .ll-hig-video-poster {
    position: relative; aspect-ratio: 3 / 4; width: 100%; overflow: hidden;
    background: linear-gradient(160deg, #1d2b44, #39234a 55%, #121826);
    background-size: cover; background-position: center;
    display: flex; align-items: center; justify-content: center; color: rgba(255, 255, 255, 0.88);
}
#ll-overlay .ll-hig-video-poster::after {
    content: ''; position: absolute; inset: 0;
    background: linear-gradient(180deg, transparent 45%, rgba(0, 0, 0, 0.72) 100%);
}
#ll-overlay .ll-hig-video-play {
    width: 42px; height: 42px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center;
    background: rgba(0, 0, 0, 0.4); border: 1px solid rgba(255, 255, 255, 0.35); color: #fff;
}
#ll-overlay .ll-hig-video-caption {
    position: absolute; left: 10px; right: 10px; bottom: 8px; z-index: 1;
    color: #fff; font-size: max(11.5px, 0.75rem); line-height: 1.35;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.5);
}
#ll-overlay .ll-hig-video-meta {
    display: flex; align-items: center; justify-content: space-between; gap: 6px;
    padding: 8px 10px; font-size: max(11px, 0.6875rem); color: var(--ll-muted);
}
#ll-overlay .ll-hig-video-meta b { color: var(--ll-fg); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-hig-player-stage {
    flex: 1 1 auto; min-height: 0; position: relative; overflow: hidden;
    background: #0b0d14; color: #fff; display: flex; align-items: center; justify-content: center;
}
#ll-overlay .ll-hig-player-frame {
    position: relative; height: min(100%, 640px); aspect-ratio: 9 / 16; max-width: 100%;
    background-size: cover; background-position: center;
    display: flex; flex-direction: column; justify-content: flex-end;
    box-shadow: 0 14px 48px rgba(0, 0, 0, 0.45);
}
#ll-overlay .ll-hig-player-frame::before {
    content: ''; position: absolute; inset: 0;
    background: linear-gradient(180deg, rgba(0, 0, 0, 0.24), transparent 35%, rgba(0, 0, 0, 0.82) 100%);
}
#ll-overlay .ll-hig-player-ctrl {
    position: absolute; top: 10px; left: 10px; right: 10px; z-index: 2;
    display: flex; align-items: center; justify-content: space-between; gap: 6px;
}
#ll-overlay .ll-hig-player-ctrl .ll-hig-btn { color: #fff; background: rgba(0, 0, 0, 0.35); }
#ll-overlay .ll-hig-player-foot {
    position: relative; z-index: 1; padding: 14px; display: flex; align-items: flex-end; justify-content: space-between; gap: 10px;
}
#ll-overlay .ll-hig-player-rail { display: flex; flex-direction: column; align-items: center; gap: 14px; flex: 0 0 auto; }
#ll-overlay .ll-hig-player-rail button {
    display: flex; flex-direction: column; align-items: center; gap: 2px; color: #fff; cursor: pointer;
    font-size: max(10px, 0.625rem); min-width: 34px;
}
#ll-overlay .ll-hig-immersive {
    flex: 1 1 auto; min-height: 0; position: relative; overflow: hidden;
    background: #0b0d14; color: #fff;
}
#ll-overlay .ll-hig-immersive .ll-hig-player-frame { height: 100%; width: 100%; max-width: none; aspect-ratio: auto; box-shadow: none; }
`;

let installed = false;
export function installHigStyles() {
    if (installed || typeof document === 'undefined') return;
    if (document.getElementById('ll-hig-native-style')) { installed = true; return; }
    const style = document.createElement('style');
    style.id = 'll-hig-native-style';
    style.textContent = HIG_CSS;
    document.head.appendChild(style);
    installed = true;
}
