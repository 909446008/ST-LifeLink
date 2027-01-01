/**
 * ST-LifeLink · 打车 / 外卖 Apple HIG 三端专属样式与纯函数
 * 复用 ui-hig-kit.js 语义骨架（.ll-hig-app / rail / listpane / detail / inspector / toolbar），
 * 专属样式独立注入、只作用于 .ll-rf-* 命名空间，不与其他会话在途文件共享写入面。
 */

import { escapeHtml } from './utils.js';
import { installHigStyles, attachHigDividers } from './ui-hig-kit.js';
export { attachHigDividers };

const RF_CSS = `
/* ===== Apple HIG 三端：打车 / 外卖专属结构 ===== */
#ll-overlay .ll-rf-app {
    display: flex; flex-direction: column; height: 100%; min-height: 0; min-width: 0; overflow: hidden;
    color: var(--ll-fg); background: var(--ll-bg);
    font-family: var(--ll-hig-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", sans-serif);
}
#ll-overlay .ll-rf-app button, #ll-overlay .ll-rf-app input, #ll-overlay .ll-rf-app select { font-family: inherit; }
#ll-overlay .ll-rf-body { flex: 1 1 auto; min-height: 0; min-width: 0; display: flex; overflow: hidden; }
#ll-overlay .ll-rf-app .ll-hig-rail {
    flex: 0 0 260px; width: 260px; padding: 10px; overflow-y: auto; min-height: 0;
    background: var(--ll-sub); border-right: 1px solid var(--ll-border-soft);
}
#ll-overlay .ll-rf-app[data-app="food"] .ll-hig-rail { flex-basis: 240px; width: 240px; padding: 6px; }
#ll-overlay .ll-rf-app .ll-hig-inspector {
    flex: 0 0 280px; width: 280px; padding: 12px; overflow-y: auto; min-height: 0;
    background: color-mix(in srgb, var(--ll-bg) 94%, var(--ll-sub) 6%);
}
#ll-overlay .ll-rf-app .ll-hig-detail { flex: 1 1 auto; min-width: 0; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
#ll-overlay .ll-rf-grp { font-size: max(10.5px, 0.6875rem); font-weight: 600; color: var(--ll-muted); padding: 10px 4px 5px; letter-spacing: .02em; }
#ll-overlay .ll-rf-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 9px; }
#ll-overlay .ll-rf-field > span { font-size: max(10.5px, 0.6875rem); color: var(--ll-muted); }
#ll-overlay .ll-rf-field input, #ll-overlay .ll-rf-field select {
    width: 100%; box-sizing: border-box; min-height: 32px; padding: 6px 9px; border-radius: 7px;
    border: 1px solid var(--ll-border-soft); background: var(--ll-card); color: var(--ll-fg);
    font-size: max(12px, 0.75rem); outline: none;
}
#ll-overlay .ll-rf-field input:focus, #ll-overlay .ll-rf-field select:focus { border-color: var(--ll-acc); box-shadow: 0 0 0 2px var(--ll-acc-soft); }
#ll-overlay .ll-rf-row {
    display: flex; align-items: center; gap: 8px; width: 100%; text-align: left;
    padding: 7px 8px; min-height: 38px; border-radius: 8px; border: none; background: transparent;
    color: var(--ll-fg); cursor: pointer; font-size: max(12px, 0.75rem);
}
#ll-overlay .ll-rf-row:hover { background: color-mix(in srgb, var(--ll-sub) 70%, var(--ll-fg) 7%); }
#ll-overlay .ll-rf-row.is-on { background: var(--ll-acc-soft); color: var(--ll-acc); font-weight: 600; }
#ll-overlay .ll-rf-row-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
#ll-overlay .ll-rf-row-main b { font-size: max(12.5px, 0.8125rem); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-rf-row-main small { font-size: max(10.5px, 0.6875rem); color: var(--ll-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-rf-row.is-on .ll-rf-row-main small { color: var(--ll-acc); opacity: .8; }
#ll-overlay .ll-rf-row-meta { flex: 0 0 auto; text-align: right; font-size: max(11px, 0.6875rem); color: var(--ll-muted); }
#ll-overlay .ll-rf-row-meta b { display: block; color: var(--ll-fg); font-size: max(12px, 0.75rem); }
#ll-overlay .ll-rf-ai-tag { font-size: max(9.5px, 0.6rem); padding: 1px 5px; border-radius: 999px; background: var(--ll-acc-soft); color: var(--ll-acc); }
#ll-overlay .ll-rf-primary {
    width: 100%; min-height: 36px; border-radius: 8px; border: none; cursor: pointer;
    background: var(--ll-acc); color: var(--ll-acc-contrast, #fff); font-size: max(13px, 0.875rem); font-weight: 600;
    margin-top: 8px;
}
#ll-overlay .ll-rf-primary:hover:not(:disabled) { filter: brightness(1.06); }
#ll-overlay .ll-rf-primary:disabled { opacity: .42; cursor: default; }
#ll-overlay .ll-rf-empty {
    flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
    gap: 6px; padding: 20px; text-align: center; color: var(--ll-muted); font-size: max(12px, 0.75rem);
}
#ll-overlay .ll-rf-empty small { font-size: max(11px, 0.6875rem); opacity: .82; }

/* 打车路线预览 */
#ll-overlay .ll-rf-route { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 14px; display: flex; flex-direction: column; gap: 12px; }
#ll-overlay .ll-rf-route-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: max(12.5px, 0.8125rem); font-weight: 600; }
#ll-overlay .ll-rf-route-head span { color: var(--ll-muted); font-size: max(11px, 0.6875rem); font-weight: 400; }
#ll-overlay .ll-rf-map {
    position: relative; flex: 1 1 240px; min-height: 200px; border-radius: 12px; overflow: hidden;
    border: 1px solid var(--ll-border-soft); background: color-mix(in srgb, var(--ll-sub) 45%, var(--ll-bg));
}
#ll-overlay .ll-rf-map svg { width: 100%; height: 100%; display: block; }
#ll-overlay .ll-rf-map-label {
    position: absolute; max-width: 42%; padding: 4px 8px; border-radius: 7px; font-size: max(10.5px, 0.6875rem);
    background: var(--ll-panel); border: 1px solid var(--ll-border-soft); box-shadow: 0 2px 8px rgba(0,0,0,.12);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
#ll-overlay .ll-rf-map-label.from { left: 12px; bottom: 12px; }
#ll-overlay .ll-rf-map-label.to { right: 12px; top: 12px; border-color: var(--ll-acc); color: var(--ll-acc); }
#ll-overlay .ll-rf-kv { display: flex; justify-content: space-between; gap: 8px; padding: 5px 0; font-size: max(12px, 0.75rem); border-bottom: 1px solid var(--ll-border-soft); }
#ll-overlay .ll-rf-kv span { color: var(--ll-muted); }
#ll-overlay .ll-rf-steps { display: flex; flex-direction: column; gap: 6px; }
#ll-overlay .ll-rf-step { display: flex; align-items: center; gap: 8px; font-size: max(12px, 0.75rem); color: var(--ll-muted); }
#ll-overlay .ll-rf-step i { width: 8px; height: 8px; border-radius: 50%; background: var(--ll-border); flex: 0 0 8px; }
#ll-overlay .ll-rf-step.is-done { color: var(--ll-fg); }
#ll-overlay .ll-rf-step.is-done i { background: #30d158; }
#ll-overlay .ll-rf-step.is-now { color: var(--ll-acc); font-weight: 600; }
#ll-overlay .ll-rf-step.is-now i { background: var(--ll-acc); box-shadow: 0 0 0 3px var(--ll-acc-soft); }

/* 外卖商家 / 菜品 / 购物车栏 */
#ll-overlay .ll-rf-mer {
    display: flex; align-items: center; gap: 9px; width: 100%; text-align: left;
    padding: 8px; min-height: 62px; border-radius: 9px; border: none; background: transparent; color: var(--ll-fg); cursor: pointer;
}
#ll-overlay .ll-rf-mer:hover { background: color-mix(in srgb, var(--ll-sub) 70%, var(--ll-fg) 7%); }
#ll-overlay .ll-rf-mer.is-on { background: var(--ll-acc-soft); }
#ll-overlay .ll-rf-mer.is-on .ll-rf-mer-name { color: var(--ll-acc); }
#ll-overlay .ll-rf-mer-thumb {
    width: 42px; height: 42px; border-radius: 8px; flex: 0 0 42px; display: flex; align-items: center; justify-content: center;
    font-size: 16px; font-weight: 700; color: var(--ll-acc); background: var(--ll-acc-soft);
}
#ll-overlay .ll-rf-mer-info { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
#ll-overlay .ll-rf-mer-name { font-size: max(12.5px, 0.8125rem); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-rf-mer-sub { font-size: max(10.5px, 0.6875rem); color: var(--ll-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-rf-menu { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 10px 16px; }
#ll-overlay .ll-rf-cat { font-size: max(11.5px, 0.75rem); font-weight: 600; color: var(--ll-muted); padding: 10px 0 6px; }
#ll-overlay .ll-rf-dish {
    display: flex; align-items: center; gap: 10px; padding: 9px 0; border-bottom: 1px solid var(--ll-border-soft);
}
#ll-overlay .ll-rf-dish-info { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
#ll-overlay .ll-rf-dish-info b { font-size: max(12.5px, 0.8125rem); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-rf-dish-info small { font-size: max(10.5px, 0.6875rem); color: var(--ll-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-rf-dish-buy { flex: 0 0 auto; display: flex; align-items: center; gap: 8px; font-size: max(12px, 0.75rem); font-weight: 600; }
#ll-overlay .ll-rf-plus {
    width: 24px; height: 24px; border-radius: 7px; border: 1px solid var(--ll-acc);
    background: var(--ll-acc-soft); color: var(--ll-acc); font-size: 16px; line-height: 1;
    display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
}
#ll-overlay .ll-rf-plus:hover { background: var(--ll-acc); color: var(--ll-acc-contrast, #fff); }
#ll-overlay .ll-rf-stepper { display: inline-flex; align-items: center; gap: 5px; font-size: max(12px, 0.75rem); }
#ll-overlay .ll-rf-stepper button { width: 22px; height: 22px; border-radius: 6px; border: 1px solid var(--ll-border-soft); background: var(--ll-card); color: var(--ll-fg); cursor: pointer; }
#ll-overlay .ll-rf-stepper button.plus { border-color: var(--ll-acc); background: var(--ll-acc-soft); color: var(--ll-acc); }
#ll-overlay .ll-rf-cartbar {
    flex: 0 0 auto; display: flex; align-items: center; gap: 10px; padding: 9px 14px;
    border-top: 1px solid var(--ll-border-soft); background: var(--ll-panel);
    padding-bottom: calc(9px + env(safe-area-inset-bottom, 0px));
}
#ll-overlay .ll-rf-cartbar .ll-rf-cart-txt { flex: 1 1 auto; min-width: 0; font-size: max(12px, 0.75rem); color: var(--ll-muted); }
#ll-overlay .ll-rf-cartbar .ll-rf-cart-txt b { color: var(--ll-fg); font-size: max(13px, 0.875rem); }
#ll-overlay .ll-rf-cart-btn {
    flex: 0 0 auto; min-height: 32px; padding: 0 14px; border-radius: 8px; border: none;
    background: var(--ll-acc); color: var(--ll-acc-contrast, #fff); font-size: max(12.5px, 0.8125rem); font-weight: 600; cursor: pointer;
}
#ll-overlay .ll-rf-cart-btn:disabled { opacity: .42; cursor: default; }
#ll-overlay .ll-rf-sheet {
    position: fixed; left: 50%; bottom: max(16px, env(safe-area-inset-bottom, 0px)); transform: translateX(-50%);
    z-index: 100090; width: min(420px, calc(100% - 24px)); border-radius: 14px; padding: 14px 16px;
    background: var(--ll-panel); border: 1px solid var(--ll-border); box-shadow: 0 16px 44px rgba(0,0,0,.28);
}
#ll-overlay .ll-rf-sheet-head { display: flex; justify-content: space-between; align-items: center; font-size: max(14px, 0.875rem); font-weight: 600; }
#ll-overlay .ll-rf-sheet-acts { display: flex; gap: 8px; justify-content: flex-end; margin-top: 12px; }

/* iPadOS NavigationSplitView 双栏 */
#ll-overlay .ll-rf-app[data-hig="tablet"] .ll-hig-inspector { display: none !important; }
#ll-overlay .ll-rf-app[data-hig="tablet"] .ll-hig-rail { flex-basis: 240px; width: 240px; }
/* iOS 单栏压栈 */
#ll-overlay .ll-rf-app[data-hig="phone"] .ll-hig-rail,
#ll-overlay .ll-rf-app[data-hig="phone"] .ll-hig-inspector,
#ll-overlay .ll-rf-app[data-hig="phone"] > .ll-rf-body > .ll-hig-divider { display: none !important; }
#ll-overlay .ll-rf-app[data-hig="phone"] .ll-hig-detail { flex: 1 1 auto; }
#ll-overlay .ll-rf-app[data-hig="phone"][data-stage="list"] .ll-hig-rail { display: flex !important; flex: 1 1 auto; width: auto; border-right: none; }
#ll-overlay .ll-rf-app[data-hig="phone"][data-stage="list"] .ll-hig-detail { display: none !important; }
#ll-overlay .ll-rf-app[data-hig="phone"][data-stage="detail"] .ll-hig-detail { display: flex !important; }
#ll-overlay .ll-rf-app[data-hig="phone"] .ll-rf-cartbar { position: sticky; bottom: 0; }
`;

