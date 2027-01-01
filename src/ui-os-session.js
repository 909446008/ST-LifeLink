/**
 * ST-LifeLink · 应用栈 / 分层 ESC / 桌面隐藏恢复 / 独立 NSPanel 窗口池
 * 与 ui-desktop-wm.js 的 bounds 持久化约定一致，不复制整套窗口管理器。
 */

import { escapeHtml } from './utils.js';
import { getSettings, saveSettings } from './settings.js';
import { higIcon } from './ui-hig-kit.js';
import { installOsStyles, attachOsDrag, closeOsPopover, osToast, osOn } from './ui-os-kit.js';

const appStack = [];
const panels = new Map();
let zSeed = 30;
let desktopHidden = false;
let unsubPop = null;

export function osPushApp(appId) {
    if (!appId) return;
    const i = appStack.indexOf(appId);
    if (i >= 0) appStack.splice(i, 1);
    appStack.push(appId);
}
export function osRemoveApp(appId) {
    const i = appStack.indexOf(appId);
    if (i >= 0) appStack.splice(i, 1);
}
export function osGetStack() { return [...appStack]; }
export function osSetDesktopHidden(v) { desktopHidden = Boolean(v); }
export function osIsDesktopHidden() { return desktopHidden; }

/** 分层 ESC：浮层 → 独立窗口 → 顶层 Sheet/Inspector → 应用栈 → 外壳 */
export function handleOsEscape({ closeHigMenu = null, onCloseTop = null, onCloseApp = null, onQuitShell = null } = {}) {
    closeOsPopover();
    try { closeHigMenu?.(); } catch { /* ignore */ }
    document.querySelector('.ll-hig-menu, .ll-anchor-menu, .ll-os-pop')?.remove();
    if (osHasOpenPanel()) { closeTopOsPanel(); return 'panel'; }
    if (typeof onCloseTop === 'function' && onCloseTop() === true) return 'top';
    if (appStack.length) {
        const top = appStack[appStack.length - 1];
        osRemoveApp(top);
        onCloseApp?.(top);
        return 'app';
    }
    onQuitShell?.();
    return 'shell';
}

export function osCloseAllApps({ onCloseAll = null } = {}) {
    appStack.length = 0;
    desktopHidden = false;
    closeAllOsPanels();
    onCloseAll?.();
    osToast('已关闭所有应用');
}

/** 桌面点击：macOS 失焦隐藏/恢复（DOM 保留），iOS/iPadOS 回主屏 */
export function handleOsDesktopClick({ mode, onHideDesktopApps = null, onRestoreDesktopApps = null, onGoHome = null } = {}) {
    if (mode === 'desktop') {
        if (!desktopHidden && appStack.length) {
            desktopHidden = true;
            onHideDesktopApps?.();
            return 'hidden';
        }
        desktopHidden = false;
        onRestoreDesktopApps?.();
        return 'restored';
    }
    onGoHome?.();
    return 'home';
}

function panelStore() {
    const s = getSettings();
    if (!s.osPanels || typeof s.osPanels !== 'object') s.osPanels = {};
    return s.osPanels;
}

