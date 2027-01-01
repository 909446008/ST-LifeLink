/**
 * ST-LifeLink · macOS 多窗口管理器 + 外框拖拽缩放控制器 + 滚动位快照防弹顶
 */

import { escapeHtml } from './utils.js';
import { getSettings, saveSettings } from './settings.js';
import { registerSessionResetHook } from './storage.js';
import { listLayoutMode } from './ui-size-class.js';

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

/* —— 窗口几何记忆：关闭 / 拖动 / 缩放后按 appId 存入 settings，重开还原 —— */
function loadSavedGeom(appId) {
    try {
        const g = getSettings().windowGeoms?.[appId];
        return g && Number.isFinite(g.w) && g.w >= WIN_MIN_W && Number.isFinite(g.h) && g.h >= WIN_MIN_H ? g : null;
    } catch { return null; }
}

function saveWinGeom(appId) {
    const win = windows.find((w) => w.appId === appId);
    if (!win || win.maximized) return;
    try {
        const s = getSettings();
        s.windowGeoms = { ...(s.windowGeoms || {}), [appId]: { x: Math.round(win.x), y: Math.round(win.y), w: Math.round(win.w), h: Math.round(win.h) } };
        saveSettings();
    } catch { /* ignore */ }
}

/* 拖拽 / 缩放期间禁用页面文字选中，防止拖动时误划选文本 */
function setInteracting(on) {
    try { document.body.classList.toggle('ll-wm-interacting', Boolean(on)); } catch { /* ignore */ }
}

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
    // 首次打开壳时舞台尚未挂载（stageRect 缺失），按桌面壳常规宽 1160 估算，保证宽窗默认 1120（≥1080 多列）
    const sw = Math.max(680, stageRect?.width || 1160);
    const sh = Math.max(460, stageRect?.height || 600);
    const isWide = ['wechat', 'qq', 'settings', 'contacts', 'tieba', 'douyin', 'calendar', 'notes', 'taobao', 'xianyu', 'map', 'ride', 'food'].includes(appMeta.id);
    const saved = loadSavedGeom(appMeta.id);
    const offset = (windows.length % 5) * 28;
    // P4c：电脑端宽窗默认给到 1120（≥1080 多列），窄窗仍按容器宽自动降为双栏 / 单列
    const w = Math.max(WIN_MIN_W, Math.min(sw - 24, saved?.w ?? Math.min(sw - 32, isWide ? 1120 : 500)));
    const h = Math.max(WIN_MIN_H, Math.min(sh - 24, saved?.h ?? Math.min(sh - 32, isWide ? 560 : 500)));
    win = {
        id: `win_${appMeta.id}`,
        appId: appMeta.id,
        title: appMeta.label,
        x: Math.max(8, Math.min(sw - w - 8, saved?.x ?? 34 + offset)),
        y: Math.max(8, Math.min(sh - h - 8, saved?.y ?? 20 + offset)),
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
    if (idx >= 0) {
        saveWinGeom(appId); // 关闭前记住几何，重开还原
        windows.splice(idx, 1);
    }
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
            <div class="ll-mac-rz is-se" title="拖动调整窗口大小"></div>
            <div class="ll-mac-rz is-sw" title="拖动调整窗口大小"></div>
            <div class="ll-mac-rz is-ne" title="拖动调整窗口大小"></div>
            <div class="ll-mac-rz is-nw" title="拖动调整窗口大小"></div>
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
            setInteracting(true);
            const move = (ev) => {
                const maxX = Math.max(0, stageEl.clientWidth - Math.min(win.w, 160));
                win.x = Math.max(0, Math.min(maxX, ox + (ev.clientX - sx)));
                win.y = Math.max(0, Math.min(Math.max(0, stageEl.clientHeight - 48), oy + (ev.clientY - sy)));
                el.style.left = `${win.x}px`;
                el.style.top = `${win.y}px`;
            };
            const up = () => {
                window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
                setInteracting(false);
                saveWinGeom(win.appId);
            };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
            window.addEventListener('pointercancel', up);
        });

        // 四角自由调整 App 窗口大小（含尺寸档位跨档重建）
        el.querySelectorAll('.ll-mac-rz').forEach((rzEl) => {
            const dir = ['nw', 'ne', 'sw', 'se'].find((d) => rzEl.classList.contains(`is-${d}`)) || 'se';
            rzEl.addEventListener('pointerdown', (e) => {
                if (win.maximized) return;
                e.stopPropagation();
                const sx = e.clientX, sy = e.clientY;
                const o = { x: win.x, y: win.y, w: win.w, h: win.h };
                const oLayout = listLayoutMode(el.querySelector('.ll-mac-wbody')?.clientWidth || o.w);
                const oTier = getWindowSizeTier(o.w);
                setInteracting(true);
                const move = (ev) => {
                    const dx = ev.clientX - sx, dy = ev.clientY - sy;
                    let { x, y, w, h } = o;
                    if (dir.includes('e')) w = o.w + dx;
                    if (dir.includes('s')) h = o.h + dy;
                    if (dir.includes('w')) { w = o.w - dx; x = o.x + dx; }
                    if (dir.includes('n')) { h = o.h - dy; y = o.y + dy; }
                    w = Math.max(WIN_MIN_W, w);
                    h = Math.max(WIN_MIN_H, h);
                    if (dir.includes('w')) x = Math.min(x, o.x + o.w - WIN_MIN_W);
                    if (dir.includes('n')) y = Math.min(y, o.y + o.h - WIN_MIN_H);
                    const maxX = Math.max(0, stageEl.clientWidth - w - 8);
                    const maxY = Math.max(0, stageEl.clientHeight - h - 8);
                    x = Math.max(0, Math.min(maxX, x));
                    y = Math.max(0, Math.min(maxY, y));
                    win.x = x; win.y = y; win.w = w; win.h = h;
                    el.style.left = `${x}px`;
                    el.style.top = `${y}px`;
                    el.style.width = `${w}px`;
                    el.style.height = `${h}px`;
                    el.dataset.size = getWindowSizeTier(w);
                };
                const up = () => {
                    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
                    setInteracting(false);
                    saveWinGeom(win.appId);
                    // 跨入/跨出单栏档时需要重建应用结构（列表与详情两级页），其余档位纯 CSS 实时切换
                    const endTier = getWindowSizeTier(win.w);
                    const endLayout = listLayoutMode(el.querySelector('.ll-mac-wbody')?.clientWidth || win.w);
                    // 跨单栏档（mini）或跨列表双栏 / 多列断点（760 / 1080）时重建应用结构
                    if ((oTier === 'mini') !== (endTier === 'mini') || oLayout !== endLayout) onStateChange();
                };
                window.addEventListener('pointermove', move);
                window.addEventListener('pointerup', up);
                window.addEventListener('pointercancel', up);
            });
        });

        stageEl.appendChild(el);
        renderAppContent(win.appId, el.querySelector('.ll-mac-wbody'));
    });

    restoreScrollPositions(stageEl, scrollSnap);
}

