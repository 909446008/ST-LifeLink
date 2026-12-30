/**
 * ST-LifeLink · 三端苹果风操作系统外壳（iOS 主屏 / iPadOS 横屏桌面 / macOS 多窗口）+ 极简 L 悬浮球
 */

import { escapeHtml, formatWorldClock, formatMoney, isMobileViewport, detectRealDeviceType } from './utils.js';
import { getSettings, saveSettings } from './settings.js';
import { getChatState, syncContactsFromBubbleBridge, registerSessionResetHook } from './storage.js';
import { applyLifeLinkTheme, getEffectiveThemeMode } from './theme.js';
import { svgIcon } from './ui-icons.js';
import { buildQuestWidgetHtml, bindQuestWidgetEvents } from './ui-quest-widget.js';
import { setDanmakuJumpHandler, emitDanmakuNotice } from './ui-danmaku.js';
import { renderDesktopWidgetsLayer, syncDesktopWidgetsContent } from './ui-desktop-widgets.js';
import { stopTtsPlayback, getBubbleBridge, fetchIndependentVoiceBlob } from './bridge-client.js';
import { closeActiveCustomSelect } from './ui-select.js';
import { renderWeChatApp } from './ui-wechat.js';
import { renderQqApp } from './ui-qq.js';
import { renderTiebaApp } from './ui-tieba.js';
import { renderDouyinApp } from './ui-douyin.js';
import { renderContactsApp } from './ui-contacts.js';
import { renderCalendarApp, renderNotesApp, renderBagWalletApp } from './ui-life.js';
import { renderTaobaoApp, renderXianyuApp } from './ui-commerce.js';
import { renderSettingsApp } from './ui-settings.js';
import { refreshLiveWorldTime } from './world-clock.js';
import { registerAppOpener, registerVoiceSynthesizer } from './app-registry.js';
import {
    snapshotScrollPositions,
    restoreScrollPositions,
    getOpenDesktopWindows,
    getFocusedDesktopAppId,
    openOrFocusDesktopWindow,
    tileDesktopWindows,
    renderDesktopWindows,
    bindOuterShellDragResize,
} from './ui-desktop-wm.js';
import {
    resetTabletMultitask,
    renderTabletHome,
    renderTabletAppStage,
} from './ui-tablet-stage.js';

const APPS = [
    { id: 'wechat', label: '微信', bg: 'linear-gradient(145deg,#22c55e,#16a34a)', svg: '<path d="M9 11a5.5 4.6 0 1 1 2.2 3.7L8.5 16l.5-2.1A4.4 4.4 0 0 1 9 11Z"/><path d="M15.5 13a4.2 3.6 0 1 1 1.7 2.9l1.3.9-.3-1.5A3.5 3.5 0 0 0 15.5 13Z"/>', dock: true },
    { id: 'qq', label: 'QQ', bg: 'linear-gradient(145deg,#38bdf8,#2563eb)', svg: '<circle cx="12" cy="9" r="4"/><path d="M6.5 18.5c1-3.5 3-5 5.5-5s4.5 1.5 5.5 5"/>', dock: true },
    { id: 'tieba', label: '贴吧', bg: 'linear-gradient(145deg,#60a5fa,#4f46e5)', svg: '<rect x="5" y="4.5" width="14" height="15" rx="3"/><path d="M8.5 9h7M8.5 12.5h7M8.5 16h4.5"/>', dock: false },
    { id: 'douyin', label: '抖音', bg: 'linear-gradient(145deg,#18181b,#27272a)', svg: '<path d="M14 5v9.5a3 3 0 1 1-2-2.8V7.5c1.6 1.5 3.5 2 5 2"/>', dock: true },
    { id: 'contacts', label: '通讯录', bg: 'linear-gradient(145deg,#818cf8,#6366f1)', svg: '<circle cx="12" cy="8.5" r="3.2"/><path d="M6.5 18.5c.8-3 2.8-4.5 5.5-4.5s4.7 1.5 5.5 4.5"/>', dock: false },
    { id: 'calendar', label: '日历', bg: 'linear-gradient(145deg,#f87171,#dc2626)', svg: '<rect x="4.5" y="6" width="15" height="13.5" rx="2.5"/><path d="M8 4v3M16 4v3M4.5 10.5h15"/>', dock: false },
    { id: 'notes', label: '备忘录', bg: 'linear-gradient(145deg,#fbbf24,#d97706)', svg: '<path d="M6 5h12v14H6z"/><path d="M9 9h6M9 13h6M9 16.5h4"/>', dock: false },
    { id: 'taobao', label: '淘宝', bg: 'linear-gradient(145deg,#fb923c,#ea580c)', svg: '<path d="M6 8h12l-1 11H7L6 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>', dock: false },
    { id: 'xianyu', label: '闲鱼', bg: 'linear-gradient(145deg,#facc15,#eab308)', svg: '<path d="M4 12c3.5-4 8.5-4 12 0-3.5 4-8.5 4-12 0Z"/><path d="M16 12l4-3v6l-4-3Z"/><circle cx="8.5" cy="11.5" r="0.8"/>', dock: false },
    { id: 'wallet', label: '钱包背包', bg: 'linear-gradient(145deg,#10b981,#0f766e)', svg: '<rect x="4" y="7" width="16" height="11" rx="2.5"/><path d="M15 12.5h5"/>', dock: false },
    { id: 'settings', label: '设置', bg: 'linear-gradient(145deg,#64748b,#334155)', svg: '<circle cx="12" cy="12" r="3"/><path d="M12 4v2.2M12 17.8V20M4 12h2.2M17.8 12H20M6.3 6.3l1.6 1.6M16.1 16.1l1.6 1.6M17.7 6.3l-1.6 1.6M7.9 16.1l-1.6 1.6"/>', dock: true },
];

