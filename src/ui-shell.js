/**
 * ST-LifeLink · 三端苹果风操作系统外壳（iOS 主屏 / iPadOS 横屏桌面 / macOS 多窗口）+ 极简 L 悬浮球
 */

import { escapeHtml, formatWorldClock, formatMoney, isMobileViewport, detectRealDeviceType } from './utils.js';
import { getSettings, saveSettings } from './settings.js';
import { getChatState, syncContactsFromBubbleBridge, registerSessionResetHook } from './storage.js';
import { applyLifeLinkTheme, getEffectiveThemeMode } from './theme.js';
import { svgIcon } from './ui-icons.js';
import { APP_ICON_BG, renderAppIconInner } from './ui-app-icons.js';
import { buildQuestWidgetHtml, bindQuestWidgetEvents } from './ui-quest-widget.js';
import { setDanmakuJumpHandler, emitDanmakuNotice } from './ui-danmaku.js';
import { renderDesktopWidgetsLayer, syncDesktopWidgetsContent } from './ui-desktop-widgets.js';
import { stopTtsPlayback, getBubbleBridge, fetchIndependentVoiceBlob } from './bridge-client.js';
import { closeActiveCustomSelect } from './ui-select.js';
import { renderWeChatApp, disposeWeChatTimers } from './ui-wechat.js';
import { renderQqApp } from './ui-qq.js';
import { renderTiebaApp } from './ui-tieba.js';
import { renderDouyinApp } from './ui-douyin.js';
import { renderContactsApp } from './ui-contacts.js';
import { renderCalendarApp, renderNotesApp, renderBagWalletApp } from './ui-life.js';
import { renderTaobaoApp, renderXianyuApp, setCommerceSubView } from './ui-commerce.js';
import { renderSettingsApp } from './ui-settings.js';
import { refreshLiveWorldTime } from './world-clock.js';
import { registerAppOpener, registerVoiceSynthesizer } from './app-registry.js';
import { getAppBadgeCount, getTotalBadgeCount } from './badges.js';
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
    getTabletSplitAppId,
    renderTabletHome,
    renderTabletAppStage,
} from './ui-tablet-stage.js';

const APPS = [
    { id: 'wechat', label: '微信', bg: APP_ICON_BG.wechat },
    { id: 'qq', label: 'QQ', bg: APP_ICON_BG.qq },
    { id: 'tieba', label: '贴吧', bg: APP_ICON_BG.tieba },
    { id: 'douyin', label: '抖音', bg: APP_ICON_BG.douyin },
    { id: 'contacts', label: '通讯录', bg: APP_ICON_BG.contacts },
    { id: 'calendar', label: '日历', bg: APP_ICON_BG.calendar },
    { id: 'notes', label: '备忘录', bg: APP_ICON_BG.notes },
    { id: 'taobao', label: '淘宝', bg: APP_ICON_BG.taobao },
    { id: 'xianyu', label: '闲鱼', bg: APP_ICON_BG.xianyu },
    { id: 'wallet', label: '钱包', bg: APP_ICON_BG.wallet },
    { id: 'settings', label: '设置', bg: APP_ICON_BG.settings },
];

// Dock 唯一配置源：三端图标顺序一致，仅按屏幕容量增减
const DOCK_IDS = {
    phone: ['wechat', 'qq', 'douyin', 'settings'],
    tablet: ['wechat', 'qq', 'douyin', 'taobao', 'xianyu', 'settings'],
    desktop: APPS.map((a) => a.id),
};

let overlayEl = null;
let fabEl = null;
let shellDragApi = null;
let activeApp = ''; // '' 表示在 iOS / iPadOS 主屏幕桌面
let wechatSubView = 'chats';
let activePeerNorm = '';
let bannerTimer = null;
let liveClockTimer = null;
let shellEscHandler = null;

registerSessionResetHook(() => {
    activeApp = '';
    wechatSubView = 'chats';
    activePeerNorm = '';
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
    return getTotalBadgeCount();
}

export function syncLifeLinkThemeNow() {
    applyLifeLinkTheme(overlayEl, fabEl);
    if (!overlayEl) return;
    const s = getSettings();
    const curMode = s.themeMode || 'auto';
    overlayEl.querySelectorAll('#ll-theme-seg button').forEach((b) => {
        b.classList.toggle('active', b.dataset.tm === curMode);
    });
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
    showPhoneBanner({ title: 'LifeLink', body: msg, app: activeApp || getFocusedDesktopAppId() || '' });
}

export function showPhoneBanner({ title, body, app = '', peerNorm = '', subView = '' }) {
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
        if (app) openLifeLinkShell({ app, peerNorm, subView });
    };
    requestAnimationFrame(() => bar.classList.add('is-show'));
    if (bannerTimer) clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => bar.classList.remove('is-show'), 3600);
    updateFabBadge();
}

export function closeLifeLinkShell() {
    closeActiveCustomSelect();
    stopTtsPlayback();
    disposeWeChatTimers();
    if (shellEscHandler) { document.removeEventListener('keydown', shellEscHandler); shellEscHandler = null; }
    if (liveClockTimer) { clearInterval(liveClockTimer); liveClockTimer = null; }
    if (overlayEl) { overlayEl.remove(); overlayEl = null; shellDragApi = null; }
    updateFabBadge();
}

