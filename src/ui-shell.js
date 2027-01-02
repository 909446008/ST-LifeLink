/**
 * ST-LifeLink · 三端苹果风操作系统外壳（iOS 主屏 / iPadOS 横屏桌面 / macOS 多窗口）+ 极简 L 悬浮球
 */

import { escapeHtml, formatWorldClock, isMobileViewport, normalizeName } from './utils.js';
import { getWorldAppLabel, isWorldAppVisible, formatWorldMoney } from './world-profile-session.js';
import { detectDeviceClass, readSharedFormFactor, resolveFormFactor, observeContainer } from './form-factor.js';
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
import { renderCalendarApp, renderNotesApp } from './ui-life.js';
import { renderWalletHigApp } from './ui-wallet-hig.js';
import { renderMvuApp } from './ui-mvu-app.js';
import { renderTaobaoApp, renderXianyuApp, setCommerceSubView } from './ui-commerce.js';
import { renderSettingsApp } from './ui-settings.js';
import { renderMapShellApp, renderRideShellApp, renderFoodShellApp } from './ui-geo-shells.js';
import { refreshLiveWorldTime } from './world-clock.js';
import { installOsStyles, startOsEventSource, stopOsEventSource, closeOsPopover, osToast, installOsEntityDelegates, osOn } from './ui-os-kit.js';
import { renderOsChrome, syncOsChromeTime, renderOsDock, disposeOsChrome } from './ui-os-chrome.js';
import { renderOsWidgets, syncWidgetNodes, handleOsWidgetCommand, disposeOsWidgets } from './ui-os-widgets.js';
import { closeHigMenu, installHigStyles } from './ui-hig-kit.js';
import { clearCustomBubbleCss } from './ui-bskin-css.js';
import {
    osPushApp, osRemoveApp, osCloseAllApps, handleOsEscape, handleOsDesktopClick,
    installOsSessionHooks, disposeOsSession, closeAllOsPanels,
} from './ui-os-session.js';
import { registerAppOpener, registerVoiceSynthesizer } from './app-registry.js';
import { getAppBadgeCount, getTotalBadgeCount } from './badges.js';
import { getSyncState } from './sync-queue.js';
import {
    snapshotScrollPositions,
    restoreScrollPositions,
    getOpenDesktopWindows,
    getFocusedDesktopAppId,
    openOrFocusDesktopWindow,
    closeDesktopWindow,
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
    { id: 'map', label: '地图', bg: APP_ICON_BG.map, shellOnly: true },
    { id: 'ride', label: '打车', bg: APP_ICON_BG.ride, shellOnly: true },
    { id: 'food', label: '外卖', bg: APP_ICON_BG.food, shellOnly: true },
    { id: 'mvu', label: '角色卡变量', bg: APP_ICON_BG.settings },
    { id: 'settings', label: '设置', bg: APP_ICON_BG.settings },
];

/** 按世界观画像派生当前可见 App 与显示名：settings 永不改名/隐藏；总开关关时与 APPS 等价 */
function shellApps() {
    const out = [];
    for (const a of APPS) {
        if (!isWorldAppVisible(a.id)) continue;
        const label = getWorldAppLabel(a.id);
        out.push(label && label !== a.label ? { ...a, label } : a);
    }
    return out;
}

// Dock 唯一配置源：三端图标顺序一致，仅按屏幕容量增减
const DOCK_IDS = {
    phone: ['wechat', 'qq', 'douyin', 'settings'],
    tablet: ['wechat', 'qq', 'douyin', 'taobao', 'xianyu', 'settings'],
    desktop: APPS.map((a) => a.id),
};

let overlayEl = null;
let fabEl = null;
let shellDragApi = null;
let containerObserver = null;
let lastRenderedShellMode = '';
let pendingContainerSwitch = false;
let focusFlushTimer = null;
let activeApp = ''; // '' 表示在 iOS / iPadOS 主屏幕桌面
let wechatSubView = 'chats';
let activePeerNorm = '';
let bannerTimer = null;
let liveClockTimer = null;
let shellEscHandler = null;
let phoneStatusExpanded = true; // 手机状态卡折叠态：本次会话记忆，不持久化
let phoneTabBar = { tabs: [], active: '', visible: false, onSelect: null };
let desktopGuideShown = false;

const PHONE_APP_GROUPS = [
    { title: '社交', ids: ['wechat', 'qq', 'contacts', 'tieba', 'douyin'] },
    { title: '生活', ids: ['calendar', 'notes', 'wallet'] },
    { title: '效率 · 消费', ids: ['taobao', 'xianyu', 'settings', 'map', 'ride', 'food'] },
];

registerSessionResetHook(() => {
    activeApp = '';
    wechatSubView = 'chats';
    activePeerNorm = '';
    phoneStatusExpanded = true;
    phoneTabBar = { tabs: [], active: '', visible: false, onSelect: null };
    resetTabletMultitask();
});

