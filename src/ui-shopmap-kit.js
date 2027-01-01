/**
 * ST-LifeLink · 淘宝 / 闲鱼 / 钱包 / 地图四 App 的 HIG 专属样式与图标补齐
 * 共用 ui-hig-kit.js 的 .ll-hig-* 语义命名空间与 CSS 变量；
 * 本文件只注入 .ll-cn-* 专属样式，不修改共享工具箱或 style.css。
 */

import { higIcon } from './ui-hig-kit.js';
import { svgIcon } from './ui-icons.js';

const STYLE_ID = 'll-shopmap-kit-style';

const EXTRA_PATHS = {
    bag: '<path d="M5 8h14l-1 12H6L5 8Z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/>',
    cart: '<circle cx="9" cy="19" r="1.4"/><circle cx="18" cy="19" r="1.4"/><path d="M3 4h2.2l2.3 11h11l2-8H6"/>',
    tag: '<path d="M3.5 11.5 11.5 3.5H20v8.5l-8 8-8.5-8.5Z"/><circle cx="16" cy="8" r="1.2" fill="currentColor" stroke="none"/>',
    creditcard: '<rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="M3 10h18M6.5 14.5h4"/>',
    ticket: '<path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v2a2.5 2.5 0 0 0 0 5v2a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5v-2a2.5 2.5 0 0 0 0-5v-2Z"/>',
    map: '<path d="m3.5 6.5 5.5-2 6 2 5.5-2v13l-5.5 2-6-2-5.5 2v-13Z"/><path d="M9 4.5v13M15 6.5v13"/>',
    pin: '<path d="M12 21s6.5-6 6.5-11a6.5 6.5 0 1 0-13 0C5.5 15 12 21 12 21Z"/><circle cx="12" cy="10" r="2.3"/>',
    heart: '<path d="M12 20s-7.5-4.8-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.2 12 20 12 20Z"/>',
    sliders: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
    shuffle: '<path d="M4 7h3l9 10h4M4 17h3l3-3.3M15.5 9.8 17 7h3M17 4l3 3-3 3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    chevLeft: '<path d="m15 6-6 6 6 6"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    squarePencil: '<path d="M12 4H6.5A2.5 2.5 0 0 0 4 6.5v11A2.5 2.5 0 0 0 6.5 20h11a2.5 2.5 0 0 0 2.5-2.5V12"/><path d="m16.4 4.4 3.2 3.2-8 8-3.8.6.6-3.8 8-8Z"/>',
    folder: '<path d="M3.5 7.5A2 2 0 0 1 5.5 5.5h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-10Z"/>',
    arrowLeftRight: '<path d="M4 8h15m0 0-3-3m3 3-3 3M20 16H5m0 0 3-3m-3 3 3 3"/>',
    doc: '<path d="M6.5 3.5h8l4 4V20a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"/><path d="M14 3.5V8h4.5M9 12h6M9 15.5h6"/>',
};