let overlayEl = null;
let fabEl = null;
let shellDragApi = null;
let activeApp = ''; // '' 表示在 iOS / iPadOS 主屏幕桌面
let wechatSubView = 'chats';
let activePeerNorm = '';
let desktopQuestOpen = false;
let bannerTimer = null;
let liveClockTimer = null;

registerSessionResetHook(() => {
    activeApp = '';
    wechatSubView = 'chats';
    activePeerNorm = '';
    desktopQuestOpen = false;
    resetTabletMultitask();
});

function getEffectiveShellMode() {
    if (isMobileViewport()) return 'phone';
    const s = getSettings();
    const detected = detectRealDeviceType();
    if (s.lockDeviceMode) return detected;
    const pref = s.shellMode || 'auto';
    if (pref === 'phone' || pref === 'tablet' || pref === 'desktop') return pref;
    if (detected !== 'desktop') return detected;
    return window.innerWidth >= 1080 ? 'desktop' : 'tablet';
}

export function getUnreadCount() {
    const st = getChatState();
    let total = st.contacts.filter((c) => c.status === 'pending').length;
    for (const msgs of Object.values(st.chats || {})) {
        for (const m of (msgs || [])) if (m.unread) total++;
    }
    return total;
}

export function updateFabBadge() {
    if (!fabEl) return;
    const n = getUnreadCount();
    const b = fabEl.querySelector('.ll-fab-badge');
    if (b) { b.textContent = n > 99 ? '99+' : String(n); b.style.display = n > 0 ? 'inline-flex' : 'none'; }
    fabEl.style.display = getSettings().fabVisible !== false ? 'flex' : 'none';
    applyLifeLinkTheme(overlayEl, fabEl);
}

export function showToastNotice(msg, level = 'info') {
    if (typeof window !== 'undefined' && window.toastr) {
        if (level === 'error') window.toastr.error(msg, 'LifeLink');
        else window.toastr.info(msg, 'LifeLink');
        return;
    }
    showPhoneBanner({ title: 'LifeLink', body: msg, app: activeApp || 'wechat' });
}

