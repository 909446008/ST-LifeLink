/**
 * ST-LifeLink · SillyTavern / Luker 独立联动生活系统扩展主入口
 */

import { getSTContext } from './src/utils.js';
import { getSettings } from './src/settings.js';
import { syncContactsFromBubbleBridge, triggerSessionResetHooks } from './src/storage.js';
import { syncFromMvuToLifeLink } from './src/mvu-sync.js';
import { syncPromptInjectionToST } from './src/story-sync.js';
import { mountLifeLinkFab, openLifeLinkShell, renderShellContent, showPhoneBanner, updateFabBadge, syncLifeLinkThemeNow } from './src/ui-shell.js';
import { installLifeLinkBridge } from './src/lifelink-bridge.js';
import { installWorldPreviewBanner } from './src/ui-world-preview-banner.js';
import { startProactiveScheduler, triggerStoryDrivenProactive, resetSchedulerSessionTimers } from './src/proactive-scheduler.js';
import {
    configureSyncHooks, onHostGenerationStarted, onHostGenerationEnded, onHostMessageReceived,
    onHostMessageSent, onHostFloorMutation, onHostChatChanged, onVisibilityChange,
} from './src/sync-queue.js';
import { setGateUiHooks, setHostUnloading } from './src/sync-gate.js';
import { mountSyncPanel, refreshSyncPanel, unmountSyncPanel } from './src/ui-sync-panel.js';
import { setInjectionDelegate, clearInjectionSnapshotsForChat, resetInjectionSnapshots } from './src/sync-inject.js';
import { applyDynamicBook, resetAllDynamicBookRuntimes, clearDynamicBook } from './src/dynamic-book.js';
import { onTimelineSettled, clearTimelineState } from './src/timeline-store.js';
import { subscribeEcoEvents, clearEcoRuntime } from './src/eco-event-bus.js';
import { suppressOriginalMvuFormat, restoreOriginalMvuFormat, applyHostedMvuOutput, installMvuReconcileHook, resetMvuRuntime } from './src/mvu-bridge.js';
import { resetDigestRuntime, resetAllDigestRuntimes } from './src/memory-digest.js';

let syncVisibilityHandler = null;
let syncUnloadHandlers = null;

const MODULE_TAG = '[ST-LifeLink]';
const ASSET_VERSION = '2.7.14'; // 气泡皮肤形状维度生效（styleId → shape → CSS 变量），随 CSS 递增破缓存
let initialized = false;
let bridgeUnsub = null;
let hostThemeObs = null;
let hostThemeMq = null;
let hostThemeMqHandler = null;
let bridgeReadyHandler = null;
let lastViewportWidth = typeof window !== 'undefined' ? window.innerWidth : 0;
let resizeTimer = null;
let focusFlushTimer = null;
let pendingResizeRerender = false;
let pendingDeferredRerender = false;

function isLifeLinkInputFocused() {
    if (typeof document === 'undefined') return false;
    const el = document.activeElement;
    if (!el || !el.closest?.('#ll-overlay, .ll-dlg-mask')) return false;
    if (el.isContentEditable) return true;
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') {
        const type = String(el.type || 'text').toLowerCase();
        return !['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color', 'hidden'].includes(type);
    }
    return false;
}

function hasSignificantWidthChange(prevW, curW) {
    const crossedBreak = (prevW <= 760) !== (curW <= 760) || (prevW < 1080) !== (curW < 1080);
    return crossedBreak || Math.abs(curW - prevW) >= 16;
}

let shellRenderRaf = 0;
function safeRerenderShell() {
    if (!document.getElementById('ll-overlay')) return;
    if (isLifeLinkInputFocused()) {
        pendingDeferredRerender = true;
        updateFabBadge();
        return;
    }
    // 同一帧内多次高频事件（生态 / 主动推送 / 桥刷新）合并为一次全量重绘
    if (shellRenderRaf) return;
    shellRenderRaf = requestAnimationFrame(() => {
        shellRenderRaf = 0;
        pendingDeferredRerender = false;
        if (document.getElementById('ll-overlay')) renderShellContent();
    });
}

function handleViewportResize() {
    const curWidth = window.innerWidth;
    if (!hasSignificantWidthChange(lastViewportWidth, curWidth)) return;
    if (isLifeLinkInputFocused()) {
        pendingResizeRerender = true;
        return;
    }
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
        resizeTimer = null;
        const nextWidth = window.innerWidth;
        if (!hasSignificantWidthChange(lastViewportWidth, nextWidth)) return;
        if (isLifeLinkInputFocused()) {
            pendingResizeRerender = true;
            return;
        }
        lastViewportWidth = nextWidth;
        if (document.getElementById('ll-overlay')) renderShellContent();
    }, 120);
}

