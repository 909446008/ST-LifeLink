/**
 * ST-LifeLink · macOS 多窗口管理器 + 外框拖拽缩放控制器 + 滚动位快照防弹顶
 */

import { escapeHtml } from './utils.js';
import { getSettings, saveSettings } from './settings.js';
import { registerSessionResetHook } from './storage.js';

let zSeed = 20;
const WIN_MIN_W = 340;
const WIN_MIN_H = 300;
/**
 * 窗口尺寸档位：regular 双栏完整 / compact 侧栏收缩为图标导航 / mini 单栏两级页（同手机）
 */
export function getWindowSizeTier(w) {
    const n = Number(w) || 0;
    if (n < 440) return 'mini';
    if (n < 580) return 'compact';
    return 'regular';
}
const windows = []; // { id, appId, title, x, y, w, h, z, minimized, maximized }
registerSessionResetHook(() => { windows.length = 0; });

export function snapshotScrollPositions(rootEl) {
    const map = new Map();
    if (!rootEl) return map;
    rootEl.querySelectorAll('.ll-pane, .ll-chat-feed, .ll-wc-list, .ll-mom-feed, .ll-dy-cmts, .ll-dy-danmaku').forEach((el, idx) => {
        const key = el.id || `${el.className}#${idx}`;
        if (el.scrollTop > 0) map.set(key, el.scrollTop);
    });
    return map;
}

export function restoreScrollPositions(rootEl, map) {
    if (!rootEl || !map || map.size === 0) return;
    rootEl.querySelectorAll('.ll-pane, .ll-chat-feed, .ll-wc-list, .ll-mom-feed, .ll-dy-cmts, .ll-dy-danmaku').forEach((el, idx) => {
        const key = el.id || `${el.className}#${idx}`;
        if (map.has(key)) el.scrollTop = map.get(key);
    });
}

export function getOpenDesktopWindows() {
    return windows;
}

export function getFocusedDesktopAppId() {
    const visible = windows.filter((w) => !w.minimized);
    if (visible.length === 0) return '';
    visible.sort((a, b) => b.z - a.z);
    return visible[0].appId;
}

export function openOrFocusDesktopWindow(appMeta, stageRect) {
    let win = windows.find((w) => w.appId === appMeta.id);
    if (win) {
        win.minimized = false;
        win.z = ++zSeed;
        return win;
    }
    const sw = Math.max(680, stageRect?.width || 960);
    const sh = Math.max(460, stageRect?.height || 600);
    const isWide = ['wechat', 'qq', 'settings'].includes(appMeta.id);
    const w = Math.min(sw - 32, isWide ? 660 : 480);
    const h = Math.min(sh - 32, isWide ? 520 : 490);
    const offset = (windows.length % 5) * 28;
    win = {
        id: `win_${appMeta.id}`,
        appId: appMeta.id,
        title: appMeta.label,
        x: Math.max(14, Math.min(sw - w - 14, 34 + offset)),
        y: Math.max(14, Math.min(sh - h - 14, 20 + offset)),
        w,
        h,
        z: ++zSeed,
        minimized: false,
        maximized: false,
    };
    windows.push(win);
    return win;
}

export function closeDesktopWindow(appId) {
    const idx = windows.findIndex((w) => w.appId === appId);
    if (idx >= 0) windows.splice(idx, 1);
}

export function tileDesktopWindows(stageRect) {
    // 按层级从前往后排列，平铺后左上角始终是焦点窗口
    const vis = windows.filter((w) => !w.minimized).sort((a, b) => b.z - a.z);
    if (vis.length === 0) return;
    const sw = Math.max(640, stageRect?.width || 960);
    const sh = Math.max(420, stageRect?.height || 600);
    const cols = vis.length === 1 ? 1 : (vis.length <= 4 ? 2 : 3);
    const rows = Math.ceil(vis.length / cols);
    const gap = 10;
    const cw = Math.floor((sw - gap * (cols + 1)) / cols);
    const ch = Math.floor((sh - gap * (rows + 1)) / rows);
    vis.forEach((w, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        w.maximized = false;
        w.x = gap + col * (cw + gap);
        w.y = gap + row * (ch + gap);
        w.w = cw;
        w.h = ch;
    });
}