export function showPhoneBanner({ title, body, app = 'wechat', peerNorm = '', subView = '' }) {
    if (typeof document === 'undefined') return;
    if (emitDanmakuNotice({ app, title, body, peerNorm, subView })) {
        updateFabBadge();
        return;
    }
    if (!getSettings().enableNotifications) return;
    let bar = document.getElementById('ll-banner');
    if (!bar) { bar = document.createElement('div'); bar.id = 'll-banner'; document.body.appendChild(bar); }
    bar.className = 'll-banner';
    applyLifeLinkTheme(overlayEl, fabEl);
    bar.innerHTML = `<div class="ll-banner-t">${escapeHtml(title)}</div><div class="ll-banner-b">${escapeHtml(body)}</div>`;
    bar.onclick = () => {
        bar.classList.remove('is-show');
        openLifeLinkShell({ app: app || 'wechat', peerNorm, subView });
    };
    requestAnimationFrame(() => bar.classList.add('is-show'));
    if (bannerTimer) clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => bar.classList.remove('is-show'), 3600);
    updateFabBadge();
}

export function closeLifeLinkShell() {
    closeActiveCustomSelect();
    stopTtsPlayback();
    if (liveClockTimer) { clearInterval(liveClockTimer); liveClockTimer = null; }
    if (overlayEl) { overlayEl.remove(); overlayEl = null; shellDragApi = null; }
    updateFabBadge();
}

function appIconHtml(a, unread = 0, running = false) {
    const showBadge = (a.id === 'wechat' && unread > 0);
    return `
        <button type="button" class="ll-app-tile" data-open-app="${a.id}" title="${a.label}">
            <span class="ll-app-ico" style="background:${a.bg};">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${a.svg}</svg>
                ${showBadge ? `<i class="ll-ico-badge">${unread > 99 ? '99+' : unread}</i>` : ''}
            </span>
            <span class="ll-app-lb">${a.label}</span>
            ${running ? '<i class="ll-run-dot"></i>' : ''}
        </button>
    `;
}

function syncShellChromeOnly() {
    if (!overlayEl) return;
    const st = getChatState();
    const mode = getEffectiveShellMode();
    const clockEl = overlayEl.querySelector('#ll-clock');
    if (clockEl) {
        clockEl.textContent = mode === 'phone' ? (st.worldTime.time || '09:30') : formatWorldClock(st.worldTime);
    }
    const qBtn = overlayEl.querySelector('#ll-mac-qbtn');
    if (qBtn && mode === 'desktop') {
        qBtn.textContent = '组件';
        qBtn.classList.toggle('active', getSettings().desktopWidgets?.visible !== false);
        syncDesktopWidgetsContent(overlayEl.querySelector('#ll-mac-widgets'));
    }
    updateFabBadge();
}

function renderAppInto(appId, container) {
    const rerenderLocal = () => {
        if (!container?.isConnected) { renderShellContent(); return; }
        const snap = snapshotScrollPositions(container);
        renderAppInto(appId, container);
        restoreScrollPositions(container, snap);
        syncShellChromeOnly();
    };
    const deps = {
        activePeerNorm,
        setActivePeer: (n) => { activePeerNorm = n; },
        subView: wechatSubView,
        setSubView: (v) => { wechatSubView = v; },
        rerender: appId === 'settings' ? () => renderShellContent() : rerenderLocal,
        notify: showToastNotice,
        openApp: (id) => {
            const meta = APPS.find((a) => a.id === id);
            if (!meta) return;
            if (getEffectiveShellMode() === 'desktop') openOrFocusDesktopWindow(meta, overlayEl?.querySelector('#ll-stage')?.getBoundingClientRect());
            else activeApp = id;
            renderShellContent();
        },
        openWeChatWith: (norm) => {
            activePeerNorm = norm;
            wechatSubView = 'chats';
            if (getEffectiveShellMode() === 'desktop') {
                const stage = overlayEl?.querySelector('#ll-stage');
                openOrFocusDesktopWindow(APPS[0], stage?.getBoundingClientRect());
            } else {
                activeApp = 'wechat';
            }
            renderShellContent();
        },
    };
    if (appId === 'wechat') renderWeChatApp(container, deps);
    else if (appId === 'qq') renderQqApp(container, deps);
    else if (appId === 'tieba') renderTiebaApp(container, deps);
    else if (appId === 'douyin') renderDouyinApp(container, deps);
    else if (appId === 'contacts') renderContactsApp(container, deps);
    else if (appId === 'calendar') renderCalendarApp(container, deps);
    else if (appId === 'notes') renderNotesApp(container, deps);
    else if (appId === 'taobao') renderTaobaoApp(container, deps);
    else if (appId === 'xianyu') renderXianyuApp(container, deps);
    else if (appId === 'wallet') renderBagWalletApp(container, deps);
    else renderSettingsApp(container, deps);
}

