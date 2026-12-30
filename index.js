/**
 * ST-LifeLink · SillyTavern / Luker 独立联动生活系统扩展主入口
 */

import { getSTContext } from './src/utils.js';
import { getSettings } from './src/settings.js';
import { syncContactsFromBubbleBridge } from './src/storage.js';
import { syncFromMvuToLifeLink } from './src/mvu-sync.js';
import { syncPromptInjectionToST, markPendingEventsSynced, scanStoryFloorAndSync } from './src/story-sync.js';
import { mountLifeLinkFab, openLifeLinkShell, renderShellContent, showPhoneBanner, updateFabBadge } from './src/ui-shell.js';
import { installLifeLinkBridge } from './src/lifelink-bridge.js';

const MODULE_TAG = '[ST-LifeLink]';
const ASSET_VERSION = '2.1.0';
let initialized = false;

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
    if (!es || !et) return;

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
                        .then(() => { renderShellContent(); updateFabBadge(); })
                        .catch(() => {});
                } else {
                    renderShellContent();
                }
            }, 600);
        });
    }
    if (et.CHAT_CHANGED) {
        es.on(et.CHAT_CHANGED, () => {
            setTimeout(() => {
                syncContactsFromBubbleBridge();
                syncFromMvuToLifeLink();
                syncPromptInjectionToST();
                renderShellContent();
                updateFabBadge();
            }, 350);
        });
    }

    window.addEventListener('stbs:bridge-ready', () => {
        syncContactsFromBubbleBridge();
        renderShellContent();
    });
    window.addEventListener('resize', () => renderShellContent());
}

function bootstrap() {
    if (initialized) return;
    initialized = true;
    try {
        getSettings();
        mountLifeLinkFab();
        mountWandMenuEntry();
        installLifeLinkBridge();
        syncContactsFromBubbleBridge();
        syncFromMvuToLifeLink();
        syncPromptInjectionToST();
        bindHostEvents();
        console.log(MODULE_TAG, `已就绪 (v${ASSET_VERSION})`);
    } catch (err) {
        console.error(MODULE_TAG, '初始化失败:', err);
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
} else {
    bootstrap();
}
