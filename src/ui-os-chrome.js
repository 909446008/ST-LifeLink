/**
 * ST-LifeLink · 三端系统栏与 Dock（macOS Menu Bar / iPadOS & iOS Status Bar）
 * 只输出结构与增量刷新，所有业务动作通过 onAction 回调交给接线层。
 */

import { escapeHtml } from './utils.js';
import { higIcon } from './ui-hig-kit.js';
import { installOsStyles, openOsPopover, closeOsPopover, openOsMenu, osOn, osToast } from './ui-os-kit.js';

const APP_MENUS = {
    wechat: ['聊天', '通讯录', '窗口', '帮助'],
    qq: ['会话', '联系人', '窗口', '帮助'],
    tieba: ['贴吧', '帖子', '窗口', '帮助'],
    douyin: ['推荐', '直播', '窗口', '帮助'],
    calendar: ['日程', '显示', '窗口', '帮助'],
    notes: ['备忘录', '格式', '窗口', '帮助'],
    wallet: ['钱包', '账单', '窗口', '帮助'],
    taobao: ['商品', '订单', '窗口', '帮助'],
    xianyu: ['闲置', '消息', '窗口', '帮助'],
    settings: ['设置', '外观', '窗口', '帮助'],
};
const DEFAULT_MENU = ['文件', '编辑', '显示', '窗口', '帮助'];
let boundOverlay = null;
let chromeCfg = null;
let unsubState = null;

function ico(name, size = 13) { return `<span class="ll-os-ico">${higIcon(name, size)}</span>`; }

function wifiBattHtml() {
    return `${ico('radio', 12)}<span class="ll-os-batt"><i></i></span>`;
}
function signalHtml() {
    return `<span class="ll-os-sig"><b style="height:4px"></b><b style="height:6px"></b><b style="height:8px"></b><b style="height:11px"></b></span>${ico('radio', 12)}<span class="ll-os-batt"><i></i></span>`;
}

function menubarHtml(mode, cfg) {
    const focusId = cfg.getFocusApp();
    const appLabel = cfg.getFocusLabel() || (focusId ? '应用' : '访达');
    const menus = focusId ? (APP_MENUS[focusId] || DEFAULT_MENU) : ['文件', '编辑', '显示', '前往', '窗口', '帮助'];
    const time = escapeHtml(cfg.getClockTime());
    return `<header class="ll-os-menubar" id="ll-os-menubar">
        <div class="ll-os-mb-left">
            <button type="button" class="ll-os-mb-btn ll-os-apple" data-os-menu="apple" title="系统菜单" aria-label="系统菜单">L</button>
            <button type="button" class="ll-os-mb-btn ll-os-mb-app" data-os-menu="app">${escapeHtml(appLabel)}</button>
            ${menus.map((m, i) => `<button type="button" class="ll-os-mb-btn ll-os-mb-item" data-os-menu="item" data-mi="${i}">${escapeHtml(m)}</button>`).join('')}
        </div>
        <div class="ll-os-mb-right">
            <button type="button" class="ll-os-mb-btn" data-os-menu="search" title="聚焦搜索" aria-label="聚焦搜索">${ico('magnifyingglass', 13)}</button>
            <button type="button" class="ll-os-mb-btn" data-os-menu="control" title="控制中心" aria-label="控制中心">${ico('sidebarLeft', 13)}</button>
            <button type="button" class="ll-os-mb-btn" data-os-menu="status" title="网络与电池">${wifiBattHtml()}</button>
            <button type="button" class="ll-os-mb-btn ll-os-mb-clock" data-os-menu="clock" data-os-clock>${time}</button>
        </div>
    </header>`;
}

function statusbarHtml(mode, cfg) {
    const time = escapeHtml(cfg.getClockTime());
    if (mode === 'tablet') {
        return `<header class="ll-os-statusbar" id="ll-os-statusbar">
            <div class="ll-os-sb-left"><span data-os-clock>${time}</span><small style="opacity:.72;font-weight:400;" data-os-date>${escapeHtml(cfg.getClockDate())}</small></div>
            <div class="ll-os-sb-center"><button type="button" class="ll-os-dots" data-os-act="multitask" title="多任务" aria-label="多任务"><i></i><i></i><i></i></button></div>
            <div class="ll-os-sb-right">${wifiBattHtml()}</div>
        </header>`;
    }
    return `<header class="ll-os-statusbar" id="ll-os-statusbar">
        <div class="ll-os-sb-left"><span data-os-clock>${time}</span></div>
        <div class="ll-os-sb-center"><span class="ll-os-island" aria-hidden="true"></span></div>
        <div class="ll-os-sb-right">${signalHtml()}</div>
    </header>`;
}

