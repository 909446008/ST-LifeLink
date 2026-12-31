/**
 * ST-LifeLink · SillyTavern / Luker 独立联动生活系统扩展主入口
 */

import { getSTContext } from './src/utils.js';
import { getSettings } from './src/settings.js';
import { syncContactsFromBubbleBridge, triggerSessionResetHooks } from './src/storage.js';
import { syncFromMvuToLifeLink } from './src/mvu-sync.js';
import { syncPromptInjectionToST, markPendingEventsSynced, scanStoryFloorAndSync } from './src/story-sync.js';
import { mountLifeLinkFab, openLifeLinkShell, renderShellContent, showPhoneBanner, updateFabBadge, syncLifeLinkThemeNow } from './src/ui-shell.js';
import { installLifeLinkBridge } from './src/lifelink-bridge.js';
import { startProactiveScheduler, triggerStoryDrivenProactive, resetSchedulerSessionTimers } from './src/proactive-scheduler.js';

const MODULE_TAG = '[ST-LifeLink]';
const ASSET_VERSION = '2.6.2';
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

function safeRerenderShell() {
    if (!document.getElementById('ll-overlay')) return;
    if (isLifeLinkInputFocused()) {
        pendingDeferredRerender = true;
        updateFabBadge();
        return;
    }
    renderShellContent();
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

function bindHostEvents() {
    const ctx = getSTContext();
    const es = ctx?.eventSource;
    const et = ctx?.eventTypes || ctx?.event_types;

    if (es && et) {
        if (et.GENERATION_STARTED) {
            es.on(et.GENERATION_STARTED, () => {
                syncPromptInjectionToST();
            });
        }
        if (et.MESSAGE_RECEIVED) {
            es.on(et.MESSAGE_RECEIVED, () => {
                markPendingEventsSynced();
                if (!getSettings().enabled) return;
                setTimeout(() => {
                    syncFromMvuToLifeLink();
                    if (getSettings().autoSyncFromStory) {
                        scanStoryFloorAndSync({ onNotify: showPhoneBanner })
                            .then(() => { safeRerenderShell(); updateFabBadge(); return triggerStoryDrivenProactive(); })
                            .catch(() => {});
                    } else {
                        safeRerenderShell();
                        triggerStoryDrivenProactive().catch(() => {});
                    }
                }, 600);
            });
        }
        if (et.CHAT_CHANGED) {
            es.on(et.CHAT_CHANGED, () => {
                setTimeout(() => {
                    pendingResizeRerender = false;
                    pendingDeferredRerender = false;
                    triggerSessionResetHooks();
                    resetSchedulerSessionTimers();
                    syncContactsFromBubbleBridge();
                    syncFromMvuToLifeLink();
                    syncPromptInjectionToST();
                    renderShellContent();
                    updateFabBadge();
                }, 350);
            });
        }
    }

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
        hostThemeObs.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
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
        mountLifeLinkFab();
        mountWandMenuEntry();
        installLifeLinkBridge();
        syncContactsFromBubbleBridge();
        syncFromMvuToLifeLink();
        syncPromptInjectionToST();
        bindHostEvents();
        startProactiveScheduler({ onPush: showPhoneBanner, onRerender: safeRerenderShell });
        if (typeof window !== 'undefined') {
            window.__llCleanup = () => {
                try { bridgeUnsub?.(); } catch {}
                bridgeUnsub = null;
                try { hostThemeObs?.disconnect(); } catch {}
                try { hostThemeMq?.removeEventListener('change', hostThemeMqHandler); } catch {}
                if (bridgeReadyHandler) window.removeEventListener('stbs:bridge-ready', bridgeReadyHandler);
                window.removeEventListener('resize', handleViewportResize);
                document.removeEventListener('focusout', handleFocusOut);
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
