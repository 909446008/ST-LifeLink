/**
 * ST-LifeLink · 容器尺寸分级（Apple HIG Layout：按可用空间的 size class 排版，不按设备类型或方向）
 * - 横轴 h / 纵轴 v 各分 compact / regular
 * - 只观测实际容器尺寸，分屏两格各自独立判定
 * - 跨档时回调一次，供 App 切换紧凑布局；同档内尺寸变化不触发重渲染
 */

import { FF_BREAKPOINTS, classifyWidth } from './form-factor.js';

const SIZE_OBSERVERS = new WeakMap();

export const COMPACT_W = 480;
export const COMPACT_H = 400;

/**
 * P4c 列表型 App 双栏断点（三端统一，阈值取 form-factor 母版）：
 * - 容器宽 < 760：单列栈（手机一律单列）
 * - 760 ≤ 容器宽 < 1080：左列表 + 右详情（双栏）
 * - ≥ 1080：电脑端侧边栏 / 多列（可三栏）
 */
export const LIST_BREAKPOINTS = Object.freeze({
    dual: FF_BREAKPOINTS.phone,
    multi: FF_BREAKPOINTS.desktop,
});

export function listLayoutMode(width) {
    const w = Number(width);
    if (!Number.isFinite(w) || w <= 0) return 'stack';
    if (w < LIST_BREAKPOINTS.dual) return 'stack';
    if (w < LIST_BREAKPOINTS.multi) return 'dual';
    return 'multi';
}

/** 量容器自身宽度：优先 clientWidth；不可用时退到最近壳层 / 视口 */
export function measurePaneWidth(el) {
    if (!el) return 0;
    const own = Number(el.clientWidth) || 0;
    if (own > 0) return own;
    const pane = el.closest?.('.ll-ipad-pane, .ll-mac-wbody, .ll-single-body');
    const pw = Number(pane?.clientWidth) || 0;
    if (pw > 0) return pw;
    const ov = el.closest?.('#ll-overlay');
    const ow = Number(ov?.clientWidth) || 0;
    if (ow > 0) return ow;
    return typeof window !== 'undefined' ? (Number(window.innerWidth) || 0) : 0;
}

/**
 * 列表型 App 当前容器应使用的布局：stack 单列 / dual 双栏 / multi 多列。
 * 手机壳内一律 stack（即使桌面预览把壳拉宽）。
 */
export function getListLayout(el) {
    const width = measurePaneWidth(el);
    let mode = listLayoutMode(width);
    const overlay = el?.closest?.('#ll-overlay') || null;
    if (overlay && overlay.classList.contains('ll-mode-phone')) mode = 'stack';
    return {
        width,
        mode,
        stacked: mode === 'stack',
        dual: mode !== 'stack',
        multi: mode === 'multi',
    };
}

/**
 * App 级三端分档（desktop / tablet / phone）：按 App 自身容器宽度判档，不读壳级 ll-mode-*。
 * - 桌面多窗口下 App 窗口宽度独立于壳，窗口缩窄必须跟随降档（否则三栏挤爆）
 * - measurePaneWidth 已兜底 .ll-mac-wbody / .ll-ipad-pane / overlay
 * - 壳级档位作封顶：壳已是 phone 时 App 不上抬 desktop；壳 tablet 时 App 最多 tablet
 */
export function appFormFactorOf(root) {
    const el = root instanceof Element ? root : null;
    const width = measurePaneWidth(el);
    let tier = classifyWidth(width);
    const overlay = el?.closest?.('#ll-overlay');
    if (overlay) {
        if (overlay.classList.contains('ll-mode-phone')) tier = 'phone';
        else if (overlay.classList.contains('ll-mode-tablet') && tier === 'desktop') tier = 'tablet';
    }
    return tier;
}

export function readSizeClass(el, { compactW = COMPACT_W, compactH = COMPACT_H } = {}) {
    if (!el) return { h: 'regular', v: 'regular' };
    const w = Number(el.clientWidth) || 0;
    const h = Number(el.clientHeight) || 0;
    return {
        h: w > 0 && w < compactW ? 'compact' : 'regular',
        v: h > 0 && h < compactH ? 'compact' : 'regular',
    };
}

export function getPaneSizeClass(el, { compactW = COMPACT_W, compactH = COMPACT_H } = {}) {
    const pane = el?.closest?.('.ll-ipad-pane, .ll-mac-wbody, .ll-single-body') || el;
    const attrH = pane?.getAttribute?.('data-h');
    const attrV = pane?.getAttribute?.('data-v');
    if (attrH === 'compact' || attrH === 'regular') {
        return { h: attrH, v: attrV === 'compact' || attrV === 'regular' ? attrV : readSizeClass(pane, { compactW, compactH }).v };
    }
    return readSizeClass(pane || el, { compactW, compactH });
}

export function applySizeClass(el, { compactW = COMPACT_W, compactH = COMPACT_H } = {}) {
    const cls = readSizeClass(el, { compactW, compactH });
    const listLayout = getListLayout(el).mode;
    if (el?.setAttribute) {
        el.setAttribute('data-h', cls.h);
        el.setAttribute('data-v', cls.v);
        el.setAttribute('data-list-layout', listLayout);
    }
    return { ...cls, listLayout };
}

/**
 * 观测单个容器，尺寸分级变化时写 data-h / data-v 并回调
 * 重复调用会替换该容器上的旧 observer，避免叠加
 */
export function observeSizeClass(el, onChange, { compactW = COMPACT_W, compactH = COMPACT_H } = {}) {
    if (!el || typeof ResizeObserver === 'undefined') return null;
    const prev = SIZE_OBSERVERS.get(el);
    if (prev) { prev.disconnect(); SIZE_OBSERVERS.delete(el); }
    let last = `${el.getAttribute('data-h') || ''}:${el.getAttribute('data-v') || ''}:${el.getAttribute('data-list-layout') || ''}`;
    const cur = applySizeClass(el, { compactW, compactH });
    last = `${cur.h}:${cur.v}:${cur.listLayout}`;
    const ro = new ResizeObserver(() => {
        const next = applySizeClass(el, { compactW, compactH });
        const key = `${next.h}:${next.v}:${next.listLayout}`;
        if (key === last) return;
        last = key;
        try { onChange?.(next); } catch { /* ignore */ }
    });
    ro.observe(el);
    SIZE_OBSERVERS.set(el, ro);
    return ro;
}

export function disconnectSizeClass(el) {
    const prev = SIZE_OBSERVERS.get(el);
    if (prev) { prev.disconnect(); SIZE_OBSERVERS.delete(el); }
}