export function cnIcon(name, size = 17) {
    const body = EXTRA_PATHS[name];
    if (body) {
        return `<svg class="ll-hig-ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
    }
    return higIcon(name, size) || svgIcon(name, size);
}

export function installShopMapStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = `
/* 三端主体：与日历 / 备忘录同一 .ll-cn-body 骨架 */
#ll-overlay .ll-cn-app .ll-cn-body { flex: 1 1 auto; min-height: 0; min-width: 0; display: flex; align-items: stretch; }
#ll-overlay .ll-cn-app .ll-cn-sidebar { --ll-hig-rail-w: 208px; width: var(--ll-hig-rail-w); flex: 0 0 var(--ll-hig-rail-w); align-items: stretch; padding: 10px 8px; }
#ll-overlay .ll-cn-app[data-hig="tablet"] .ll-cn-sidebar { --ll-hig-rail-w: 176px; }
#ll-overlay .ll-cn-app[data-hig="tablet"] .ll-hig-inspector { display: none !important; }
#ll-overlay .ll-cn-app .ll-cn-sidebar .ll-hig-rail-btn { width: 100%; min-height: 40px; flex-direction: row; justify-content: flex-start; gap: 9px; padding: 0 10px; font-size: 12.5px; border-radius: 8px; }
#ll-overlay .ll-cn-app .ll-cn-sidebar .ll-hig-rail-btn.is-on::before { left: 0; top: 8px; bottom: 8px; }
#ll-overlay .ll-cn-app .ll-cn-sidebar .ll-hig-rail-badge { top: 6px; right: 8px; }
#ll-overlay .ll-cn-app .ll-cn-side-foot { margin-top: auto; padding-top: 10px; border-top: 1px solid var(--ll-border-soft); display: flex; flex-direction: column; gap: 6px; }
#ll-overlay .ll-cn-app .ll-cn-side-foot .ll-hig-rail-btn { justify-content: center; }
#ll-overlay .ll-cn-app .ll-cn-bal { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 7px 9px; border-radius: 8px; background: var(--ll-card); font-size: 11.5px; cursor: pointer; }
#ll-overlay .ll-cn-app .ll-cn-bal b { font-size: 12.5px; font-variant-numeric: tabular-nums; }

/* 主内容区与子工具栏 */
#ll-overlay .ll-cn-app .ll-cn-main { padding: 0; }
#ll-overlay .ll-cn-app .ll-cn-subbar { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; min-height: 40px; padding: 6px 12px; border-bottom: 1px solid var(--ll-border-soft); font-size: 12px; }
#ll-overlay .ll-cn-app .ll-cn-subbar b { font-size: 13px; }
#ll-overlay .ll-cn-app .ll-cn-subbar .ll-cn-spacer { flex: 1 1 auto; }
#ll-overlay .ll-cn-app .ll-cn-scroll { flex: 1 1 auto; min-height: 0; overflow: auto; }
#ll-overlay .ll-cn-app .ll-cn-chips { display: flex; align-items: center; gap: 6px; padding: 8px 10px; overflow-x: auto; scrollbar-width: none; flex: 0 0 auto; border-bottom: 1px solid var(--ll-border-soft); }
#ll-overlay .ll-cn-app .ll-cn-chips::-webkit-scrollbar { display: none; }
#ll-overlay .ll-cn-app .ll-cn-chip { flex: 0 0 auto; border: 1px solid var(--ll-border-soft); background: var(--ll-card); color: var(--ll-muted); border-radius: 999px; padding: 6px 12px; font-size: 12px; cursor: pointer; white-space: nowrap; min-height: 32px; }
#ll-overlay .ll-cn-app .ll-cn-chip.is-on { background: var(--ll-acc-soft); border-color: var(--ll-acc); color: var(--ll-acc); font-weight: 600; }
@media (pointer: coarse) { #ll-overlay .ll-cn-app .ll-cn-chip { min-height: 40px; } }

/* 商品 / 闲置网格与卡片（悬停快捷加购，右键上下文菜单） */
#ll-overlay .ll-cn-app .ll-cn-grid { flex: 1 1 auto; min-height: 0; overflow-y: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(178px, 1fr)); gap: 12px; padding: 14px; align-content: start; }
#ll-overlay .ll-cn-app[data-hig="phone"] .ll-cn-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; padding: 10px; }
#ll-overlay .ll-cn-app .ll-cn-card { position: relative; border: 1px solid var(--ll-border-soft); border-radius: 12px; background: var(--ll-card); overflow: hidden; display: flex; flex-direction: column; cursor: pointer; min-width: 0; transition: border-color .14s ease, transform .14s ease; }
#ll-overlay .ll-cn-app .ll-cn-card:hover { border-color: var(--ll-acc); transform: translateY(-1px); }
#ll-overlay .ll-cn-app .ll-cn-card.is-on { border-color: var(--ll-acc); box-shadow: 0 0 0 1px var(--ll-acc-soft); }
#ll-overlay .ll-cn-app .ll-cn-thumb { aspect-ratio: 4 / 3; display: flex; align-items: center; justify-content: center; background: linear-gradient(145deg, color-mix(in srgb, var(--ll-sub) 85%, var(--ll-acc) 15%), var(--ll-sub)); color: var(--ll-muted); font-size: 26px; }
#ll-overlay .ll-cn-app .ll-cn-thumb svg { width: 30px; height: 30px; opacity: .65; }
#ll-overlay .ll-cn-app .ll-cn-card-body { padding: 9px 10px 10px; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
#ll-overlay .ll-cn-app .ll-cn-card-title { font-size: 12.5px; font-weight: 600; line-height: 1.35; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
#ll-overlay .ll-cn-app .ll-cn-card-meta { font-size: 11px; color: var(--ll-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-cn-app .ll-cn-card-foot { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; margin-top: 2px; }
#ll-overlay .ll-cn-app .ll-cn-price { font-size: 14px; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--ll-acc); }
#ll-overlay .ll-cn-app .ll-cn-card-quick { position: absolute; right: 8px; top: 8px; border: none; border-radius: 999px; width: 30px; height: 30px; display: inline-flex; align-items: center; justify-content: center; background: var(--ll-acc); color: #fff; opacity: 0; cursor: pointer; transition: opacity .14s ease; }
#ll-overlay .ll-cn-app .ll-cn-card:hover .ll-cn-card-quick,
#ll-overlay .ll-cn-app .ll-cn-card:focus-within .ll-cn-card-quick,
#ll-overlay .ll-cn-app[data-hig="phone"] .ll-cn-card-quick { opacity: 1; }
#ll-overlay .ll-cn-app .ll-cn-card-quick.is-on { background: var(--ll-acc-soft); color: var(--ll-acc); }
#ll-overlay .ll-cn-app .ll-cn-tag { font-size: 10.5px; padding: 2px 6px; border-radius: 5px; background: var(--ll-sub); color: var(--ll-muted); white-space: nowrap; }

/* Inspector 详情 */
#ll-overlay .ll-cn-app .ll-cn-insp { padding: 14px; gap: 10px; }
#ll-overlay .ll-cn-app .ll-cn-insp-hero { aspect-ratio: 16 / 9; border-radius: 10px; background: var(--ll-sub); display: flex; align-items: center; justify-content: center; color: var(--ll-muted); }
#ll-overlay .ll-cn-app .ll-cn-insp h3 { margin: 0; font-size: 15px; line-height: 1.35; }
#ll-overlay .ll-cn-app .ll-cn-insp p { margin: 0; font-size: 12px; line-height: 1.55; color: var(--ll-muted); }
#ll-overlay .ll-cn-app .ll-cn-insp-acts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
#ll-overlay .ll-cn-app .ll-cn-insp-acts button { min-height: 34px; }
@media (pointer: coarse) { #ll-overlay .ll-cn-app .ll-cn-insp-acts button { min-height: 44px; } }

/* Apple Wallet pass 凭证卡 */
#ll-overlay .ll-cn-app .ll-cn-passes { padding: 14px; display: flex; flex-direction: column; gap: 10px; max-width: 560px; width: 100%; }
#ll-overlay .ll-cn-app .ll-cn-pass { border: 1px solid var(--ll-border-soft); border-radius: 14px; background: var(--ll-card); overflow: hidden; cursor: pointer; }
#ll-overlay .ll-cn-app .ll-cn-pass.is-on { border-color: var(--ll-acc); box-shadow: 0 0 0 1px var(--ll-acc-soft); }
#ll-overlay .ll-cn-app .ll-cn-pass-primary { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 14px 16px; background: linear-gradient(135deg, color-mix(in srgb, var(--ll-acc) 18%, var(--ll-card)), var(--ll-card)); }
#ll-overlay .ll-cn-app .ll-cn-pass-primary b { font-size: 14px; display: block; }
#ll-overlay .ll-cn-app .ll-cn-pass-num { font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; }
#ll-overlay .ll-cn-app .ll-cn-pass-secondary { padding: 10px 16px; border-top: 1px dashed var(--ll-border-soft); display: flex; flex-wrap: wrap; gap: 6px 16px; font-size: 11.5px; color: var(--ll-muted); }
#ll-overlay .ll-cn-app .ll-cn-pass-aux { padding: 8px 16px; border-top: 1px solid var(--ll-border-soft); font-size: 11px; color: var(--ll-muted); display: flex; justify-content: space-between; }
#ll-overlay .ll-cn-app .ll-cn-pass-back { padding: 12px 16px; border-top: 1px solid var(--ll-border-soft); font-size: 11.5px; }
#ll-overlay .ll-cn-app .ll-cn-tx { display: flex; justify-content: space-between; gap: 8px; padding: 6px 0; border-bottom: 1px solid var(--ll-border-soft); }
#ll-overlay .ll-cn-app .ll-cn-tx:last-child { border-bottom: none; }
#ll-overlay .ll-cn-app .ll-cn-tx small { color: var(--ll-muted); }
#ll-overlay .ll-cn-app[data-hig="phone"] .ll-cn-passes { padding: 10px; max-width: none; }

/* 地图画布、pin 与浮动地点卡 */
#ll-overlay .ll-cn-app .ll-cn-map-wrap { position: relative; flex: 1 1 auto; min-height: 0; min-width: 0; overflow: hidden; background: color-mix(in srgb, var(--ll-sub) 72%, var(--ll-bg)); }
#ll-overlay .ll-cn-app .ll-cn-map-svg { width: 100%; height: 100%; display: block; touch-action: none; cursor: grab; }
#ll-overlay .ll-cn-app .ll-cn-map-svg.is-panning { cursor: grabbing; }
#ll-overlay .ll-cn-app .ll-cn-pin { cursor: pointer; }
#ll-overlay .ll-cn-app .ll-cn-pin circle { transition: r .14s ease; }
#ll-overlay .ll-cn-app .ll-cn-pin:hover circle { r: 9; }
#ll-overlay .ll-cn-app .ll-cn-map-tools { position: absolute; right: 12px; top: 12px; display: flex; flex-direction: column; gap: 4px; z-index: 3; }
#ll-overlay .ll-cn-app .ll-cn-map-tools button { width: 32px; height: 32px; border: 1px solid var(--ll-border-soft); border-radius: 8px; background: var(--ll-card); color: var(--ll-fg); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; box-shadow: 0 4px 12px rgba(0,0,0,.14); }
#ll-overlay .ll-cn-app .ll-cn-map-loc { position: absolute; left: 12px; bottom: 12px; padding: 5px 10px; border-radius: 999px; background: var(--ll-card); border: 1px solid var(--ll-border-soft); font-size: 11px; z-index: 2; }
#ll-overlay .ll-cn-app .ll-cn-popover { position: absolute; z-index: 5; width: min(300px, calc(100% - 24px)); border: 1px solid var(--ll-border); border-radius: 14px; background: var(--ll-card); box-shadow: 0 16px 42px rgba(0,0,0,.28); padding: 12px; display: flex; flex-direction: column; gap: 8px; }
#ll-overlay .ll-cn-app .ll-cn-popover-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
#ll-overlay .ll-cn-app .ll-cn-popover-head b { font-size: 13.5px; }
#ll-overlay .ll-cn-app .ll-cn-popover-acts { display: flex; flex-wrap: wrap; gap: 6px; }
#ll-overlay .ll-cn-app .ll-cn-popover-acts button { min-height: 32px; }
@media (pointer: coarse) { #ll-overlay .ll-cn-app .ll-cn-popover-acts button { min-height: 40px; } }

/* 列表选中态统一系统语义 */
#ll-overlay .ll-cn-app .ll-hig-row.is-on { background: var(--ll-acc-soft); color: var(--ll-acc); }

/* iOS 单栏：隐藏侧栏 / 列表栏 / Inspector / 分隔线，仅留主内容区 */
#ll-overlay .ll-cn-app[data-hig="phone"] > .ll-cn-body > .ll-hig-rail,
#ll-overlay .ll-cn-app[data-hig="phone"] > .ll-cn-body > .ll-hig-listpane,
#ll-overlay .ll-cn-app[data-hig="phone"] > .ll-cn-body > .ll-hig-inspector,
#ll-overlay .ll-cn-app[data-hig="phone"] > .ll-cn-body > .ll-hig-divider { display: none !important; }
#ll-overlay .ll-cn-app[data-hig="phone"] > .ll-cn-body > .ll-hig-detail { flex: 1 1 auto; }
`;
    document.body.appendChild(st);
}