export function renderShellContent() {
    if (!overlayEl) return;
    const st = getChatState();
    const s = getSettings();
    const mobile = isMobileViewport();
    const mode = getEffectiveShellMode();
    const effTheme = getEffectiveThemeMode();
    const unread = getUnreadCount();

    overlayEl.className = `ll-overlay ll-mode-${mode}`;
    applyLifeLinkTheme(overlayEl, fabEl);

    const clockEl = overlayEl.querySelector('#ll-clock');
    if (clockEl) {
        clockEl.textContent = mode === 'phone'
            ? (st.worldTime.time || '09:30')
            : formatWorldClock(st.worldTime);
    }
    const brandEl = overlayEl.querySelector('.ll-apple-mark');
    if (brandEl) brandEl.style.display = mode === 'desktop' ? 'inline-flex' : 'none';
    const focusEl = overlayEl.querySelector('#ll-focus-app');
    if (focusEl) {
        const curId = mode === 'desktop' ? getFocusedDesktopAppId() : activeApp;
        const meta = APPS.find((a) => a.id === curId);
        focusEl.textContent = meta ? meta.label : (mode === 'desktop' ? '桌面' : '主屏幕');
        focusEl.style.display = mode === 'desktop' ? 'inline' : 'none';
    }

    const modeBar = overlayEl.querySelector('#ll-mode-switch');
    if (modeBar) {
        modeBar.style.display = (mobile || s.lockDeviceMode) ? 'none' : 'inline-flex';
        modeBar.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.m === mode));
    }
    const autoBtn = overlayEl.querySelector('#ll-t-auto');
    if (autoBtn) autoBtn.classList.toggle('active', (s.themeMode || 'auto') === 'auto');
    const manBtn = overlayEl.querySelector('#ll-t-man');
    if (manBtn) manBtn.innerHTML = svgIcon(effTheme === 'light' ? 'sun' : 'moon', 13);
    const tileBtn = overlayEl.querySelector('#ll-tile-btn');
    if (tileBtn) tileBtn.style.display = mode === 'desktop' ? 'inline-flex' : 'none';
    const qBtn = overlayEl.querySelector('#ll-mac-qbtn');
    if (qBtn) {
        const vis = s.desktopWidgets?.visible !== false;
        qBtn.style.display = mode === 'desktop' ? 'inline-flex' : 'none';
        qBtn.classList.toggle('active', vis);
        qBtn.textContent = '组件';
    }
    const island = overlayEl.querySelector('#ll-island');
    if (island) island.style.display = mode === 'phone' ? 'inline-flex' : 'none';

    const stage = overlayEl.querySelector('#ll-stage');
    const dock = overlayEl.querySelector('#ll-dock');
    const homeBar = overlayEl.querySelector('#ll-home-bar');
    const scrollSnap = snapshotScrollPositions(stage);

    const openApp = (id) => {
        const meta = APPS.find((a) => a.id === id);
        if (!meta) return;
        if (mode === 'desktop') openOrFocusDesktopWindow(meta, stage.getBoundingClientRect());
        else activeApp = id;
        renderShellContent();
    };

    if (mode === 'desktop') {
        homeBar.style.display = 'none';
        dock.style.display = 'flex';
        const runningIds = new Set(getOpenDesktopWindows().map((w) => w.appId));
        dock.innerHTML = APPS.map((a) => appIconHtml(a, unread, runningIds.has(a.id))).join('');
        stage.innerHTML = '<div class="ll-mac-widgets-layer" id="ll-mac-widgets"></div><div class="ll-mac-wins-layer" id="ll-mac-wins"></div>';
        renderDesktopWidgetsLayer(stage.querySelector('#ll-mac-widgets'), stage, {
            openApp,
            rerender: () => renderShellContent(),
            notify: showToastNotice,
        });
        renderDesktopWindows(stage.querySelector('#ll-mac-wins'), { renderAppContent: renderAppInto, onStateChange: () => renderShellContent() });
        restoreScrollPositions(stage, scrollSnap);
    } else if (!activeApp) {
        homeBar.style.display = 'none';
        if (mode === 'tablet') {
            renderTabletHome(stage, dock, { st, apps: APPS, unread, appIconHtml, openApp, rerender: () => renderShellContent(), notify: showToastNotice });
        } else {
            dock.style.display = 'flex';
            const dockApps = APPS.filter((a) => a.dock);
            const gridApps = APPS.filter((a) => !a.dock);
            dock.innerHTML = dockApps.map((a) => appIconHtml(a, unread, false)).join('');
            stage.innerHTML = `
                <div class="ll-homescreen ll-hs-phone">
                    <div class="ll-hs-widgets">
                        <div class="ll-widget-card">
                            <div class="ll-wid-date">${escapeHtml(st.worldTime.date)} ${escapeHtml(st.worldTime.weekday || '')}</div>
                            <div class="ll-wid-clock">${escapeHtml(st.worldTime.time || '09:30')}</div>
                            <div class="ll-wid-row"><span>零钱 ${st.wallet.initialized ? escapeHtml(formatMoney(st.wallet.balance, st.wallet.currency)) : '未推演'}</span><span>待办 ${st.notes.filter((n) => !n.done).length}</span></div>
                        </div>
                        ${buildQuestWidgetHtml(st, 'phone')}
                    </div>
                    <div class="ll-hs-grid">${gridApps.map((a) => appIconHtml(a, unread, false)).join('')}</div>
                </div>
            `;
            bindQuestWidgetEvents(stage, { rerender: () => renderShellContent(), notify: showToastNotice });
        }
    } else if (mode === 'tablet') {
        homeBar.style.display = 'none';
        dock.style.display = 'none';
        renderTabletAppStage(stage, {
            activeApp,
            apps: APPS,
            unread,
            appIconHtml,
            renderAppInto,
            onSelectMain: (id) => { activeApp = id; renderShellContent(); },
            onGoHome: () => { activeApp = ''; renderShellContent(); },
            onRerender: () => renderShellContent(),
        });
        restoreScrollPositions(stage, scrollSnap);
    } else {
        const meta = APPS.find((a) => a.id === activeApp);
        homeBar.style.display = 'flex';
        dock.style.display = 'none';
        stage.innerHTML = `
            <div class="ll-single-app">
                <div class="ll-app-topbar">
                    <button type="button" class="ll-back-home" id="ll-back-home">‹ 桌面</button>
                    <b>${escapeHtml(meta?.label || '')}</b>
                    <span style="width:48px;"></span>
                </div>
                <div class="ll-single-body" id="ll-single-body"></div>
            </div>
        `;
        stage.querySelector('#ll-back-home').onclick = () => { activeApp = ''; renderShellContent(); };
        renderAppInto(activeApp, stage.querySelector('#ll-single-body'));
        restoreScrollPositions(stage, scrollSnap);
    }

    overlayEl.querySelectorAll('#ll-dock [data-open-app], .ll-homescreen [data-open-app]').forEach((btn) => {
        btn.onclick = () => openApp(btn.dataset.openApp);
    });
    updateFabBadge();
}