let installed = false;
export function installRideFoodStyles() {
    if (installed || typeof document === 'undefined') return;
    installHigStyles();
    if (document.getElementById('ll-rf-native-style')) { installed = true; return; }
    const style = document.createElement('style');
    style.id = 'll-rf-native-style';
    style.textContent = RF_CSS;
    document.head.appendChild(style);
    installed = true;
}

/** 路线示意 SVG：有坐标按比例绘制，无坐标用等距三折线，始终给出带起终点标注的可读路线 */
export function routeMapSvg(from, to, color = 'var(--ll-acc, #0a84ff)') {
    const fx = from?.x != null && from?.y != null ? 18 + Number(from.x) * 0.64 : 62;
    const fy = from?.x != null && from?.y != null ? 174 - Number(from.y) * 1.44 : 180;
    const tx = to?.x != null && to?.y != null ? 18 + Number(to.x) * 0.64 : 316;
    const ty = to?.x != null && to?.y != null ? 174 - Number(to.y) * 1.44 : 58;
    const mx = (fx + tx) / 2 + ((fx + tx) % 2 ? 26 : -26);
    const my = (fy + ty) / 2;
    return `<svg viewBox="0 0 380 220" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <g stroke="var(--ll-border-soft)" stroke-width="1" fill="none">
            <path d="M0 44H380M0 92H380M0 140H380M0 188H380M76 0V220M152 0V220M228 0V220M304 0V220"/>
        </g>
        <path d="M${fx.toFixed(1)} ${fy.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}"
            fill="none" stroke="${color}" stroke-width="3.5" stroke-linecap="round" stroke-dasharray="7 5"/>
        <circle cx="${fx.toFixed(1)}" cy="${fy.toFixed(1)}" r="6" fill="#30d158" stroke="var(--ll-card)" stroke-width="2.5"/>
        <circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="6" fill="${color}" stroke="var(--ll-card)" stroke-width="2.5"/>
    </svg>`;
}

export function escapeAttr(s) { return escapeHtml(s).replace(/"/g, '&quot;'); }