function handleFocusOut() {
    if (!pendingResizeRerender && !pendingDeferredRerender) return;
    if (focusFlushTimer) clearTimeout(focusFlushTimer);
    focusFlushTimer = setTimeout(() => {
        focusFlushTimer = null;
        if (isLifeLinkInputFocused()) return;
        const needResize = pendingResizeRerender;
        const needDeferred = pendingDeferredRerender;
        pendingResizeRerender = false;
        pendingDeferredRerender = false;
        if (!document.getElementById('ll-overlay')) return;
        if (needResize && hasSignificantWidthChange(lastViewportWidth, window.innerWidth)) {
            lastViewportWidth = window.innerWidth;
            renderShellContent();
            return;
        }
        if (needDeferred) renderShellContent();
    }, 180);
}

function ensureFreshStylesheet() {
    try {
        const cssUrl = new URL(`./style.css?v=${ASSET_VERSION}`, import.meta.url).href;
        const oldLinks = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).filter((el) =>
            (el.getAttribute('href') || '').includes('ST-LifeLink/style.css'),
        );
        const alreadyFresh = oldLinks.some((el) => (el.getAttribute('href') || '').includes(`v=${ASSET_VERSION}`));
        if (!alreadyFresh) {
            const fresh = document.createElement('link');
            fresh.rel = 'stylesheet';
            fresh.href = cssUrl;
            fresh.dataset.llFresh = ASSET_VERSION;
            document.head.appendChild(fresh);
            oldLinks.forEach((el) => { if (el !== fresh) el.remove(); });
        }
    } catch { /* ignore */ }
}

function mountWandMenuEntry() {
    const inject = () => {
        const menu = document.getElementById('extensionsMenu');
        if (!menu || document.getElementById('ll-wand-item')) return;
        const item = document.createElement('div');
        item.id = 'll-wand-item';
        item.className = 'list-group-item flex-container flexGap5 interactable';
        item.tabIndex = 0;
        item.innerHTML = '<i class="fa-solid fa-mobile-screen-button"></i><span>LifeLink</span>';
        item.addEventListener('click', () => openLifeLinkShell());
        menu.appendChild(item);
    };
    inject();
    const obs = new MutationObserver(inject);
    obs.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => obs.disconnect(), 15000);
}

let hostEventUnsubs = [];
let activeChatId = '';

function onGenerationFinished() {
    const ctx = getSTContext();
    const last = Array.isArray(ctx?.chat) ? ctx.chat[ctx.chat.length - 1] : null;
    if (last?.mes && !last.is_user) {
        try { applyHostedMvuOutput('', last.mes); } catch { /* ignore */ }
    }
    restoreOriginalMvuFormat('');
    onHostGenerationEnded();
    try { syncPromptInjectionToST(); } catch { /* ignore */ }
}

