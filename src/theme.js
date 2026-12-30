/**
 * ST-LifeLink · 主题与酒馆皮肤联动引擎（保证手动日夜 100% 生效，不被宿主皮肤压死）
 */

import { getSettings } from './settings.js';
import { getBubbleBridge } from './bridge-client.js';

export function detectHostDarkLight() {
    const b = getBubbleBridge();
    if (b && typeof b.getThemeState === 'function') {
        try { return b.getThemeState()?.effMode || 'dark'; } catch { /* ignore */ }
    }
    if (typeof document === 'undefined') return 'dark';
    if (document.documentElement.classList.contains('stbs-ui-theme-light')) return 'light';
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches) return 'light';
    return 'dark';
}

export function getEffectiveThemeMode() {
    const s = getSettings();
    const b = getBubbleBridge();
    if (b && typeof b.getThemeState === 'function' && s.followBubbleTheme !== false) {
        try {
            const st = b.getThemeState();
            if (st?.effMode === 'light' || st?.effMode === 'dark') return st.effMode;
        } catch { /* ignore */ }
    }
    const m = s.themeMode || 'auto';
    if (m === 'light' || m === 'dark') return m;
    return detectHostDarkLight();
}

export function applyLifeLinkTheme(overlayEl, fabEl) {
    if (typeof document === 'undefined') return;
    const s = getSettings();
    const b = getBubbleBridge();
    const followBs = Boolean(b && typeof b.getThemeState === 'function' && s.followBubbleTheme !== false);
    const bsState = followBs ? (() => { try { return b.getThemeState(); } catch { return null; } })() : null;
    const hostMode = detectHostDarkLight();
    const effMode = getEffectiveThemeMode();
    const isLight = effMode === 'light';
    const skinPref = bsState?.panelSkinMode || s.panelSkinMode || 'host';
    // 仅当选择「跟随酒馆」且当前明暗极性与宿主一致时继承宿主面板变量；手动切换反极性时切至清晰明/暗皮肤确保立竿见影
    const useHost = skinPref !== 'builtin' && effMode === hostMode;

    const targets = [overlayEl, fabEl, document.getElementById('ll-banner')].filter(Boolean);
    targets.forEach((el) => {
        el.classList.toggle('is-light', isLight);
        el.classList.toggle('is-host-skin', useHost);
    });

    if (!overlayEl) return;
    const shell = overlayEl.querySelector('.ll-shell');
    if (!shell) return;

    shell.style.removeProperty('--ll-wall-img');
    if (!useHost) return;

    const surf = b?.getThemeState?.()?.hostSurface || null;
    if (surf?.wallImage) {
        shell.style.setProperty('--ll-wall-img', surf.wallImage);
    } else if (typeof getComputedStyle === 'function') {
        const bg1 = document.getElementById('bg1');
        const wall = bg1 ? getComputedStyle(bg1).backgroundImage : '';
        if (wall && wall !== 'none') shell.style.setProperty('--ll-wall-img', wall);
    }
}