function getReadOnlySyncSummary() {
    try {
        const q = getSyncState();
        if (q.scanning || q.actions?.running) return { text: '同步中', dot: 'busy', detail: `队列 ${q.queueCount}` };
        if (q.pendingConfirm || q.failed || q.anomalyCount > 0 || q.decision) return { text: '需确认', dot: 'warn', detail: `${q.anomalyCount || 1} 项待处理` };
        return { text: '已同步', dot: 'ok', detail: q.lastSyncedIdx >= 0 ? `第 ${q.lastSyncedIdx + 1} 楼` : '等待正文' };
    } catch {
        return { text: '本地状态', dot: 'ok', detail: '' };
    }
}

function getPhoneAppSummary(a, syncSummary) {
    const badge = getAppBadgeCount(a.id);
    if (a.shellOnly) return '剧情模拟';
    if (badge > 0) return `${badge} 条未读`;
    if (a.id === 'wechat' || a.id === 'qq') return '点击发起或继续聊天';
    if (a.id === 'calendar') return `${getChatState().events?.length || 0} 项日程`;
    if (a.id === 'notes') return `${getChatState().notes?.filter((n) => !n.done).length || 0} 项待办`;
    if (a.id === 'wallet') return getChatState().wallet?.initialized ? '已推演资产' : '未推演资产';
    return syncSummary.text;
}

function renderPhoneTabs() {
    if (!overlayEl) return;
    const box = overlayEl.querySelector('#ll-phone-tabs');
    if (!box) return;
    const show = phoneTabBar.visible && Array.isArray(phoneTabBar.tabs) && phoneTabBar.tabs.length > 0;
    box.style.display = show ? 'flex' : 'none';
    const hb = overlayEl.querySelector('#ll-home-bar');
    if (hb && overlayEl.classList.contains('ll-mode-phone')) hb.style.display = show ? 'none' : 'flex';
    if (!show) { box.innerHTML = ''; return; }
    box.innerHTML = phoneTabBar.tabs.map((t) => `
        <button type="button" class="ll-phone-tab ${t.id === phoneTabBar.active ? 'is-on' : ''}" data-ptab="${t.id}">
            ${t.iconHtml ? `<span class="ll-hig-tab-ico">${t.iconHtml}</span>` : ''}<span>${escapeHtml(t.label)}</span>${Number(t.badge) > 0 ? `<i class="ll-badge">${t.badge > 99 ? '99+' : t.badge}</i>` : ''}
        </button>
    `).join('');
    box.querySelectorAll('[data-ptab]').forEach((b) => {
        b.onclick = () => { try { phoneTabBar.onSelect?.(b.dataset.ptab); } catch { /* ignore */ } };
    });
}

export function setPhoneTabs(cfg = null) {
    phoneTabBar = cfg && Array.isArray(cfg.tabs)
        ? { tabs: cfg.tabs, active: cfg.active || cfg.tabs[0]?.id || '', visible: cfg.visible !== false, onSelect: cfg.onSelect || null }
        : { tabs: [], active: '', visible: false, onSelect: null };
    renderPhoneTabs();
}

function renderPhoneStatusCard(stage, st, syncSummary) {
    const host = stage.querySelector('#ll-phone-status');
    if (!host) return;
    const syncText = `${syncSummary.text}${syncSummary.detail ? ` · ${syncSummary.detail}` : ''}`;
    const q = getSyncState();
    const unread = getTotalBadgeCount();
    const questCount = (st.quests || []).filter((x) => !x.done).length;
    const todoCount = (st.notes || []).filter((n) => !n.done).length;
    if (!phoneStatusExpanded) {
        host.innerHTML = `
            <button type="button" class="ll-ph-card ll-ph-fold" id="ll-ph-toggle" aria-expanded="false">
                <span class="ll-ph-clock">${escapeHtml(st.worldTime.time || '09:30')}</span>
                <i class="ll-ph-dot is-${syncSummary.dot}"></i><span>${escapeHtml(syncSummary.text)}</span>
                <span class="ll-ph-unread">未读 ${unread}</span><span class="ll-ph-caret">⌄</span>
            </button>
        `;
    } else {
        host.innerHTML = `
            <div class="ll-ph-card">
                <button type="button" class="ll-ph-head" id="ll-ph-toggle" aria-expanded="true">
                    <span class="ll-ph-clock">${escapeHtml(st.worldTime.date)} ${escapeHtml(st.worldTime.weekday || '')} · ${escapeHtml(st.worldTime.time || '09:30')}</span>
                    <span class="ll-ph-caret">⌃</span>
                </button>
                <button type="button" class="ll-ph-row" data-status-go="wechat"><i class="ll-ph-dot is-${syncSummary.dot}"></i><span>正文同步</span><b>${escapeHtml(syncText)}</b></button>
                <button type="button" class="ll-ph-row" data-status-go="quest"><span>委托</span><b>${questCount} 项进行中</b></button>
                <button type="button" class="ll-ph-row" data-status-go="notes"><span>待办</span><b>${todoCount} 项未完成</b></button>
                <button type="button" class="ll-ph-row" data-status-go="wechat"><span>未读摘要</span><b>${unread} 条 · 点击查看</b></button>
                ${q.anomalyCount > 0 ? `<button type="button" class="ll-ph-row is-warn" data-status-go="settings"><span>需确认</span><b>${q.anomalyCount} 项差异</b></button>` : ''}
            </div>
        `;
    }
    host.querySelector('#ll-ph-toggle').onclick = () => { phoneStatusExpanded = !phoneStatusExpanded; renderPhoneStatusCard(stage, getChatState(), getReadOnlySyncSummary()); };
    host.querySelectorAll('[data-status-go]').forEach((b) => {
        b.onclick = () => {
            const id = b.dataset.statusGo;
            if (id === 'quest' || id === 'notes') {
                const meta = APPS.find((a) => a.id === (id === 'quest' ? 'calendar' : 'notes'));
                if (meta) { activeApp = meta.id; renderShellContent(); }
            } else {
                openLifeLinkShell({ app: id === 'wechat' ? 'wechat' : 'settings' });
            }
        };
    });
}