function bindHostEvents() {
    const ctx = getSTContext();
    const es = ctx?.eventSource;
    const et = ctx?.eventTypes || ctx?.event_types;
    activeChatId = ctx?.chatId || ctx?.getCurrentChatId?.() || '';
    const listen = (type, fn) => {
        if (!es || !type) return;
        es.on(type, fn);
        if (typeof es.off === 'function') hostEventUnsubs.push(() => { try { es.off(type, fn); } catch {} });
    };
    const chatIdOf = () => String(ctx?.chatId || ctx?.getCurrentChatId?.() || activeChatId || '');

    if (es && et) {
        listen(et.GENERATION_STARTED, () => {
            onHostGenerationStarted();
            try { suppressOriginalMvuFormat(); } catch { /* ignore */ }
            try { syncPromptInjectionToST(); } catch { /* ignore */ }
        });
        listen(et.GENERATION_ENDED, onGenerationFinished);
        listen(et.GENERATION_STOPPED, onGenerationFinished);
        listen(et.MESSAGE_SENT, () => { onHostMessageSent(); });
        listen(et.MESSAGE_RECEIVED, () => {
            if (!getSettings().enabled) return;
            onHostMessageReceived();
            safeRerenderShell();
            updateFabBadge();
        });
        for (const key of ['MESSAGE_SWIPED', 'MESSAGE_EDITED', 'MESSAGE_DELETED', 'MESSAGE_UPDATED', 'MESSAGE_SWIPE_DELETED', 'CHAT_BRANCH_CREATED']) {
            listen(et[key], () => {
                if (!getSettings().enabled) return;
                onHostFloorMutation();
                try { onTimelineSettled(); } catch { /* ignore */ }
            });
        }
        listen(et.CHAT_CHANGED, () => {
            const prev = activeChatId;
            if (prev) {
                try { clearDynamicBook(prev); } catch {}
                try { clearInjectionSnapshotsForChat(prev); } catch {}
                try { resetMvuRuntime(prev); } catch {}
                try { resetDigestRuntime(prev); } catch {}
                try { clearEcoRuntime(prev); } catch {}
            }
            // settled 判定：chatId 连续两次采样一致且非加载态，替代硬 350ms
            let stable = 0;
            let lastId = '';
            const settle = () => {
                const nowId = chatIdOf();
                if (!nowId || nowId !== lastId) { lastId = nowId; stable = 0; }
                else stable++;
                if (stable < 2) return setTimeout(settle, 120);
                activeChatId = nowId;
                pendingResizeRerender = false;
                pendingDeferredRerender = false;
                triggerSessionResetHooks();
                resetSchedulerSessionTimers();
                syncContactsFromBubbleBridge();
                syncFromMvuToLifeLink();
                onTimelineSettled(nowId);
                syncPromptInjectionToST(nowId);
                renderShellContent();
                updateFabBadge();
                onHostChatChanged(nowId);
            };
            setTimeout(settle, 120);
        });
        listen(et.CHAT_DELETED, (...args) => {
            const payload = args[0];
            const cid = typeof payload === 'string' ? payload : (payload?.chatId || chatIdOf());
            if (!cid) return;
            try { clearDynamicBook(cid); } catch {}
            try { clearInjectionSnapshotsForChat(cid); } catch {}
            try { resetMvuRuntime(cid); } catch {}
            try { resetDigestRuntime(cid); } catch {}
            try { clearEcoRuntime(cid); } catch {}
            clearTimelineState(cid);
            if (cid === activeChatId) activeChatId = '';
        });
    }
    syncVisibilityHandler = () => {
        if (typeof document === 'undefined' || document.hidden) return;
        if (!getSettings().enabled) return;
        onVisibilityChange();
        refreshSyncPanel();
    };
    document.addEventListener('visibilitychange', syncVisibilityHandler);
    // 刷新 / 关闭页面时立即关闭闸门：避免卸载中断扫描的失败处理把排队动作放出去
    const onUnloading = () => { try { setHostUnloading(true); } catch { /* ignore */ } };
    const onPageShow = () => { try { setHostUnloading(false); } catch { /* ignore */ } };
    window.addEventListener('beforeunload', onUnloading);
    window.addEventListener('pagehide', onUnloading);
    window.addEventListener('pageshow', onPageShow);
    syncUnloadHandlers = { onUnloading, onPageShow };

    const bindBridgeSub = () => {
        if (bridgeUnsub || typeof window === 'undefined') return;
        const b = window.STBubbleSkinBridge;
        if (b && typeof b.subscribe === 'function') {
            bridgeUnsub = b.subscribe((ev) => {
                const t = ev?.type || '';
                if (t === 'theme_changed') {
                    syncLifeLinkThemeNow();
                } else if (t === 'profiles_updated' || t === 'character_info_updated' || t === 'settings_imported' || t === 'palettes_changed') {
                    syncContactsFromBubbleBridge();
                    syncLifeLinkThemeNow();
                    safeRerenderShell();
                }
            });
        }
    };
    bindBridgeSub();
    bridgeReadyHandler = () => {
        bindBridgeSub();
        syncContactsFromBubbleBridge();
        syncLifeLinkThemeNow();
        safeRerenderShell();
    };
    window.addEventListener('stbs:bridge-ready', bridgeReadyHandler);
    // 单装或宿主切日夜时实时同步悬浮球与已打开外壳的主题
    let themeSyncTimer = null;
    const onHostThemeMutate = () => {
        if (document.hidden || themeSyncTimer) return;
        themeSyncTimer = setTimeout(() => { themeSyncTimer = null; syncLifeLinkThemeNow(); }, 220);
    };
    if (window.matchMedia) {
        hostThemeMq = window.matchMedia('(prefers-color-scheme: dark)');
        hostThemeMqHandler = onHostThemeMutate;
        hostThemeMq.addEventListener('change', hostThemeMqHandler);
    }
    if (typeof MutationObserver !== 'undefined' && document.body) {
        hostThemeObs = new MutationObserver(onHostThemeMutate);
        // 只观察根节点的主题属性，避免酒馆聊天流 class/style 变化触发全子树 MutationRecord 风暴
        hostThemeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
        hostThemeObs.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    }
    window.addEventListener('resize', handleViewportResize);
    document.addEventListener('focusout', handleFocusOut);
}

