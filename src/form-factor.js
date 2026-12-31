/**
 * ST-BubbleSkin · 形态判定常量与纯函数（P4a，D27 三轴 + 容器档位）
 * 零依赖 ES module；LifeLink 发布时拷贝同版并校对 FF_VERSION。
 * - 版型轴：classifyWidth(containerWidth)
 * - 交互轴：isCoarsePointer()
 * - 设备上限轴：detectDeviceClass()（只封顶不上抬）
 * - 单窗排版轴：FF_BREAKPOINTS.narrowWindow（窄窗折单栏）
 */

export const FF_VERSION = '1.0.0';

export const FF_BREAKPOINTS = Object.freeze({
    phone: 760,
    desktop: 1080,
    narrowWindow: 560,
    quickSheet: 640,
});

const TIER_RANK = { phone: 0, tablet: 1, desktop: 2 };
const TIER_NAMES = ['phone', 'tablet', 'desktop'];

/**
 * 容器宽度 → 版型档位：<760 phone；<1080 tablet；否则 desktop；非有限数按 desktop。
 */
export function classifyWidth(width) {
    if (typeof width !== 'number' && typeof width !== 'string') return 'desktop';
    if (typeof width === 'string' && width.trim() === '') return 'desktop';
    const w = Number(width);
    if (!Number.isFinite(w)) return 'desktop';
    if (w < FF_BREAKPOINTS.phone) return 'phone';
    if (w < FF_BREAKPOINTS.desktop) return 'tablet';
    return 'desktop';
}

/**
 * 指针能力轴：主指针是否粗指针（触控）。
 */
export function isCoarsePointer(win = window) {
    if (!win || typeof win.matchMedia !== 'function') return false;
    try {
        return Boolean(win.matchMedia('(pointer: coarse)')?.matches);
    } catch {
        return false;
    }
}

/**
 * 设备上限档：UA / UA-CH + maxTouchPoints + 指针 + 屏幕短边。
 * - iPadOS 伪装 Macintosh 且 maxTouchPoints>1 判 tablet
 * - Windows 触屏笔记本判 desktop
 * - 手机 UA / 屏幕短边判 phone
 * - 只作上限，不上抬
 */
export function detectDeviceClass(win = window) {
    if (!win) return 'desktop';
    const nav = win.navigator || {};
    const ua = String(nav.userAgent || '');
    const platform = String(nav.platform || '');
    const uad = nav.userAgentData || {};
    const uadPlatform = String(uad.platform || '');
    const uadMobile = uad.mobile === true;
    const maxTouchPoints = Number(nav.maxTouchPoints) || 0;
    const coarse = isCoarsePointer(win);
    const screenW = Number(win.screen?.width) || 0;
    const screenH = Number(win.screen?.height) || 0;
    const shortSide = screenW > 0 && screenH > 0 ? Math.min(screenW, screenH) : 0;

    // iPadOS 13+ 桌面版 UA 伪装 Macintosh，靠触控点数识别
    if ((/Macintosh/i.test(ua) || /macOS|MacIntel/i.test(uadPlatform + ' ' + platform))
        && maxTouchPoints > 1 && !/Windows/i.test(ua)) {
        return 'tablet';
    }
    // 手机
    if (uadMobile) return 'phone';
    if (/iPhone|iPod|Windows Phone|IEMobile|Opera Mini|BlackBerry/i.test(ua)) return 'phone';
    if (/Android/i.test(ua) && /Mobile/i.test(ua)) return 'phone';
    // 平板
    if (/iPad/i.test(ua)) return 'tablet';
    if (/Android/i.test(ua)) return 'tablet';
    if (/Tablet|PlayBook|Silk|Kindle/i.test(ua) && !/Mobile/i.test(ua)) return 'tablet';
    // Windows 桌面（含触屏笔记本）
    if (/Windows NT|Win64|WOW64|Win32/i.test(ua) || /Windows/i.test(uadPlatform)) return 'desktop';
    // 短边兜底
    if (shortSide > 0 && shortSide <= 480) return 'phone';
    if (shortSide > 0 && shortSide <= 900 && (maxTouchPoints > 0 || coarse)) return 'tablet';
    return 'desktop';
}

/**
 * 三轴合并：tier = min(deviceClass, containerClass)，设备档只封顶不上抬。
 * 返回 { deviceClass, containerClass, tier, pointer, narrow }
 */