function controlCenterPopover(anchor, cfg) {
    const theme = cfg.getThemeMode() || 'auto';
    const widgetsOn = cfg.getWidgetsVisible() !== false;
    openOsPopover({
        anchor, width: 244,
        html: `<div class="ll-os-pop-head">控制中心</div>
            <div class="ll-os-pop-grid">
                <button type="button" class="ll-os-ctrl is-on" data-cc="wifi">${ico('radio', 15)}<b>无线局域网</b><small>剧情联动</small></button>
                <button type="button" class="ll-os-ctrl ${widgetsOn ? 'is-on' : ''}" data-cc="widgets">${ico('tile', 15)}<b>桌面组件</b><small>${widgetsOn ? '已显示' : '已隐藏'}</small></button>
            </div>
            <div class="ll-os-pop-head" style="margin-top:6px;">外观</div>
            <div class="ll-os-seg" style="margin:0 4px 6px;">
                <button type="button" data-cc="theme" data-tm="auto" class="${theme === 'auto' ? 'is-on' : ''}">自动</button>
                <button type="button" data-cc="theme" data-tm="light" class="${theme === 'light' ? 'is-on' : ''}">浅色</button>
                <button type="button" data-cc="theme" data-tm="dark" class="${theme === 'dark' ? 'is-on' : ''}">深色</button>
            </div>
            <div style="padding:0 4px 4px;">
                <button type="button" class="ll-os-pop-item" data-cc="tile">${ico('tile', 14)}<span>平铺窗口</span></button>
                <button type="button" class="ll-os-pop-item" data-cc="closeall">${ico('xmark', 14)}<span>关闭所有应用</span></button>
            </div>`,
        onMount: (pop) => {
            pop.querySelectorAll('[data-cc]').forEach((b) => {
                b.onclick = () => {
                    const act = b.dataset.cc;
                    if (act === 'theme') cfg.onAction('set-theme', b.dataset.tm);
                    else cfg.onAction(act === 'widgets' ? 'toggle-widgets' : act === 'tile' ? 'tile-windows' : act === 'closeall' ? 'close-all' : 'noop');
                    if (act === 'theme') {
                        pop.querySelectorAll('[data-cc="theme"]').forEach((x) => x.classList.toggle('is-on', x === b));
                    }
                };
            });
        },
    });
}

function appleMenuPopover(anchor, cfg) {
    openOsPopover({
        anchor, width: 220,
        items: [
            { id: 'about', label: '关于 LifeLink', icon: 'infoCircle' },
            { id: 'settings', label: '系统设置…', icon: 'gear' },
            { id: 'sep1', label: '' },
            { id: 'closeall', label: '关闭所有应用', icon: 'xmark' },
            { id: 'quit', label: '退出 LifeLink', icon: 'xmark', danger: true },
        ].filter((x) => x.id !== 'sep1'),
        onPick: (id) => {
            if (id === 'quit') cfg.onAction('quit-shell');
            else if (id === 'closeall') cfg.onAction('close-all');
            else if (id === 'settings') cfg.onAction('open-app', 'settings');
            else osToast('LifeLink · 三端剧情模拟外壳');
        },
    });
}

function appMenuPopover(anchor, mi, cfg) {
    const focusId = cfg.getFocusApp();
    const menus = focusId ? (APP_MENUS[focusId] || DEFAULT_MENU) : ['文件', '编辑', '显示', '前往', '窗口', '帮助'];
    const label = menus[mi] || '窗口';
    const map = {
        文件: [['new', '新建窗口', 'plusBubble'], ['close', '关闭当前应用', 'xmark']],
        编辑: [['undo', '撤销', 'arrowClockwise'], ['settings', '偏好设置…', 'gear']],
        显示: [['widgets', '显示/隐藏组件', 'tile'], ['theme', '切换外观', 'sun']],
        前往: [['home', '回到桌面', 'house'], ['settings', '系统设置', 'gear']],
        窗口: [['tile', '平铺窗口', 'tile'], ['minimize', '最小化', 'chevDown'], ['closeall', '关闭所有应用', 'xmark']],
        帮助: [['about', '关于 LifeLink', 'infoCircle']],
    };
    const items = map[label] || [
        ['close', '关闭当前应用', 'xmark'],
        ['tile', '平铺窗口', 'tile'],
        ['closeall', '关闭所有应用', 'xmark'],
    ];
    openOsPopover({
        anchor, width: 208,
        items: items.map(([id, text, icon]) => ({ id, label: text, icon })),
        onPick: (id) => {
            if (id === 'closeall') cfg.onAction('close-all');
            else if (id === 'close') cfg.onAction('close-current');
            else if (id === 'tile') cfg.onAction('tile-windows');
            else if (id === 'minimize') cfg.onAction('minimize-current');
            else if (id === 'home') cfg.onAction('show-desktop');
            else if (id === 'widgets') cfg.onAction('toggle-widgets');
            else if (id === 'settings') cfg.onAction('open-app', 'settings');
            else if (id === 'theme') cfg.onAction('cycle-theme');
            else osToast(`${label} · ${cfg.getFocusLabel() || '访达'}`);
        },
    });
}