function bootstrap() {
    if (typeof window !== 'undefined' && typeof window.__llCleanup === 'function') {
        try { window.__llCleanup(); } catch { /* ignore */ }
    }
    if (initialized) return;
    initialized = true;
    try {
        ensureFreshStylesheet();
        getSettings();
        setInjectionDelegate(applyDynamicBook);
        hostEventUnsubs.push(installMvuReconcileHook());
        hostEventUnsubs.push(subscribeEcoEvents(() => { safeRerenderShell(); updateFabBadge(); }));
        mountLifeLinkFab();
        mountWandMenuEntry();
        installLifeLinkBridge();
        installWorldPreviewBanner();
        syncContactsFromBubbleBridge();
        syncFromMvuToLifeLink();
        syncPromptInjectionToST();
        bindHostEvents();
        configureSyncHooks({
            notify: (payload) => { try { showPhoneBanner(payload); } catch { /* ignore */ } },
            refresh: () => { safeRerenderShell(); updateFabBadge(); },
            onDrained: () => {
                try { updateFabBadge(); } catch { /* ignore */ }
                try { refreshSyncPanel(); } catch { /* ignore */ }
                try { triggerStoryDrivenProactive().catch(() => {}); } catch { /* ignore */ }
            },
        });
        setGateUiHooks({
            refresh: () => { safeRerenderShell(); updateFabBadge(); },
            notify: (title, body, app) => { try { showPhoneBanner({ title, body, app: app === 'sync' ? 'wechat' : (app || 'wechat') }); } catch { /* ignore */ } },
        });
        mountSyncPanel();
        startProactiveScheduler({ onPush: showPhoneBanner, onRerender: safeRerenderShell });
        // 刷新 / 重开后队列从 chat + ledger 重建，不重复扫已确认楼
        setTimeout(() => { try { onHostChatChanged(); } catch { /* ignore */ } }, 200);
        if (typeof window !== 'undefined') {
            window.__llCleanup = () => {
                try { bridgeUnsub?.(); } catch {}
                try { hostThemeObs?.disconnect(); } catch {}
                try { hostThemeMq?.removeEventListener('change', hostThemeMqHandler); } catch {}
                if (bridgeReadyHandler) window.removeEventListener('stbs:bridge-ready', bridgeReadyHandler);
                window.removeEventListener('resize', handleViewportResize);
                document.removeEventListener('focusout', handleFocusOut);
                if (syncVisibilityHandler) document.removeEventListener('visibilitychange', syncVisibilityHandler);
                syncVisibilityHandler = null;
                if (syncUnloadHandlers) {
                    window.removeEventListener('beforeunload', syncUnloadHandlers.onUnloading);
                    window.removeEventListener('pagehide', syncUnloadHandlers.onUnloading);
                    window.removeEventListener('pageshow', syncUnloadHandlers.onPageShow);
                    syncUnloadHandlers = null;
                }
                for (const unsub of hostEventUnsubs) { try { unsub?.(); } catch {} }
                hostEventUnsubs = [];
                try { resetAllDynamicBookRuntimes(); } catch {}
                try { resetInjectionSnapshots(); } catch {}
                try { resetAllDigestRuntimes(); } catch {}
                try { setHostUnloading(false); } catch { /* ignore */ }
                try { unmountSyncPanel(); } catch { /* ignore */ }
                initialized = false;
            };
        }
        // 兜底重试：防止 BubbleSkin 异步加载晚于 LifeLink 导致首次桥接角色未同步
        setTimeout(() => { if (syncContactsFromBubbleBridge() > 0) safeRerenderShell(); }, 700);
        setTimeout(() => { if (syncContactsFromBubbleBridge() > 0) safeRerenderShell(); }, 2200);
        console.log(MODULE_TAG, `已就绪 (v${ASSET_VERSION})`);
    } catch (err) {
        console.error(MODULE_TAG, '初始化失败:', err);
        try { globalThis.toastr?.error?.(`初始化失败：${err?.message || err}`, 'LifeLink'); } catch {}
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
} else {
    bootstrap();
}