/**
 * 绑定外层设备外壳（整个 LifeLink 面板）的拖拽移动与四角自由调整大小（桌面端有效）
 * @param resizeEls [{ el, dir }] dir ∈ nw/ne/sw/se
 */
export function bindOuterShellDragResize(shellEl, handleEl, resizeEls, isMobileFn) {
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
        shellEl.classList.add('is-positioned');
        shellEl.style.left = `${r.left}px`; shellEl.style.top = `${r.top}px`; shellEl.style.width = `${r.width}px`; shellEl.style.height = `${r.height}px`;
        setInteracting(true);
        const move = (ev) => {
            const nl = Math.max(4, Math.min(window.innerWidth - 180, r.left + (ev.clientX - sx)));
            const nt = Math.max(4, Math.min(window.innerHeight - 80, r.top + (ev.clientY - sy)));
            shellEl.style.left = `${nl}px`; shellEl.style.top = `${nt}px`;
        };
        const up = () => {
            window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
            setInteracting(false);
            const nr = shellEl.getBoundingClientRect();
            getSettings().shellBounds = { left: Math.round(nr.left), top: Math.round(nr.top), width: Math.round(nr.width), height: Math.round(nr.height) };
            saveSettings();
        };
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    });

    const list = Array.isArray(resizeEls) ? resizeEls : [{ el: resizeEls, dir: 'se' }];
    list.forEach(({ el: rzEl, dir = 'se' }) => {
        if (!rzEl) return;
        rzEl.addEventListener('pointerdown', (e) => {
            if (isMobileFn()) return;
            e.stopPropagation();
            const r = shellEl.getBoundingClientRect();
            const sx = e.clientX, sy = e.clientY;
            const o = { left: r.left, top: r.top, width: r.width, height: r.height };
            shellEl.classList.add('is-positioned');
            shellEl.style.left = `${o.left}px`; shellEl.style.top = `${o.top}px`; shellEl.style.width = `${o.width}px`; shellEl.style.height = `${o.height}px`;
            setInteracting(true);
            const move = (ev) => {
                const dx = ev.clientX - sx, dy = ev.clientY - sy;
                let { left, top, width, height } = o;
                if (dir.includes('e')) width = o.width + dx;
                if (dir.includes('s')) height = o.height + dy;
                if (dir.includes('w')) { width = o.width - dx; left = o.left + dx; }
                if (dir.includes('n')) { height = o.height - dy; top = o.top + dy; }
                width = Math.max(320, width);
                height = Math.max(400, height);
                if (dir.includes('w')) left = Math.min(left, o.left + o.width - 320);
                if (dir.includes('n')) top = Math.min(top, o.top + o.height - 400);
                left = Math.max(4, Math.min(window.innerWidth - width - 4, left));
                top = Math.max(4, Math.min(window.innerHeight - height - 4, top));
                shellEl.style.left = `${left}px`; shellEl.style.top = `${top}px`;
                shellEl.style.width = `${width}px`; shellEl.style.height = `${height}px`;
            };
            const up = () => {
                window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
                setInteracting(false);
                const nr = shellEl.getBoundingClientRect();
                getSettings().shellBounds = { left: Math.round(nr.left), top: Math.round(nr.top), width: Math.round(nr.width), height: Math.round(nr.height) };
                saveSettings();
            };
            window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
        });
    });

    return { applySaved };
}
