/**
 * ST-LifeLink · 主题与酒馆皮肤联动引擎（与 ST-BubbleSkin 视觉基因完全统一）
 * - panelSkinMode = 'host'：优先继承 ST-BubbleSkin 采样的酒馆皮肤变量与壁纸；独立运行时自采样宿主样式
 * - panelSkinMode = 'builtin'：使用内置 Apple 深空灰 / 浅雪白磨砂玻璃皮肤
 * - themeMode = 'auto' | 'dark' | 'light'：与顶部日夜/自动开关实时联动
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
    const m = getSettings().themeMode || 'auto';
    if (m === 'light' || m === 'dark') return m;
    return detectHostDarkLight();
}

export function applyLifeLinkTheme(overlayEl, fabEl) {
    if (typeof document === 'undefined') return;
    const s = getSettings();
    const effMode = getEffectiveThemeMode();
    const isLight = effMode === 'light';
    const useHost = (s.panelSkinMode || 'host') !== 'builtin';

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

    // 同步宿主壁纸（供 iOS / iPadOS / macOS 桌面背景自然融入当前酒馆主题）
    const b = getBubbleBridge();
    const surf = b?.getThemeState?.()?.hostSurface || null;
    if (surf?.wallImage) {
        shell.style.setProperty('--ll-wall-img', surf.wallImage);
    } else if (typeof getComputedStyle === 'function') {
        const bg1 = document.getElementById('bg1');
        const wall = bg1 ? getComputedStyle(bg1).backgroundImage : '';
        if (wall && wall !== 'none') shell.style.setProperty('--ll-wall-img', wall);
    }
}