// 全局跨应用跳转与语音合成钩子（只注册一次，避免重复绑定）
let appHooksRegistered = false;
function registerGlobalAppHooks() {
    if (appHooksRegistered) return;
    appHooksRegistered = true;
    registerAppOpener((appId) => {
        const meta = APPS.find((a) => a.id === appId);
        if (!meta) return false;
        if (overlayEl) {
            if (getEffectiveShellMode() === 'desktop') openOrFocusDesktopWindow(meta, overlayEl.querySelector('#ll-stage')?.getBoundingClientRect());
            else activeApp = appId;
            renderShellContent();
        } else {
            openLifeLinkShell(appId);
        }
        return true;
    });
    registerVoiceSynthesizer(async (text, contact) => {
        const bridge = getBubbleBridge?.();
        if (bridge?.tts && typeof bridge.tts.speak === 'function') return '';
        return await fetchIndependentVoiceBlob(text, { gender: contact?.gender || 'unknown' });
    });
}

export function openLifeLinkShell(target = '') {
    syncContactsFromBubbleBridge();
    registerGlobalAppHooks();
    const isExplicitHome = target === '' || (target && typeof target === 'object' && target.app === '');
    const opts = typeof target === 'string' ? { app: target } : (target || {});
    if (opts.peerNorm) activePeerNorm = opts.peerNorm;
    if (opts.subView) wechatSubView = opts.subView;
    if (opts.app) {
        if (getEffectiveShellMode() === 'desktop') openOrFocusDesktopWindow(APPS.find((a) => a.id === opts.app) || APPS[0]);
        else activeApp = opts.app;
    } else if (isExplicitHome) {
        if (getEffectiveShellMode() === 'desktop') desktopQuestOpen = true;
        else activeApp = '';
    }
    if (overlayEl) { renderShellContent(); return; }

    overlayEl = document.createElement('div');
    overlayEl.id = 'll-overlay';
    overlayEl.innerHTML = `
        <div class="ll-shell" role="dialog" aria-label="LifeLink">
            <div class="ll-menubar" id="ll-menubar">
                <div class="ll-mb-left">
                    <span class="ll-apple-mark">L</span>
                    <b id="ll-focus-app">主屏幕</b>
                    <span class="ll-clock" id="ll-clock"></span>
                </div>
                <span class="ll-island" id="ll-island" style="display:none;"><i></i></span>
                <div class="ll-mb-right">
                    <div class="ll-mode-switch" id="ll-mode-switch" title="切换形态">
                        <button type="button" data-m="phone">手机</button>
                        <button type="button" data-m="tablet">平板</button>
                        <button type="button" data-m="desktop">电脑</button>
                    </div>
                    <button type="button" class="ll-tbtn" id="ll-mac-qbtn" title="委托任务" style="display:none;">委托</button>
                    <button type="button" class="ll-tbtn" id="ll-tile-btn" title="平铺所有窗口" style="display:none;align-items:center;gap:3px;">${svgIcon('tile', 13)}</button>
                    <button type="button" class="ll-tbtn" id="ll-t-auto" title="自动日夜">自动</button>
                    <button type="button" class="ll-tbtn" id="ll-t-man" title="切换浅色/深色"></button>
                    <button type="button" class="ll-close" id="ll-close" aria-label="关闭">×</button>
                </div>
            </div>
            <main class="ll-stage" id="ll-stage"></main>
            <div class="ll-dock" id="ll-dock"></div>
            <button type="button" class="ll-home-bar" id="ll-home-bar" title="回到主屏幕"><span></span></button>
            <div class="ll-shell-rz" id="ll-shell-rz" title="拖动调整大小"></div>
        </div>
    `;
    document.body.appendChild(overlayEl);

    shellDragApi = bindOuterShellDragResize(
        overlayEl.querySelector('.ll-shell'),
        overlayEl.querySelector('#ll-menubar'),
        overlayEl.querySelector('#ll-shell-rz'),
        isMobileViewport,
    );
    overlayEl.addEventListener('click', (e) => { if (e.target === overlayEl) closeLifeLinkShell(); });
    overlayEl.querySelector('#ll-close').onclick = closeLifeLinkShell;
    overlayEl.querySelector('#ll-home-bar').onclick = () => { activeApp = ''; renderShellContent(); };
    overlayEl.querySelectorAll('#ll-mode-switch button').forEach((b) => {
        b.onclick = () => {
            const s = getSettings();
            s.shellMode = b.dataset.m;
            s.shellBounds = null;
            if (b.dataset.m !== 'tablet') resetTabletMultitask();
            saveSettings();
            shellDragApi?.applySaved();
            if (b.dataset.m === 'desktop' && getOpenDesktopWindows().length === 0) {
                const stRect = overlayEl.querySelector('#ll-stage')?.getBoundingClientRect() || { width: 1120, height: 640 };
                openOrFocusDesktopWindow(APPS[0], stRect);
                openOrFocusDesktopWindow(APPS[2], stRect);
                tileDesktopWindows(stRect);
            }
            renderShellContent();
        };
    });
    function syncThemeButtonsOnly() {
        if (!overlayEl) return;
        const s = getSettings();
        const eff = getEffectiveThemeMode();
        applyLifeLinkTheme(overlayEl, fabEl);
        const autoBtn = overlayEl.querySelector('#ll-t-auto');
        if (autoBtn) autoBtn.classList.toggle('active', (s.themeMode || 'auto') === 'auto');
        const manBtn = overlayEl.querySelector('#ll-t-man');
        if (manBtn) manBtn.innerHTML = svgIcon(eff === 'light' ? 'sun' : 'moon', 13);
    }
    overlayEl.querySelector('#ll-t-auto').onclick = () => {
        const s = getSettings();
        s.themeMode = s.themeMode === 'auto' ? (s.themeManual || 'dark') : 'auto';
        saveSettings(); syncThemeButtonsOnly();
    };
    overlayEl.querySelector('#ll-t-man').onclick = () => {
        const s = getSettings();
        const next = getEffectiveThemeMode() === 'dark' ? 'light' : 'dark';
        s.themeMode = next; s.themeManual = next;
        saveSettings(); syncThemeButtonsOnly();
    };
    overlayEl.querySelector('#ll-mac-qbtn').onclick = () => {
        const s = getSettings();
        if (!s.desktopWidgets) s.desktopWidgets = { visible: true };
        s.desktopWidgets.visible = s.desktopWidgets.visible === false;
        saveSettings();
        const qBtn = overlayEl.querySelector('#ll-mac-qbtn');
        if (qBtn) qBtn.classList.toggle('active', s.desktopWidgets.visible);
        const wLayer = overlayEl.querySelector('#ll-mac-widgets');
        const stage = overlayEl.querySelector('#ll-stage');
        if (wLayer && stage) {
            renderDesktopWidgetsLayer(wLayer, stage, {
                openApp: (id) => {
                    const meta = APPS.find((a) => a.id === id);
                    if (meta) { openOrFocusDesktopWindow(meta, stage.getBoundingClientRect()); renderShellContent(); }
                },
                rerender: () => renderShellContent(),
                notify: showToastNotice,
            });
        }
    };
    overlayEl.querySelector('#ll-tile-btn').onclick = () => {
        const stage = overlayEl?.querySelector('#ll-stage');
        tileDesktopWindows(stage?.getBoundingClientRect());
        renderShellContent();
    };

    // 先完成首次布局渲染以获取精确的 stage 可用宽高，再将默认双窗口严丝合缝平铺铺满整屏
    renderShellContent();
    if (!liveClockTimer) {
        liveClockTimer = setInterval(() => {
            if (!overlayEl) return;
            const st = getChatState();
            if (st.worldTime?.source === 'device') {
                refreshLiveWorldTime(st);
                syncShellChromeOnly();
            }
        }, 30000);
    }
    if (getEffectiveShellMode() === 'desktop' && getOpenDesktopWindows().length === 0) {
        const stage = overlayEl.querySelector('#ll-stage');
        const rect = { width: stage?.clientWidth || 1120, height: stage?.clientHeight || 560 };
        openOrFocusDesktopWindow(APPS[0], rect);
        openOrFocusDesktopWindow(APPS[2], rect);
        tileDesktopWindows(rect);
        renderShellContent();
    }
}