/** 打开独立 NSPanel：无全屏遮罩，可拖动缩放、最小化、记忆 bounds */
export function openOsPanel({ id, title = '', appId = '', html = '', width = 420, height = 300, x = 80, y = 60, onMount = null, stageEl = null }) {
    installOsStyles();
    if (!id) return null;
    const existing = panels.get(id);
    if (existing) {
        if (!existing.el.isConnected) {
            existing.cleanDrag?.(); existing.cleanResize?.();
            panels.delete(id);
        } else {
            existing.el.style.zIndex = String(++zSeed);
            existing.el.classList.remove('is-min');
            return existing.el;
        }
    }
    const host = stageEl || document.getElementById('ll-stage');
    if (!host) return null;
    const saved = panelStore()[id] || {};
    const bounds = {
        x: Number(saved.x ?? x), y: Number(saved.y ?? y),
        w: Number(saved.w ?? width), h: Number(saved.h ?? height),
    };
    const el = document.createElement('section');
    el.className = 'll-os-panel is-focused';
    el.dataset.panelId = id;
    el.dataset.appId = appId;
    el.style.width = `${bounds.w}px`;
    el.style.height = `${bounds.h}px`;
    el.style.left = '0px';
    el.style.top = '0px';
    el.style.zIndex = String(++zSeed);
    el.style.transform = `translate3d(${bounds.x}px, ${bounds.y}px, 0)`;
    el.innerHTML = `<div class="ll-os-panel-head">
        <span class="ll-os-panel-lights"><i class="is-close" data-p="close" title="关闭"></i><i class="is-min" data-p="min" title="最小化"></i><i class="is-full" data-p="full" title="全屏"></i></span>
        <span class="ll-os-panel-title">${escapeHtml(title)}</span>
        <span style="width:48px;"></span>
    </div><div class="ll-os-panel-body"></div><div class="ll-os-panel-grip" data-p="resize"></div>`;
    host.appendChild(el);
    const body = el.querySelector('.ll-os-panel-body');
    if (typeof html === 'string') body.innerHTML = html;
    else if (html instanceof Node) body.appendChild(html);
    const rec = { el, id, title, appId, bounds, cleanDrag: null, cleanResize: null };
    panels.set(id, rec);

    const saveBounds = () => {
        const st = panelStore();
        st[id] = { ...rec.bounds };
        saveSettings();
    };
    const stageRect = () => host.getBoundingClientRect();
    rec.cleanDrag = attachOsDrag(el, el.querySelector('.ll-os-panel-head'), {
        getBounds: () => ({
            x: rec.bounds.x, y: rec.bounds.y,
            minX: 0, minY: 26,
            maxX: Math.max(0, stageRect().width - 80),
            maxY: Math.max(26, stageRect().height - 32),
        }),
        setBounds: ({ x, y }) => { rec.bounds.x = x; rec.bounds.y = y; },
        onEnd: saveBounds,
    });
    rec.cleanResize = attachOsDrag(el, el.querySelector('[data-p="resize"]'), {
        getBounds: () => ({ x: rec.bounds.w, y: rec.bounds.h, minX: 280, minY: 180, maxX: stageRect().width - rec.bounds.x, maxY: stageRect().height - rec.bounds.y }),
        setBounds: ({ x, y }) => {
            rec.bounds.w = x; rec.bounds.h = y;
            el.style.width = `${x}px`; el.style.height = `${y}px`;
        },
        onEnd: saveBounds,
    });
    el.addEventListener('pointerdown', () => { el.style.zIndex = String(++zSeed); }, true);
    el.querySelectorAll('[data-p]').forEach((b) => {
        b.onclick = (e) => {
            e.stopPropagation();
            const act = b.dataset.p;
            if (act === 'close') closeOsPanel(id);
            else if (act === 'min') el.classList.toggle('is-min');
            else if (act === 'full') {
                const r = stageRect();
                el.style.width = `${Math.max(280, r.width - 16)}px`;
                el.style.height = `${Math.max(180, r.height - 16)}px`;
                el.style.transform = 'translate3d(8px, 8px, 0)';
                rec.bounds = { x: 8, y: 8, w: el.offsetWidth, h: el.offsetHeight };
                saveBounds();
            }
        };
    });
    try { onMount?.(body, el); } catch { /* ignore */ }
    return el;
}

export function closeOsPanel(id) {
    const rec = panels.get(id);
    if (!rec) return;
    rec.cleanDrag?.(); rec.cleanResize?.();
    rec.el.remove();
    panels.delete(id);
}
export function closeTopOsPanel() {
    const top = [...panels.values()].sort((a, b) => Number(b.el.style.zIndex) - Number(a.el.style.zIndex))[0];
    if (top) closeOsPanel(top.id);
    return Boolean(top);
}
export function closeAllOsPanels() {
    for (const rec of [...panels.values()]) {
        rec.cleanDrag?.(); rec.cleanResize?.(); rec.el.remove();
    }
    panels.clear();
}
export function osHasOpenPanel() { return panels.size > 0; }
export function getOsPanels() { return [...panels.values()]; }

/** 统一监听 Popover 关闭，确保 ESC 状态与浮层一致 */
export function installOsSessionHooks() {
    if (unsubPop) return;
    unsubPop = osOn('popover:close', () => { /* 保留扩展点，避免各处重复挂全局 key 监听 */ });
}
export function disposeOsSession() {
    if (unsubPop) { unsubPop(); unsubPop = null; }
    closeAllOsPanels();
    appStack.length = 0;
    desktopHidden = false;
}