const MODE_RANK = { phone: 0, tablet: 1, desktop: 2 };

function getShellDeviceClass() {
    const shared = readSharedFormFactor();
    if (shared && typeof shared.detectDeviceClass === 'function') {
        try {
            const c = shared.detectDeviceClass(window);
            if (Object.prototype.hasOwnProperty.call(MODE_RANK, c)) return c;
        } catch { /* fall through to local copy */ }
    }
    return detectDeviceClass(window);
}

function getShellContainerWidth() {
    const w = Number(overlayEl?.clientWidth) || 0;
    return w > 0 ? w : (Number(window.innerWidth) || 1280);
}

/**
 * 生效外壳档位：设备封顶 + 容器降档
 * - 设备档（手机 / 平板 / 电脑）是上限，任何手动偏好与历史状态都不能超过
 * - 容器档取 #ll-overlay 自身宽度（缺失时退回视口宽）
 * - lockDeviceMode 忽略手动偏好直接取 tier；auto 取 tier；手动档取 min(偏好, tier)
 */
export function getEffectiveShellMode() {
    const s = getSettings();
    const deviceClass = getShellDeviceClass();
    const containerWidth = getShellContainerWidth();
    let tier = resolveFormFactor({ deviceClass, containerWidth }).tier;
    // 真平板竖屏（如 iPad mini 744px）不被窄容器降成手机壳
    if (deviceClass === 'tablet' && tier === 'phone') tier = 'tablet';
    if (s.lockDeviceMode) return tier;
    const pref = s.shellMode || 'auto';
    if (Object.prototype.hasOwnProperty.call(MODE_RANK, pref)) {
        const rank = Math.min(MODE_RANK[pref], MODE_RANK[tier]);
        return rank === 2 ? 'desktop' : rank === 1 ? 'tablet' : 'phone';
    }
    return tier;
}

function carryShellStateForModeChange(fromMode, toMode) {
    if (!overlayEl || !fromMode || fromMode === toMode) return;
    const carryId = fromMode === 'desktop' ? getFocusedDesktopAppId() : activeApp;
    if (toMode === 'desktop') {
        resetTabletMultitask();
        const meta = carryId ? APPS.find((a) => a.id === carryId) : null;
        if (meta) { osPushApp(carryId); openOrFocusDesktopWindow(meta, overlayEl.querySelector('#ll-stage')?.getBoundingClientRect()); }
    } else {
        activeApp = carryId && APPS.some((a) => a.id === carryId) ? carryId : '';
        if (activeApp) osPushApp(activeApp);
    }
}

function isShellTextEditing() {
    if (!overlayEl || typeof document === 'undefined') return false;
    const ae = document.activeElement;
    if (!ae || !overlayEl.contains(ae)) return false;
    if (ae.isContentEditable) return true;
    const tag = String(ae.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') {
        const type = String(ae.type || 'text').toLowerCase();
        return !['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color', 'hidden'].includes(type);
    }
    return false;
}

function onShellFocusOut() {
    if (!pendingContainerSwitch) return;
    if (focusFlushTimer) clearTimeout(focusFlushTimer);
    focusFlushTimer = setTimeout(() => {
        focusFlushTimer = null;
        if (!pendingContainerSwitch || !overlayEl || isShellTextEditing()) return;
        pendingContainerSwitch = false;
        if (getEffectiveShellMode() === lastRenderedShellMode) return;
        renderShellContent();
    }, 120);
}