export function mountLifeLinkFab() {
    if (document.getElementById('ll-fab')) return;
    fabEl = document.createElement('button');
    fabEl.id = 'll-fab';
    fabEl.type = 'button';
    fabEl.title = '打开 LifeLink';
    fabEl.innerHTML = '<span class="ll-fab-glyph">L</span><span class="ll-fab-badge" style="display:none;">0</span>';
    document.body.appendChild(fabEl);

    const isMobTouch = () => window.innerWidth <= 760 || Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
    let fabIdleTimer = null;
    const scheduleFabIdle = (delay = 1500) => {
        if (fabIdleTimer) clearTimeout(fabIdleTimer);
        fabEl.classList.remove('ll-fab-peek', 'll-fab-mob-idle');
        fabIdleTimer = setTimeout(() => {
            if (fabEl.classList.contains('ll-fab-dragging')) return;
            if (isMobTouch()) fabEl.classList.add('ll-fab-mob-idle');
            else fabEl.classList.add('ll-fab-peek');
        }, delay);
    };
    const applyPos = () => {
        const pos = getSettings().fabPos || { side: 'right', topPct: 56 };
        const mob = isMobTouch();
        const minTop = mob ? 64 : 56;
        const maxTop = window.innerHeight - (mob ? 96 : 60);
        const topPx = Math.max(minTop, Math.min(maxTop, (window.innerHeight * (Number(pos.topPct) || 56)) / 100));
        fabEl.style.top = `${Math.round(topPx)}px`;
        fabEl.classList.toggle('ll-fab-mobile', mob);
        fabEl.classList.toggle('ll-fab-side-left', pos.side === 'left');
        fabEl.classList.toggle('ll-fab-side-right', pos.side !== 'left');
        const gap = mob ? 16 : 10;
        if (pos.side === 'left') { fabEl.style.left = `${gap}px`; fabEl.style.right = 'auto'; }
        else { fabEl.style.right = `${gap}px`; fabEl.style.left = 'auto'; }
        if (mob) fabEl.classList.remove('ll-fab-peek');
    };
    applyPos();
    scheduleFabIdle(1500);

    let dragging = false, moved = false, sx = 0, sy = 0, startLeft = 0, startTop = 0;
    fabEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        dragging = true; moved = false;
        if (fabIdleTimer) clearTimeout(fabIdleTimer);
        fabEl.classList.remove('ll-fab-peek', 'll-fab-mob-idle');
        sx = e.clientX; sy = e.clientY;
        const r = fabEl.getBoundingClientRect();
        startLeft = r.left; startTop = r.top;
        try { fabEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    fabEl.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const dx = e.clientX - sx, dy = e.clientY - sy;
        if (!moved && Math.hypot(dx, dy) > 6) {
            moved = true;
            fabEl.classList.add('ll-fab-dragging');
            fabEl.style.right = 'auto';
        }
        if (!moved) return;
        const w = fabEl.offsetWidth || 44;
        const nl = Math.max(4, Math.min(window.innerWidth - w - 4, startLeft + dx));
        const nt = Math.max(48, Math.min(window.innerHeight - w - 8, startTop + dy));
        fabEl.style.left = `${Math.round(nl)}px`;
        fabEl.style.top = `${Math.round(nt)}px`;
    });
    const finishDrag = (e) => {
        if (!dragging) return;
        dragging = false;
        fabEl.classList.remove('ll-fab-dragging');
        if (moved) {
            const r = fabEl.getBoundingClientRect();
            const pct = Math.round((r.top / Math.max(1, window.innerHeight)) * 100);
            const side = (r.left + r.width / 2) < window.innerWidth / 2 ? 'left' : 'right';
            getSettings().fabPos = { side, topPct: Math.max(10, Math.min(86, pct)) };
            applyPos(); saveSettings();
        }
        scheduleFabIdle(1500);
        try { if (e?.pointerId != null) fabEl.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    };
    fabEl.addEventListener('pointerup', finishDrag);
    fabEl.addEventListener('pointercancel', finishDrag);
    fabEl.addEventListener('mouseenter', () => { if (fabIdleTimer) clearTimeout(fabIdleTimer); fabEl.classList.remove('ll-fab-peek', 'll-fab-mob-idle'); });
    fabEl.addEventListener('mouseleave', () => scheduleFabIdle(1200));
    fabEl.addEventListener('click', (e) => {
        if (moved) { e.preventDefault(); return; }
        openLifeLinkShell();
    });
    setDanmakuJumpHandler((target) => openLifeLinkShell(target));
    updateFabBadge();
}