export function resolveFormFactor({ deviceClass, containerWidth } = {}) {
    const dev = Object.prototype.hasOwnProperty.call(TIER_RANK, deviceClass) ? deviceClass : 'desktop';
    const containerClass = classifyWidth(containerWidth);
    const tier = TIER_RANK[dev] <= TIER_RANK[containerClass] ? dev : containerClass;
    const pointer = isCoarsePointer(typeof window !== 'undefined' ? window : null) ? 'coarse' : 'fine';
    const narrow = Number(containerWidth) < FF_BREAKPOINTS.narrowWindow;
    return { deviceClass: dev, containerClass, tier, pointer, narrow };
}

/**
 * 容器宽度观测：ResizeObserver + 初始回调 + 节流（防抖）；不可用时降级为 window resize。
 * 返回 { disconnect(), getWidth() }
 */
export function observeContainer(el, cb, { debounceMs = 80 } = {}) {
    const getWidth = () => {
        if (!el) return 0;
        const w = Number(el.clientWidth);
        if (Number.isFinite(w) && w > 0) return w;
        try { return Math.round(el.getBoundingClientRect?.().width || 0); } catch { return 0; }
    };
    if (!el || typeof cb !== 'function') {
        return { disconnect() {}, getWidth };
    }
    const wait = Number.isFinite(debounceMs) ? Math.max(0, debounceMs) : 80;
    let timer = null;
    let last = null;
    let disconnected = false;
    const emit = () => {
        if (disconnected) return;
        const w = getWidth();
        if (w === last) return;
        last = w;
        try { cb(w); } catch { /* ignore */ }
    };
    const schedule = () => {
        if (disconnected) return;
        if (timer != null) clearTimeout(timer);
        timer = setTimeout(() => { timer = null; emit(); }, wait);
    };
    const ownerWin = (el.ownerDocument && el.ownerDocument.defaultView) || (typeof window !== 'undefined' ? window : null);
    const ROCtor = (ownerWin && ownerWin.ResizeObserver) || (typeof ResizeObserver !== 'undefined' ? ResizeObserver : null);
    let ro = null;
    let fallbackWin = null;
    let onResize = null;
    if (ROCtor) {
        try {
            ro = new ROCtor(() => schedule());
            ro.observe(el);
        } catch {
            ro = null;
        }
    }
    if (!ro) {
        fallbackWin = ownerWin;
        if (fallbackWin && typeof fallbackWin.addEventListener === 'function') {
            onResize = () => schedule();
            fallbackWin.addEventListener('resize', onResize);
        }
    }
    // 初始回调
    emit();
    return {
        disconnect() {
            disconnected = true;
            if (timer != null) { clearTimeout(timer); timer = null; }
            try { ro && ro.disconnect(); } catch { /* ignore */ }
            if (fallbackWin && onResize) {
                try { fallbackWin.removeEventListener('resize', onResize); } catch { /* ignore */ }
            }
            ro = null;
            fallbackWin = null;
            onResize = null;
        },
        getWidth,
    };
}

/**
 * 把共享契约挂到 target.STFormFactor（冻结），并派发 'st-formfactor:ready'。
 */
export function installSharedFormFactor(target = window) {
    if (!target) return null;
    const api = Object.freeze({
        version: FF_VERSION,
        breakpoints: FF_BREAKPOINTS,
        classifyWidth,
        detectDeviceClass,
        isCoarsePointer,
        resolveFormFactor,
        observeContainer,
    });
    try { target.STFormFactor = api; } catch { /* ignore */ }
    if (typeof target.dispatchEvent === 'function') {
        try {
            const EventCtor = typeof target.Event === 'function' ? target.Event : (typeof Event === 'function' ? Event : null);
            const ev = EventCtor ? new EventCtor('st-formfactor:ready') : { type: 'st-formfactor:ready' };
            target.dispatchEvent(ev);
        } catch { /* ignore */ }
    }
    return api;
}

/**
 * 读取共享契约：仅当 target.STFormFactor.version 与 FF_VERSION 完全一致才返回，否则 null。
 */
export function readSharedFormFactor(target = window) {
    if (!target) return null;
    const shared = target.STFormFactor;
    if (!shared || typeof shared !== 'object') return null;
    if (shared.version !== FF_VERSION) return null;
    return shared;
}

// BubbleSkin 先加载即挂 window.STFormFactor（LifeLink 只读）
if (typeof window !== 'undefined') {
    try { installSharedFormFactor(window); } catch { /* ignore */ }
}
