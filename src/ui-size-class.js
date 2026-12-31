/**
 * ST-LifeLink · 容器尺寸分级（Apple HIG Layout：按可用空间的 size class 排版，不按设备类型或方向）
 * - 横轴 h / 纵轴 v 各分 compact / regular
 * - 只观测实际容器尺寸，分屏两格各自独立判定
 * - 跨档时回调一次，供 App 切换紧凑布局；同档内尺寸变化不触发重渲染
 */

const SIZE_OBSERVERS = new WeakMap();

export const COMPACT_W = 480;
export const COMPACT_H = 400;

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
    if (el?.setAttribute) {
        el.setAttribute('data-h', cls.h);
        el.setAttribute('data-v', cls.v);
    }
    return cls;
}

/**
 * 观测单个容器，尺寸分级变化时写 data-h / data-v 并回调
 * 重复调用会替换该容器上的旧 observer，避免叠加
 */
export function observeSizeClass(el, onChange, { compactW = COMPACT_W, compactH = COMPACT_H } = {}) {
    if (!el || typeof ResizeObserver === 'undefined') return null;
    const prev = SIZE_OBSERVERS.get(el);
    if (prev) { prev.disconnect(); SIZE_OBSERVERS.delete(el); }
    let last = `${el.getAttribute('data-h') || ''}:${el.getAttribute('data-v') || ''}`;
    const cur = applySizeClass(el, { compactW, compactH });
    last = `${cur.h}:${cur.v}`;
    const ro = new ResizeObserver(() => {
        const next = applySizeClass(el, { compactW, compactH });
        const key = `${next.h}:${next.v}`;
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