function clockPopover(anchor, cfg) {
    openOsPopover({
        anchor, width: 230,
        html: `<div class="ll-os-pop-head">${escapeHtml(cfg.getClockDate())} · ${escapeHtml(cfg.getClockTime())}</div>
            <button type="button" class="ll-os-pop-item" data-clk="calendar">${higIcon('sparkle', 14)}<span>打开日历</span></button>
            <button type="button" class="ll-os-pop-item" data-clk="nextday">${higIcon('arrowClockwise', 14)}<span>推进一天</span></button>
            <button type="button" class="ll-os-pop-item" data-clk="pause">${higIcon('pause', 14)}<span>暂停 / 恢复时间</span></button>`,
        onMount: (pop) => {
            pop.querySelectorAll('[data-clk]').forEach((b) => {
                b.onclick = () => { const id = b.dataset.clk; closeOsPopover(); cfg.onAction(id === 'calendar' ? 'open-app' : id, id === 'calendar' ? 'calendar' : undefined); };
            });
        },
    });
}

export function renderOsDock(dockEl, { mode, apps, runningIds = new Set(), badgeOf = () => 0, onAction, guide = false }) {
    if (!dockEl) return;
    const ids = mode === 'phone' ? ['wechat', 'qq', 'douyin', 'settings']
        : mode === 'tablet' ? ['wechat', 'qq', 'douyin', 'calendar', 'settings']
            : (apps || []).map((a) => a.id);
    const list = ids.map((id) => (apps || []).find((a) => a.id === id)).filter(Boolean);
    const tile = (a) => {
        const badge = Number(badgeOf(a.id)) || 0;
        const running = runningIds.has(a.id);
        return `<button type="button" class="ll-app-tile ll-os-dock-tile" data-os-dock="${a.id}" title="${escapeHtml(a.label)}">
            <span class="ll-app-ico is-app-${a.id}" style="background:${a.bg};">
                ${a.iconInner || ''}
                ${badge > 0 ? `<i class="ll-ico-badge">${badge > 99 ? '99+' : badge}</i>` : ''}
            </span>
            ${mode === 'desktop' && running ? '<i class="ll-run-dot"></i>' : ''}
        </button>`;
    };
    dockEl.innerHTML = list.map(tile).join('')
        + (mode === 'desktop' ? `<span class="ll-os-dock-sep"></span><button type="button" class="ll-app-tile ll-os-dock-tile" data-os-dock="__trash" title="废纸篓"><span class="ll-app-ico ll-os-trash">${higIcon('trash', 20)}</span></button>` : '');
    if (mode === 'desktop' && guide) {
        osToast('点按 Dock 打开应用', { duration: 2600 });
    }
}