export function renderDesktopWindows(stageEl, { renderAppContent, onStateChange, onFocusChange }) {
    const scrollSnap = snapshotScrollPositions(stageEl);
    const focusedId = getFocusedDesktopAppId();
    stageEl.innerHTML = '';

    windows.forEach((win) => {
        if (win.minimized) return;
        const el = document.createElement('section');
        el.className = `ll-mac-win ${win.maximized ? 'is-max' : ''}${win.appId === focusedId ? ' is-focused' : ''}`;
        el.dataset.winApp = win.appId;
        el.dataset.size = getWindowSizeTier(win.maximized ? (stageEl.clientWidth || 960) - 16 : win.w);
        el.style.zIndex = String(win.z);
        if (!win.maximized) {
            el.style.left = `${win.x}px`;
            el.style.top = `${win.y}px`;
            el.style.width = `${win.w}px`;
            el.style.height = `${win.h}px`;
        }
        el.innerHTML = `
            <div class="ll-mac-titlebar">
                <div class="ll-mac-lights">
                    <button type="button" class="ll-tl ll-tl-red" title="关闭"></button>
                    <button type="button" class="ll-tl ll-tl-yel" title="最小化"></button>
                    <button type="button" class="ll-tl ll-tl-grn" title="最大化 / 还原"></button>
                </div>
                <span class="ll-mac-wtitle">${escapeHtml(win.title)}</span>
                <span style="width:48px;"></span>
            </div>
            <div class="ll-mac-wbody"></div>
            <div class="ll-mac-rz" title="拖动调整窗口大小"></div>
        `;

        el.addEventListener('pointerdown', () => {
            if (win.z < zSeed) {
                win.z = ++zSeed;
                el.style.zIndex = String(win.z);
            }
            // 只刷新顶栏焦点标签，不重建整个舞台，避免打断输入框焦点
            onFocusChange?.();
        });

        el.querySelector('.ll-tl-red').onclick = (e) => { e.stopPropagation(); closeDesktopWindow(win.appId); onStateChange(); };
        el.querySelector('.ll-tl-yel').onclick = (e) => { e.stopPropagation(); win.minimized = true; onStateChange(); };
        el.querySelector('.ll-tl-grn').onclick = (e) => { e.stopPropagation(); win.maximized = !win.maximized; onStateChange(); };

        // 拖动标题栏挪动窗口（双击最大化/还原）
        const bar = el.querySelector('.ll-mac-titlebar');
        bar.addEventListener('dblclick', (e) => {
            if (e.target.closest('button')) return;
            win.maximized = !win.maximized;
            onStateChange();
        });
        bar.addEventListener('pointerdown', (e) => {
            if (win.maximized || e.target.closest('button')) return;
            const sx = e.clientX, sy = e.clientY, ox = win.x, oy = win.y;
            const move = (ev) => {
                const maxX = Math.max(0, stageEl.clientWidth - Math.min(win.w, 160));
                win.x = Math.max(0, Math.min(maxX, ox + (ev.clientX - sx)));
                win.y = Math.max(0, Math.min(Math.max(0, stageEl.clientHeight - 48), oy + (ev.clientY - sy)));
                el.style.left = `${win.x}px`;
                el.style.top = `${win.y}px`;
            };
            const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
            window.addEventListener('pointercancel', up);
        });

        // 右下角调整单个 App 窗口大小
        const rz = el.querySelector('.ll-mac-rz');
        rz.addEventListener('pointerdown', (e) => {
            if (win.maximized) return;
            e.stopPropagation();
            const sx = e.clientX, sy = e.clientY, ow = win.w, oh = win.h;
            const startTier = getWindowSizeTier(ow);
            const move = (ev) => {
                const maxX = Math.max(0, stageEl.clientWidth - WIN_MIN_W - 8);
                if (win.x > maxX) { win.x = maxX; el.style.left = `${win.x}px`; }
                const maxW = Math.max(WIN_MIN_W, stageEl.clientWidth - win.x - 8);
                const maxH = Math.max(WIN_MIN_H, stageEl.clientHeight - win.y - 8);
                win.w = Math.max(WIN_MIN_W, Math.min(maxW, ow + (ev.clientX - sx)));
                win.h = Math.max(WIN_MIN_H, Math.min(maxH, oh + (ev.clientY - sy)));
                el.style.width = `${win.w}px`;
                el.style.height = `${win.h}px`;
                el.dataset.size = getWindowSizeTier(win.w);
            };
            const up = () => {
                window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
                // 跨入/跨出单栏档时需要重建应用结构（列表与详情两级页），其余档位纯 CSS 实时切换
                const endTier = getWindowSizeTier(win.w);
                if ((startTier === 'mini') !== (endTier === 'mini')) onStateChange();
            };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
            window.addEventListener('pointercancel', up);
        });

        renderAppContent(win.appId, el.querySelector('.ll-mac-wbody'));
        stageEl.appendChild(el);
    });

    restoreScrollPositions(stageEl, scrollSnap);
}