function startContainerObserver() {
    if (containerObserver) { containerObserver.disconnect(); containerObserver = null; }
    if (!overlayEl) return;
    let initial = true;
    containerObserver = observeContainer(overlayEl, () => {
        if (!overlayEl) return;
        if (initial) { initial = false; return; }
        const nextMode = getEffectiveShellMode();
        if (nextMode === lastRenderedShellMode) return;
        // 表单输入中先不切壳，失焦后再补一次，避免掐断输入
        if (isShellTextEditing()) { pendingContainerSwitch = true; return; }
        pendingContainerSwitch = false;
        // 跨档只切壳：保留 activeApp / 桌面窗口状态，不重载数据
        renderShellContent();
    }, { debounceMs: 80 });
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
    closeOsPopover();
    closeHigMenu();
    stopOsEventSource();
    disposeOsChrome();
    disposeOsWidgets();
    disposeOsSession();
    stopTtsPlayback();
    disposeWeChatTimers();
    clearCustomBubbleCss();
    if (shellEscHandler) { document.removeEventListener('keydown', shellEscHandler); shellEscHandler = null; }
    document.removeEventListener('focusout', onShellFocusOut, true);
    if (focusFlushTimer) { clearTimeout(focusFlushTimer); focusFlushTimer = null; }
    pendingContainerSwitch = false;
    if (liveClockTimer) { clearInterval(liveClockTimer); liveClockTimer = null; }
    if (containerObserver) { containerObserver.disconnect(); containerObserver = null; }
    lastRenderedShellMode = '';
    if (overlayEl) { overlayEl.remove(); overlayEl = null; shellDragApi = null; }
    updateFabBadge();
    try { window.dispatchEvent(new CustomEvent('stll:shell-state', { detail: { open: false } })); } catch { /* ignore */ }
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

function syncDockCalendar() {
    if (!overlayEl) return;
    const date = getChatState().worldTime?.date || '';
    const el = overlayEl.querySelector('#ll-dock [data-os-dock="calendar"] .ll-app-ico');
    if (!el || el.dataset.osCalDate === date) return;
    el.dataset.osCalDate = date;
    const badge = el.querySelector('.ll-ico-badge')?.outerHTML || '';
    el.innerHTML = renderAppIconInner('calendar', getChatState().worldTime) + badge;
}

function syncFocusLabel() {
    if (!overlayEl) return;
    const mode = getEffectiveShellMode();
    if (mode === 'desktop') {
        const focused = getFocusedDesktopAppId();
        overlayEl.querySelectorAll('#ll-mac-wins .ll-mac-win').forEach((el) => {
            el.classList.toggle('is-focused', el.dataset.winApp === focused);
        });
    }
    syncOsChromeTime();
    syncDockCalendar();
}

function syncShellChromeOnly() {
    if (!overlayEl) return;
    syncOsChromeTime();
    syncWidgetNodes();
    syncDockCalendar();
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
            const meta = shellApps().find((a) => a.id === id);
            if (!meta) return;
            osPushApp(id);
            if (getEffectiveShellMode() === 'desktop') openOrFocusDesktopWindow(meta, overlayEl?.querySelector('#ll-stage')?.getBoundingClientRect());
            else activeApp = id;
            renderShellContent();
        },
        openWeChatWith: (norm) => {
            activePeerNorm = norm;
            wechatSubView = 'chats';
            if (getEffectiveShellMode() === 'desktop') {
                const stage = overlayEl?.querySelector('#ll-stage');
                openOrFocusDesktopWindow(shellApps().find((a) => a.id === 'wechat') || APPS[0], stage?.getBoundingClientRect());
            } else {
                activeApp = 'wechat';
            }
            renderShellContent();
        },
        onShellModeChanged: () => {
            shellDragApi?.applySaved();
            renderShellContent();
        },
        setPhoneTabs: (cfg) => {
            if (getEffectiveShellMode() === 'phone') setPhoneTabs(cfg);
            else setPhoneTabs(null);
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
    else if (appId === 'wallet') renderWalletHigApp(container, deps);
    else if (appId === 'map') renderMapShellApp(container, deps);
    else if (appId === 'ride') renderRideShellApp(container, deps);
    else if (appId === 'food') renderFoodShellApp(container, deps);
    else if (appId === 'mvu') renderMvuApp(container, deps);
    else renderSettingsApp(container, deps);
}

export function renderShellContent() {
    if (!overlayEl) return;
    const st = getChatState();
    const s = getSettings();
    const mode = getEffectiveShellMode();
    if (lastRenderedShellMode && lastRenderedShellMode !== mode) {
        carryShellStateForModeChange(lastRenderedShellMode, mode);
        shellDragApi?.applySaved();
    }
    lastRenderedShellMode = mode;
    const effTheme = getEffectiveThemeMode();
    const unread = getUnreadCount();
    const apps = shellApps();

    overlayEl.className = `ll-overlay ll-mode-${mode}${!activeApp && mode !== 'desktop' ? ' is-homescreen' : ''}`;
    applyLifeLinkTheme(overlayEl, fabEl);

    const stage = overlayEl.querySelector('#ll-stage');
    const dock = overlayEl.querySelector('#ll-dock');
    const homeBar = overlayEl.querySelector('#ll-home-bar');
    const scrollSnap = snapshotScrollPositions(stage);

    const openApp = (id) => {
        const meta = apps.find((a) => a.id === id);
        if (!meta) return;
        osPushApp(id);
        if (mode === 'desktop') openOrFocusDesktopWindow(meta, stage.getBoundingClientRect());
        else activeApp = id;
        renderShellContent();
    };

    const osAction = (action, payload) => {
        const ss = getSettings();
        if (action === 'open-app') openApp(payload);
        else if (action === 'close-app' || action === 'close-current') {
            const id = action === 'close-current' ? (mode === 'desktop' ? getFocusedDesktopAppId() : activeApp) : payload;
            if (mode === 'desktop' && id) closeDesktopWindow(id);
            else if (id && id === activeApp) activeApp = '';
            osRemoveApp(id);
            renderShellContent();
        } else if (action === 'close-all') {
            osCloseAllApps({
                onCloseAll: () => {
                    for (const w of [...getOpenDesktopWindows()]) closeDesktopWindow(w.appId);
                    closeAllOsPanels();
                    activeApp = '';
                    stage.querySelector('#ll-mac-wins')?.classList.remove('is-desktop-hidden');
                    renderShellContent();
                },
            });
        } else if (action === 'quit-shell') closeLifeLinkShell();
        else if (action === 'show-desktop') handleOsDesktopClick({ mode, onGoHome: () => { activeApp = ''; renderShellContent(); } });
        else if (action === 'toggle-widgets') {
            if (!ss.desktopWidgets) ss.desktopWidgets = { visible: true };
            ss.desktopWidgets.visible = ss.desktopWidgets.visible === false;
            saveSettings(); renderShellContent();
        } else if (action === 'tile-windows') {
            tileDesktopWindows(stage.getBoundingClientRect()); renderShellContent();
        } else if (action === 'set-theme' || action === 'cycle-theme') {
            const order = ['auto', 'light', 'dark'];
            const tm = action === 'set-theme' ? payload : order[(order.indexOf(ss.themeMode || 'auto') + 1) % order.length];
            ss.themeMode = tm;
            if (tm === 'light' || tm === 'dark') { ss.themeManual = tm; ss.followBubbleTheme = false; }
            saveSettings(); syncLifeLinkThemeNow();
        } else if (action === 'minimize-current') {
            const id = getFocusedDesktopAppId();
            if (id) { const w = getOpenDesktopWindows().find((x) => x.appId === id); if (w) { w.minimized = true; renderShellContent(); } }
        } else if (action === 'multitask') {
            osToast('后台应用已就绪 · 点击图标切换');
        } else if (action === 'search') {
            osToast('聚焦搜索：点击 Dock 图标打开应用');
        } else if (action === 'trash') {
            osToast('废纸篓为空');
        } else if (action === 'nextday' || action === 'pause' || action === 'today') {
            handleOsWidgetCommand(action);
        }
    };

    renderOsChrome(overlayEl, {
        getMode: () => mode,
        getFocusApp: () => (mode === 'desktop' ? getFocusedDesktopAppId() : activeApp),
        getFocusLabel: () => {
            const curId = mode === 'desktop' ? getFocusedDesktopAppId() : activeApp;
            const meta = apps.find((a) => a.id === curId);
            if (mode === 'tablet') {
                const splitMeta = apps.find((a) => a.id === getTabletSplitAppId());
                return splitMeta ? `${meta?.label || '主屏幕'} · ${splitMeta.label}` : (meta?.label || '主屏幕');
            }
            return meta ? meta.label : (mode === 'desktop' ? '访达' : '主屏幕');
        },
        getClockTime: () => getChatState().worldTime?.time || '09:30',
        getClockDate: () => `${getChatState().worldTime?.date || ''} ${getChatState().worldTime?.weekday || ''}`.trim(),
        getThemeMode: () => s.themeMode || 'auto',
        getWidgetsVisible: () => s.desktopWidgets?.visible !== false,
        onAction: osAction,
    });

    if (mode === 'desktop') {
        homeBar.style.display = 'none';
        dock.style.display = 'flex';
        const appsWithIcons = apps.map((a) => ({ ...a, iconInner: renderAppIconInner(a.id, st.worldTime) }));
        const runningIds = new Set(getOpenDesktopWindows().map((w) => w.appId));
        renderOsDock(dock, {
            mode, apps: appsWithIcons, runningIds, badgeOf: getAppBadgeCount,
            onAction: osAction, guide: !desktopGuideShown,
        });
        desktopGuideShown = true;
        // 复用桌面舞台两层容器，避免每次重绘都销毁重建整层造成闪烁与额外布局
        if (!stage.querySelector('#ll-mac-widgets') || !stage.querySelector('#ll-mac-wins')) {
            stage.innerHTML = '<div class="ll-mac-widgets-layer" id="ll-mac-widgets"></div><div class="ll-mac-wins-layer" id="ll-mac-wins"></div>';
        }
        renderOsWidgets(stage.querySelector('#ll-mac-widgets'), stage, {
            getMode: () => 'desktop', onOpenApp: openApp, onRerender: () => renderShellContent(),
        });
        const winsEl = stage.querySelector('#ll-mac-wins');
        const syncDockRunning = () => {
            const running = new Set(getOpenDesktopWindows().map((w) => w.appId));
            dock.querySelectorAll('[data-os-dock]').forEach((btn) => {
                const id = btn.dataset.osDock;
                const has = running.has(id);
                const dot = btn.querySelector('.ll-run-dot');
                if (has && !dot) btn.insertAdjacentHTML('beforeend', '<i class="ll-run-dot"></i>');
                if (!has && dot) dot.remove();
            });
            syncDockCalendar();
        };
        // 窗口状态变化只定向刷新窗口层 + Dock 运行点，不重建组件/菜单栏/Dock
        const refreshDesktopStage = () => {
            renderDesktopWindows(winsEl, {
                renderAppContent: renderAppInto,
                onStateChange: refreshDesktopStage,
                onFocusChange: syncFocusLabel,
            });
            syncDockRunning();
        };
        renderDesktopWindows(winsEl, {
            renderAppContent: renderAppInto,
            onStateChange: refreshDesktopStage,
            onFocusChange: syncFocusLabel,
        });
        syncDockRunning();
        if (!stage.dataset.osStageBound) {
            stage.dataset.osStageBound = '1';
            stage.addEventListener('click', (e) => {
                const orig = e.target && typeof e.target.closest === 'function' ? e.target : null;
                // 点击行触发的同步重绘可能已把原目标移出 DOM：应视为窗口内点击，不能误判成点桌面空白而隐藏全部窗口
                if (!orig || !orig.isConnected) return;
                if (orig.closest('.ll-mac-win, .ll-os-panel, .ll-os-widget, .ll-os-dock, .ll-os-w-add, button, input, a')) return;
                handleOsDesktopClick({
                    mode: getEffectiveShellMode(),
                    onHideDesktopApps: () => stage.querySelector('#ll-mac-wins')?.classList.add('is-desktop-hidden'),
                    onRestoreDesktopApps: () => stage.querySelector('#ll-mac-wins')?.classList.remove('is-desktop-hidden'),
                    onGoHome: () => { activeApp = ''; renderShellContent(); },
                });
            });
        }
        restoreScrollPositions(stage, scrollSnap);
    } else if (!activeApp) {
        homeBar.style.display = 'none';
        if (mode === 'tablet') {
            renderTabletHome(stage, dock, { st, apps, dockIds: DOCK_IDS.tablet, unread, appIconHtml, openApp, rerender: () => renderShellContent(), notify: showToastNotice });
            const ov = stage.querySelector('.ll-tab-overview');
            if (ov) {
                ov.innerHTML = '<div id="ll-os-widgets"></div><div class="ll-tab-ov-tip">从左侧选择应用，或点底部 Dock 快速切换；顶部「⋯」可开启分屏。</div>';
                renderOsWidgets(ov.querySelector('#ll-os-widgets'), stage, {
                    getMode: () => 'tablet', onOpenApp: openApp, onRerender: () => renderShellContent(),
                });
            }
        } else {
            dock.style.display = 'flex';
            const dockSet = new Set(DOCK_IDS.phone);
            const syncSummary = getReadOnlySyncSummary();
            renderOsDock(dock, {
                mode, apps: apps.map((a) => ({ ...a, iconInner: renderAppIconInner(a.id, st.worldTime) })),
                badgeOf: getAppBadgeCount, onAction: osAction, guide: false,
            });
            const groupHtml = PHONE_APP_GROUPS.map((g) => {
                const items = g.ids.map((id) => apps.find((a) => a.id === id)).filter((a) => a && !dockSet.has(a.id));
                if (!items.length) return '';
                const tiles = items.map((a) => {
                    const badge = getAppBadgeCount(a.id);
                    const sub = getPhoneAppSummary(a, syncSummary);
                    return `<button type="button" class="ll-app-tile ll-app-tile-sub" data-open-app="${a.id}" title="${a.label}">
                        <span class="ll-app-ico is-app-${a.id}" style="background:${a.bg};">
                            ${renderAppIconInner(a.id, st.worldTime)}
                            ${badge > 0 ? `<i class="ll-ico-badge">${badge > 99 ? '99+' : badge}</i>` : ''}
                        </span>
                        <span class="ll-app-lb">${a.label}</span>
                        <span class="ll-app-sub">${escapeHtml(sub)}</span>
                    </button>`;
                }).join('');
                return `<section class="ll-ph-group"><div class="ll-ph-group-t">${escapeHtml(g.title)}</div><div class="ll-hs-grid">${tiles}</div></section>`;
            }).join('');
            stage.innerHTML = `
                <div class="ll-homescreen ll-hs-phone ll-hs-phone-bplus">
                    <div class="ll-ph-status" id="ll-phone-status"></div>
                    <div id="ll-os-widgets"></div>
                    ${groupHtml}
                </div>
            `;
            renderOsWidgets(stage.querySelector('#ll-os-widgets'), stage, {
                getMode: () => 'phone', onOpenApp: openApp, onRerender: () => renderShellContent(),
            });
            renderPhoneStatusCard(stage, st, syncSummary);
        }
    } else if (mode === 'tablet') {
        homeBar.style.display = 'none';
        dock.style.display = 'none';
        renderTabletAppStage(stage, {
            activeApp,
            apps,
            unread,
            appIconHtml,
            renderAppInto,
            onSelectMain: (id) => { activeApp = id; renderShellContent(); },
            onGoHome: () => { activeApp = ''; renderShellContent(); },
            onRerender: () => renderShellContent(),
            onPaneResize: (pane, appId) => { renderAppInto(appId, pane); syncFocusLabel(); },
        });
        restoreScrollPositions(stage, scrollSnap);
    } else {
        const meta = apps.find((a) => a.id === activeApp);
        dock.style.display = 'none';
        setPhoneTabs(null);
        stage.innerHTML = `
            <div class="ll-single-app">
                <div class="ll-app-topbar">
                    <button type="button" class="ll-back-home" id="ll-back-home">‹ 桌面</button>
                    <b>${escapeHtml(meta?.label || '')}</b>
                    <span style="width:48px;"></span>
                </div>
                <div class="ll-single-body" id="ll-single-body"></div>
                <nav class="ll-phone-tabs" id="ll-phone-tabs" aria-label="同级页面"></nav>
            </div>
        `;
        stage.querySelector('#ll-back-home').onclick = () => { activeApp = ''; renderShellContent(); };
        renderAppInto(activeApp, stage.querySelector('#ll-single-body'));
        homeBar.style.display = phoneTabBar.visible ? 'none' : 'flex';
        renderPhoneTabs();
        restoreScrollPositions(stage, scrollSnap);
    }

    overlayEl.querySelectorAll('#ll-dock [data-open-app], .ll-homescreen [data-open-app]').forEach((btn) => {
        btn.onclick = () => openApp(btn.dataset.openApp);
    });
    updateFabBadge();
}

// 手机 / 平板态下 BubbleSkin 工作台打开时收起 LINK 壳，避免双层满屏叠压
if (typeof window !== 'undefined') {
    window.addEventListener('stbs:workbench-state', (ev) => {
        if (ev?.detail?.open && overlayEl && getEffectiveShellMode() !== 'desktop') closeLifeLinkShell();
    });
}

// 实体快捷操作跨应用路由（只注册一次）
let osEntityBusInstalled = false;
function installOsEntityBus() {
    if (osEntityBusInstalled) return;
    osEntityBusInstalled = true;
    osOn('entity:action', ({ id, entity, appId }) => {
        const jump = (target, peer = '') => {
            osPushApp(target);
            if (peer) { activePeerNorm = normalizeName(peer); wechatSubView = 'chats'; }
            if (getEffectiveShellMode() === 'desktop') {
                const meta = APPS.find((a) => a.id === target);
                if (meta) openOrFocusDesktopWindow(meta, overlayEl?.querySelector('#ll-stage')?.getBoundingClientRect());
            } else activeApp = target;
            renderShellContent();
        };
        if (id === 'message' || id === 'message:wechat') { jump('wechat', entity.name); osToast(`已打开微信 · ${entity.name}`); }
        else if (id === 'message:qq') { jump('qq', entity.name); osToast(`已打开 QQ · ${entity.name}`); }
        else if (id === 'social:changed') { renderShellContent(); }
        else if (id === 'ride' || id === 'navigate') { jump('ride'); osToast(`已打开打车 · ${entity.name}`); }
        else if (id === 'calendar') { jump('calendar'); }
        else if (id === 'wallet' || id === 'order') { jump('wallet'); }
        else if (id === 'shop' || id === 'profile' || id === 'info' || id === 'notice') {
            const map = { bar: 'tieba', author: 'douyin', merchant: 'food', driver: 'ride' };
            const target = map[entity.kind] || (appId === 'qq' ? 'qq' : 'wechat');
            osToast(`${entity.name} · 已定位相关应用`);
            if (id === 'profile') jump(target);
        } else if (id === 'delete' || id === 'block' || id === 'report' || id === 'leave' || id === 'cancel' || id === 'quit') {
            const verb = { delete: '删除', block: '拉黑', report: '举报', leave: '退出', cancel: '取消', quit: '退出登录' }[id] || '该操作';
            const appName = { bar: '贴吧', author: '抖音', merchant: '外卖', driver: '打车' }[entity.kind] || 'QQ / 微信';
            osToast(`「${entity.name}」的${verb}需在${appName}内确认后执行`);
        } else {
            osToast(`${entity.name} · ${id}`);
        }
    });
}

// 全局跨应用跳转与语音合成钩子（只注册一次，避免重复绑定）
let appHooksRegistered = false;
function registerGlobalAppHooks() {
    if (appHooksRegistered) return;
    appHooksRegistered = true;
    registerAppOpener((appId) => {
        const meta = APPS.find((a) => a.id === appId);
        if (!meta) return false;
        osPushApp(appId);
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
    installHigStyles();
    // 手机 / 平板态下通知 BubbleSkin 收起工作台，避免两层满屏叠压
    if (getEffectiveShellMode() !== 'desktop' && typeof window !== 'undefined') {
        try { window.dispatchEvent(new CustomEvent('stll:shell-state', { detail: { open: true, from: 'lifelink' } })); } catch { /* ignore */ }
    }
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
            if (meta) { osPushApp(opts.app); openOrFocusDesktopWindow(meta, overlayEl?.querySelector('#ll-stage')?.getBoundingClientRect()); }
        } else if (meta) { osPushApp(opts.app); activeApp = opts.app; }
    } else if (isExplicitHome) {
        if (getEffectiveShellMode() !== 'desktop') activeApp = '';
    }
    if (overlayEl) { renderShellContent(); return; }

    installOsStyles();
    installOsSessionHooks();
    installOsEntityBus();
    overlayEl = document.createElement('div');
    overlayEl.id = 'll-overlay';
    overlayEl.innerHTML = `
        <div class="ll-shell" role="dialog" aria-label="LifeLink">
            <div class="ll-os-bar-host" id="ll-os-bar-host"></div>
            <main class="ll-stage" id="ll-stage"></main>
            <div class="ll-dock" id="ll-dock"></div>
            <button type="button" class="ll-home-bar" id="ll-home-bar" title="回到主屏幕"><span></span></button>
            <div class="ll-shell-rz is-se" title="拖动调整大小"></div>
            <div class="ll-shell-rz is-sw" data-shell-rz="sw" title="拖动调整大小"></div>
            <div class="ll-shell-rz is-ne" data-shell-rz="ne" title="拖动调整大小"></div>
            <div class="ll-shell-rz is-nw" data-shell-rz="nw" title="拖动调整大小"></div>
        </div>
    `;
    document.body.appendChild(overlayEl);
    installOsEntityDelegates(overlayEl);

    shellDragApi = bindOuterShellDragResize(
        overlayEl.querySelector('.ll-shell'),
        overlayEl.querySelector('#ll-os-bar-host'),
        [
            { el: overlayEl.querySelector('.ll-shell-rz.is-se'), dir: 'se' },
            { el: overlayEl.querySelector('[data-shell-rz="sw"]'), dir: 'sw' },
            { el: overlayEl.querySelector('[data-shell-rz="ne"]'), dir: 'ne' },
            { el: overlayEl.querySelector('[data-shell-rz="nw"]'), dir: 'nw' },
        ],
        isMobileViewport,
    );
    if (shellEscHandler) document.removeEventListener('keydown', shellEscHandler);
    shellEscHandler = (e) => {
        if (!e || e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return;
        const ae = document.activeElement;
        const tag = String(ae?.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ae?.isContentEditable) return;
        if (document.querySelector('.ll-dlg-mask, .ll-csel-menu, #stbs-modal-overlay, #stbs-av-studio, .stbs-lb-mask, .stbs-qpop, #stbs-qdrawer-mask')) return;
        handleOsEscape({
            closeHigMenu,
            onCloseTop: () => false,
            onCloseApp: (id) => {
                if (getEffectiveShellMode() === 'desktop') closeDesktopWindow(id);
                else if (activeApp === id) activeApp = '';
                osRemoveApp(id);
                renderShellContent();
            },
            onQuitShell: () => closeLifeLinkShell(),
        });
    };
    document.addEventListener('keydown', shellEscHandler);
    document.addEventListener('focusout', onShellFocusOut, true);
    overlayEl.querySelector('#ll-home-bar').onclick = () => { activeApp = ''; renderShellContent(); };

    // 桌面端首次打开保持空桌面，由用户从 Dock 自行打开应用
    renderShellContent();
    startOsEventSource(() => getChatState());
    startContainerObserver();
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
            try { document.body.classList.add('ll-wm-interacting'); } catch { /* ignore */ }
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
        try { document.body.classList.remove('ll-wm-interacting'); } catch { /* ignore */ }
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