function bindChromeOnce(overlayEl) {
    if (boundOverlay === overlayEl) return;
    boundOverlay = overlayEl;
    overlayEl.addEventListener('click', (e) => {
        const cfg = chromeCfg;
        if (!cfg) return;
        const mb = e.target.closest('[data-os-menu]');
        if (mb) {
            const kind = mb.dataset.osMenu;
            if (kind === 'apple') appleMenuPopover(mb, cfg);
            else if (kind === 'app') appMenuPopover(mb, Number(mb.dataset.mi) || 0, cfg);
            else if (kind === 'control') controlCenterPopover(mb, cfg);
            else if (kind === 'clock') clockPopover(mb, cfg);
            else if (kind === 'status') openOsPopover({ anchor: mb, width: 190, items: [{ id: 'net', label: '剧情网络 · 已连接', icon: 'radio' }, { id: 'bat', label: '电量 100%', icon: 'sparkle' }] });
            else if (kind === 'search') cfg.onAction('search');
            return;
        }
        const act = e.target.closest('[data-os-act]');
        if (act && act.dataset.osAct === 'multitask') cfg.onAction('multitask');
        const dockBtn = e.target.closest('[data-os-dock]');
        if (dockBtn) {
            const id = dockBtn.dataset.osDock;
            if (id === '__trash') cfg.onAction('trash');
            else cfg.onAction('open-app', id);
        }
    });
    overlayEl.addEventListener('contextmenu', (e) => {
        const cfg = chromeCfg;
        if (!cfg) return;
        const dockBtn = e.target.closest('[data-os-dock]');
        if (dockBtn && cfg.getMode() === 'desktop') {
            e.preventDefault();
            const id = dockBtn.dataset.osDock;
            const items = id === '__trash'
                ? [{ id: 'empty', label: '清倒废纸篓', icon: 'trash' }]
                : [
                    { id: 'show', label: '显示', icon: 'bubble' },
                    { id: 'close', label: '关闭', icon: 'xmark' },
                    { id: 'closeall', label: '关闭所有应用', icon: 'xmark' },
                    { id: 'quit', label: '退出 LifeLink', icon: 'xmark', danger: true },
                ];
            openOsMenu({
                x: e.clientX, y: e.clientY, items,
                onPick: (act) => {
                    if (act === 'closeall') cfg.onAction('close-all');
                    else if (act === 'quit') cfg.onAction('quit-shell');
                    else if (act === 'close') cfg.onAction('close-app', id);
                    else if (act === 'show') cfg.onAction('open-app', id);
                    else osToast('废纸篓已清空');
                },
            });
            return;
        }
        if (e.target.closest('#ll-stage') && cfg.getMode() === 'desktop' && (e.target === overlayEl.querySelector('#ll-stage') || e.target.classList.contains('ll-mac-wins-layer'))) {
            e.preventDefault();
            openOsMenu({
                x: e.clientX, y: e.clientY,
                items: [
                    { id: 'closeall', label: '关闭所有应用', icon: 'xmark' },
                    { id: 'widgets', label: '显示/隐藏组件', icon: 'tile' },
                    { id: 'quit', label: '退出 LifeLink', icon: 'xmark', danger: true },
                ],
                onPick: (act) => {
                    if (act === 'closeall') cfg.onAction('close-all');
                    else if (act === 'widgets') cfg.onAction('toggle-widgets');
                    else cfg.onAction('quit-shell');
                },
            });
        }
    });
    if (unsubState) unsubState();
    unsubState = osOn('state', () => syncOsChromeTime());
}

/** 增量同步时钟 + 聚焦应用名，绝不重建顶栏 DOM */
export function syncOsChromeTime() {
    if (!boundOverlay || !chromeCfg) return;
    const cfg = chromeCfg;
    const time = cfg.getClockTime();
    const date = cfg.getClockDate();
    boundOverlay.querySelectorAll('[data-os-clock]').forEach((el) => { if (el.textContent !== time) el.textContent = time; });
    boundOverlay.querySelectorAll('[data-os-date]').forEach((el) => { if (el.textContent !== date) el.textContent = date; });
    const focusEl = boundOverlay.querySelector('.ll-os-mb-app');
    if (focusEl) {
        const label = cfg.getFocusLabel() || '访达';
        if (focusEl.textContent !== label) focusEl.textContent = label;
    }
}

export function renderOsChrome(overlayEl, cfg) {
    installOsStyles();
    chromeCfg = cfg;
    bindChromeOnce(overlayEl);
    const barHost = overlayEl.querySelector('#ll-os-bar-host');
    if (!barHost) return;
    const mode = cfg.getMode();
    const want = mode === 'desktop' ? 'menubar' : 'statusbar';
    if (barHost.dataset.kind !== want || barHost.dataset.mode !== mode || barHost.childElementCount === 0) {
        barHost.dataset.kind = want;
        barHost.dataset.mode = mode;
        barHost.innerHTML = want === 'menubar' ? menubarHtml(mode, cfg) : statusbarHtml(mode, cfg);
    } else {
        syncOsChromeTime();
    }
    // 聚焦应用变化时才更新应用菜单项
    const focusKey = cfg.getFocusApp() || '';
    if (barHost.dataset.focus !== focusKey && want === 'menubar') {
        barHost.dataset.focus = focusKey;
        const menus = focusKey ? (APP_MENUS[focusKey] || DEFAULT_MENU) : ['文件', '编辑', '显示', '前往', '窗口', '帮助'];
        barHost.querySelectorAll('[data-os-menu="item"]').forEach((el, i) => {
            if (menus[i] && el.textContent !== menus[i]) el.textContent = menus[i];
        });
    }
    return { barHost };
}

export function disposeOsChrome() {
    if (unsubState) { unsubState(); unsubState = null; }
    boundOverlay = null;
    chromeCfg = null;
}