/**
 * 绑定外层设备外壳（整个 LifeLink 面板）的拖拽移动与右下角自由调整大小（桌面端有效）
 */
export function bindOuterShellDragResize(shellEl, handleEl, resizeEl, isMobileFn) {
    const applySaved = () => {
        if (isMobileFn()) {
            shellEl.style.left = ''; shellEl.style.top = ''; shellEl.style.width = ''; shellEl.style.height = '';
            shellEl.classList.remove('is-positioned');
            return;
        }
        const b = getSettings().shellBounds;
        if (!b) { shellEl.classList.remove('is-positioned'); shellEl.style.left = ''; shellEl.style.top = ''; shellEl.style.width = ''; shellEl.style.height = ''; return; }
        shellEl.classList.add('is-positioned');
        shellEl.style.left = `${Math.max(8, Math.min(Math.max(8, window.innerWidth - 260), b.left))}px`;
        shellEl.style.top = `${Math.max(8, Math.min(Math.max(8, window.innerHeight - 160), b.top))}px`;
        shellEl.style.width = `${Math.min(window.innerWidth - 16, Math.max(360, Math.min(window.innerWidth - 16, b.width)))}px`;
        shellEl.style.height = `${Math.min(window.innerHeight - 16, Math.max(460, Math.min(window.innerHeight - 16, b.height)))}px`;
    };
    applySaved();

    handleEl.addEventListener('pointerdown', (e) => {
        if (isMobileFn() || e.target.closest('button, input, select')) return;
        const r = shellEl.getBoundingClientRect();
        const sx = e.clientX, sy = e.clientY;
        let ox = r.left, oy = r.top, ow = r.width, oh = r.height;
        shellEl.classList.add('is-positioned');
        shellEl.style.left = `${ox}px`; shellEl.style.top = `${oy}px`; shellEl.style.width = `${ow}px`; shellEl.style.height = `${oh}px`;
        const move = (ev) => {
            const nl = Math.max(4, Math.min(window.innerWidth - 180, ox + (ev.clientX - sx)));
            const nt = Math.max(4, Math.min(window.innerHeight - 80, oy + (ev.clientY - sy)));
            shellEl.style.left = `${nl}px`; shellEl.style.top = `${nt}px`;
        };
        const up = () => {
            window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
            const nr = shellEl.getBoundingClientRect();
            getSettings().shellBounds = { left: Math.round(nr.left), top: Math.round(nr.top), width: Math.round(nr.width), height: Math.round(nr.height) };
            saveSettings();
        };
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    });

    resizeEl.addEventListener('pointerdown', (e) => {
        if (isMobileFn()) return;
        e.stopPropagation();
        const r = shellEl.getBoundingClientRect();
        const sx = e.clientX, sy = e.clientY;
        shellEl.classList.add('is-positioned');
        shellEl.style.left = `${r.left}px`; shellEl.style.top = `${r.top}px`; shellEl.style.width = `${r.width}px`; shellEl.style.height = `${r.height}px`;
        const move = (ev) => {
            const maxW = Math.max(320, window.innerWidth - r.left - 8);
            const maxH = Math.max(400, window.innerHeight - r.top - 8);
            const nw = Math.min(maxW, Math.max(Math.min(360, maxW), r.width + (ev.clientX - sx)));
            const nh = Math.min(maxH, Math.max(Math.min(460, maxH), r.height + (ev.clientY - sy)));
            shellEl.style.width = `${nw}px`; shellEl.style.height = `${nh}px`;
        };
        const up = () => {
            window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
            const nr = shellEl.getBoundingClientRect();
            getSettings().shellBounds = { left: Math.round(nr.left), top: Math.round(nr.top), width: Math.round(nr.width), height: Math.round(nr.height) };
            saveSettings();
        };
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    });

    return { applySaved };
}