function appIconHtml(a, _unread = 0, running = false) {
    const badge = getAppBadgeCount(a.id);
    const wt = getChatState().worldTime;
    return `
        <button type="button" class="ll-app-tile" data-open-app="${a.id}" title="${a.label}">
            <span class="ll-app-ico is-app-${a.id}" style="background:${a.bg};">
                ${renderAppIconInner(a.id, wt)}
                ${badge > 0 ? `<i class="ll-ico-badge">${badge > 99 ? '99+' : badge}</i>` : ''}
            </span>
            <span class="ll-app-lb">${a.label}</span>
            ${running ? '<i class="ll-run-dot"></i>' : ''}
        </button>
    `;
}

function syncFocusLabel() {
    if (!overlayEl) return;
    const focusEl = overlayEl.querySelector('#ll-focus-app');
    if (!focusEl) return;
    const mode = getEffectiveShellMode();
    const curId = mode === 'desktop' ? getFocusedDesktopAppId() : activeApp;
    const meta = APPS.find((a) => a.id === curId);
    if (mode === 'tablet') {
        const splitMeta = APPS.find((a) => a.id === getTabletSplitAppId());
        focusEl.textContent = splitMeta ? `${meta?.label || '主屏幕'} · ${splitMeta.label}` : (meta?.label || '主屏幕');
        focusEl.style.display = 'inline';
    } else {
        focusEl.textContent = meta ? meta.label : (mode === 'desktop' ? '桌面' : '主屏幕');
        focusEl.style.display = mode === 'desktop' ? 'inline' : 'none';
    }
    if (mode === 'desktop') {
        const focused = getFocusedDesktopAppId();
        overlayEl.querySelectorAll('#ll-mac-wins .ll-mac-win').forEach((el) => {
            el.classList.toggle('is-focused', el.dataset.winApp === focused);
        });
    }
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
    const winEl = container?.closest?.('.ll-mac-win');
    const wechatInstanceKey = winEl ? `desktop:${winEl.dataset.winApp}`
        : container?.closest?.('.ll-ipad-pane-sub') ? 'tablet-sub'
            : container?.closest?.('#ll-ipad-main') ? 'tablet-main' : 'phone';
    const deps = {
        wechatInstanceKey,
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

    overlayEl.className = `ll-overlay ll-mode-${mode}${!activeApp && mode !== 'desktop' ? ' is-homescreen' : ''}`;
    applyLifeLinkTheme(overlayEl, fabEl);

    const clockEl = overlayEl.querySelector('#ll-clock');
    if (clockEl) {
        clockEl.textContent = mode === 'phone'
            ? (st.worldTime.time || '09:30')
            : formatWorldClock(st.worldTime);
    }
    const brandEl = overlayEl.querySelector('.ll-apple-mark');
    if (brandEl) brandEl.style.display = mode === 'desktop' ? 'inline-flex' : 'none';
    syncFocusLabel();

    const modeBar = overlayEl.querySelector('#ll-mode-switch');
    if (modeBar) {
        modeBar.style.display = (mobile || s.lockDeviceMode) ? 'none' : 'inline-flex';
        modeBar.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.m === mode));
    }
    const curThemeMode = s.themeMode || 'auto';
    overlayEl.querySelectorAll('#ll-theme-seg button').forEach((b) => b.classList.toggle('active', b.dataset.tm === curThemeMode));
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
        dock.innerHTML = DOCK_IDS.desktop.map((id) => APPS.find((a) => a.id === id)).filter(Boolean)
            .map((a) => appIconHtml(a, unread, runningIds.has(a.id))).join('');
        stage.innerHTML = '<div class="ll-mac-widgets-layer" id="ll-mac-widgets"></div><div class="ll-mac-wins-layer" id="ll-mac-wins"></div>';
        renderDesktopWidgetsLayer(stage.querySelector('#ll-mac-widgets'), stage, {
            openApp,
            rerender: () => renderShellContent(),
            notify: showToastNotice,
        });
        const winsEl = stage.querySelector('#ll-mac-wins');
        renderDesktopWindows(winsEl, {
            renderAppContent: renderAppInto,
            onStateChange: () => renderShellContent(),
            onFocusChange: syncFocusLabel,
        });
        if (!winsEl.children.length) {
            const tip = document.createElement('div');
            tip.className = 'll-mac-desktop-empty';
            tip.innerHTML = '<span class="ll-mac-empty-mark">L</span><p>点按 Dock 打开应用</p>';
            tip.setAttribute('role', 'note');
            winsEl.appendChild(tip);
        }
        restoreScrollPositions(stage, scrollSnap);
    } else if (!activeApp) {
        homeBar.style.display = 'none';
        if (mode === 'tablet') {
            renderTabletHome(stage, dock, { st, apps: APPS, dockIds: DOCK_IDS.tablet, unread, appIconHtml, openApp, rerender: () => renderShellContent(), notify: showToastNotice });
        } else {
            dock.style.display = 'flex';
            const dockSet = new Set(DOCK_IDS.phone);
            const dockApps = APPS.filter((a) => dockSet.has(a.id));
            const gridApps = APPS.filter((a) => !dockSet.has(a.id));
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
    if (opts.subView) {
        if (opts.app === 'taobao' || opts.app === 'xianyu') setCommerceSubView(opts.app, opts.subView);
        else wechatSubView = opts.subView;
    }
    if (opts.app) {
        const meta = APPS.find((a) => a.id === opts.app);
        if (getEffectiveShellMode() === 'desktop') {
            if (meta) openOrFocusDesktopWindow(meta, overlayEl?.querySelector('#ll-stage')?.getBoundingClientRect());
        } else if (meta) activeApp = opts.app;
    } else if (isExplicitHome) {
        if (getEffectiveShellMode() !== 'desktop') activeApp = '';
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
                    <button type="button" class="ll-tbtn" id="ll-mac-qbtn" title="显示或隐藏桌面组件" style="display:none;">组件</button>
                    <button type="button" class="ll-tbtn" id="ll-tile-btn" title="平铺所有窗口" style="display:none;align-items:center;gap:3px;">${svgIcon('tile', 13)}</button>
                    <div class="ll-mode-switch ll-theme-seg" id="ll-theme-seg" role="group" aria-label="外观模式">
                        <button type="button" data-tm="auto" title="跟随系统或 BubbleSkin">自动</button>
                        <button type="button" data-tm="light" title="浅色模式">浅</button>
                        <button type="button" data-tm="dark" title="深色模式">深</button>
                    </div>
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
    if (shellEscHandler) document.removeEventListener('keydown', shellEscHandler);
    shellEscHandler = (e) => {
        if (!e || e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return;
        const ae = document.activeElement;
        const tag = String(ae?.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ae?.isContentEditable) return;
        if (document.querySelector('.ll-dlg-mask, .ll-csel-menu, #stbs-modal-overlay, #stbs-av-studio, .stbs-lb-mask, .stbs-qpop, #stbs-qdrawer-mask')) return;
        closeLifeLinkShell();
    };
    document.addEventListener('keydown', shellEscHandler);
    overlayEl.querySelector('#ll-home-bar').onclick = () => { activeApp = ''; renderShellContent(); };
    overlayEl.querySelectorAll('#ll-mode-switch button').forEach((b) => {
        b.onclick = () => {
            const s = getSettings();
            const fromMode = getEffectiveShellMode();
            const carryId = fromMode === 'desktop' ? getFocusedDesktopAppId() : activeApp;
            s.shellMode = b.dataset.m;
            s.shellBounds = null;
            // 平板分屏状态在手机⇄平板之间保留，只在进入桌面多窗口时清空
            if (b.dataset.m === 'desktop') resetTabletMultitask();
            saveSettings();
            shellDragApi?.applySaved();
            if (b.dataset.m === 'desktop') {
                if (carryId && getOpenDesktopWindows().length === 0) {
                    openOrFocusDesktopWindow(APPS.find((a) => a.id === carryId), overlayEl.querySelector('#ll-stage')?.getBoundingClientRect());
                }
            } else {
                activeApp = carryId && APPS.some((a) => a.id === carryId) ? carryId : '';
            }
            renderShellContent();
        };
    });
    overlayEl.querySelectorAll('#ll-theme-seg button').forEach((b) => {
        b.onclick = () => {
            const s = getSettings();
            const tm = b.dataset.tm || 'auto';
            s.themeMode = tm;
            if (tm === 'light' || tm === 'dark') {
                s.themeManual = tm;
                s.followBubbleTheme = false;
            }
            saveSettings();
            syncLifeLinkThemeNow();
        };
    });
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

    // 桌面端首次打开保持空桌面，由用户从 Dock 自行打开应用
    renderShellContent();
    if (!liveClockTimer) {
        liveClockTimer = setInterval(() => {
            if (!overlayEl || document.hidden) return;
            const st = getChatState();
            if (st.worldTime?.source === 'device') {
                refreshLiveWorldTime(st);
                syncShellChromeOnly();
            }
        }, 30000);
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
        let topPx = Math.max(minTop, Math.min(maxTop, (window.innerHeight * (Number(pos.topPct) || 56)) / 100));
        // 与 BubbleSkin B 悬浮球同侧自动避让
        const peer = document.getElementById('stbs-fab');
        if (peer && peer.style.display !== 'none') {
            const peerLeft = peer.classList.contains('stbs-fab-side-left');
            const selfLeft = pos.side === 'left';
            if (peerLeft === selfLeft) {
                const peerTop = parseFloat(peer.style.top) || peer.getBoundingClientRect().top || 0;
                if (peerTop > 0 && Math.abs(topPx - peerTop) < 54) {
                    topPx = (peerTop - 56 >= minTop) ? (peerTop - 56) : Math.min(maxTop, peerTop + 56);
                }
            }
        }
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
    window.addEventListener('resize', () => applyPos());
    setDanmakuJumpHandler((target) => openLifeLinkShell(target));
    updateFabBadge();
}
