/**
 * ST-LifeLink · L10 世界观画像渲染组件（报告视图 / 编辑器）
 *
 * 纯组件：不读写 storage / settings，不向 document.body 挂任何东西，
 * 只往调用方给定的容器追加一个 .ll-wp-root 根节点，destroy 时移除它。
 * 样式首次挂载时注入 <style id="ll-world-profile-style">，全部使用 .ll-wp- 前缀，
 * 颜色取宿主 CSS 变量 --foreground / --muted-foreground / --card / --border（均带 fallback）。
 */

import {
    APP_WHITELIST,
    APP_DEFAULT_LABELS,
    WORLD_PROFILE_DOMAINS,
    normalizeWorldProfile,
    normalizeLockedFields,
    isPathLocked,
} from './world-profile.js';
import { formatCurrencyAmount } from './world-currency.js';
import { enhanceCustomSelects } from './ui-select.js';

export const WORLD_PROFILE_STYLE_ID = 'll-world-profile-style';

/** 报告视图默认勾选的域（不勾选消息节奏，留待 L6 分钟时钟接入后再启用） */
export const REPORT_DEFAULT_DOMAINS = Object.freeze([
    'era', 'calendar', 'currency', 'priceAnchors', 'appSkin', 'glossary', 'titles', 'tone', 'places', 'festivals',
]);

const DOMAIN_LABELS = Object.freeze({
    era: '时代与背景',
    calendar: '历法',
    currency: '货币体系',
    priceAnchors: '物价锚点',
    appSkin: 'APP 别名与显隐',
    glossary: '术语表',
    titles: '称谓',
    tone: '口吻',
    delivery: '消息节奏',
    places: '初始地点',
    festivals: '节庆与纪念日',
});

const CAL_LABELS = Object.freeze({ gregorian: '公历', lunar: '农历', custom: '自定义历法' });
const SOURCE_LABELS = Object.freeze({ card: '角色卡', opening: '开场白', worldbook: '世界书', story: '正文', manual: '手动' });
const FIELD_LABELS = Object.freeze({
    era: '时代',
    'currencySystem.base': '货币基准单位',
    'calendarSystem.system': '历法类型',
});

const WP_STYLE = `.ll-wp-root {
  --ll-wp-fg: var(--foreground, #1f2328);
  --ll-wp-muted: var(--muted-foreground, #6b7280);
  --ll-wp-card: var(--card, #ffffff);
  --ll-wp-border: var(--border, #d9dce3);
  --ll-wp-accent: var(--ll-acc, var(--primary, #2563eb));
  --ll-wp-warn: #b45309;
  --ll-wp-warn-bg: color-mix(in srgb, var(--ll-wp-warn) 9%, transparent);
  --ll-wp-warn-border: color-mix(in srgb, var(--ll-wp-warn) 40%, transparent);
  --ll-wp-ok: #15803d;
  --ll-wp-ok-bg: color-mix(in srgb, var(--ll-wp-ok) 10%, transparent);
  --ll-wp-chip-bg: color-mix(in srgb, var(--ll-wp-fg) 6%, transparent);
  --ll-wp-soft: color-mix(in srgb, var(--ll-wp-fg) 3%, transparent);
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  color: var(--ll-wp-fg);
  background: var(--ll-wp-card);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.5;
  text-align: left;
  border-radius: 14px;
  overflow: hidden;
  container-type: inline-size;
  container-name: ll-wp;
  -webkit-text-size-adjust: 100%;
}
.ll-wp-root *, .ll-wp-root *::before, .ll-wp-root *::after { box-sizing: border-box; }
.ll-wp-root h3, .ll-wp-root h4, .ll-wp-root p, .ll-wp-root dl, .ll-wp-root dd { margin: 0; }
.ll-wp-root button, .ll-wp-root input, .ll-wp-root select { font-family: inherit; }
.ll-wp-view { min-width: 0; max-width: 100%; }
.ll-wp-shell { display: grid; grid-template-columns: 196px minmax(0, 1fr); align-items: stretch; min-width: 0; }

/* —— 左栏 —— */
.ll-wp-side {
  display: flex; flex-direction: column; gap: 2px; min-width: 0;
  padding: 12px 8px 10px;
  background: var(--ll-wp-soft);
  border-right: 1px solid color-mix(in srgb, var(--ll-wp-border) 65%, transparent);
}
.ll-wp-side-head {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding: 2px 10px 8px; font-size: 11.5px; color: var(--ll-wp-muted); white-space: nowrap;
}
.ll-wp-side-head b { font-weight: 600; color: var(--ll-wp-muted); letter-spacing: 0.02em; }
.ll-wp-nav { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.ll-wp-nav-item {
  display: flex; align-items: center; gap: 8px; min-height: 36px; min-width: 0;
  padding: 6px 8px; border-radius: 8px; border: 1px solid transparent;
  color: var(--ll-wp-fg); cursor: pointer; user-select: none;
}
.ll-wp-nav-item:hover { background: var(--ll-wp-chip-bg); }
.ll-wp-nav-item.is-active {
  background: color-mix(in srgb, var(--ll-wp-accent) 11%, transparent);
  border-color: color-mix(in srgb, var(--ll-wp-accent) 28%, transparent);
}
.ll-wp-nav-item.is-active .ll-wp-nav-name { color: var(--ll-wp-accent); font-weight: 600; }
.ll-wp-nav-item.is-off .ll-wp-nav-name { color: var(--ll-wp-muted); }
.ll-wp-nav-name { flex: 1 1 auto; min-width: 0; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ll-wp-nav-flag { flex: 0 0 auto; font-size: 11px; font-weight: 600; color: var(--ll-wp-warn); background: var(--ll-wp-warn-bg); border-radius: 999px; padding: 1px 7px; white-space: nowrap; }
.ll-wp-nav-flag.is-muted { color: var(--ll-wp-muted); background: var(--ll-wp-chip-bg); font-weight: 500; }
.ll-wp-navcheck { position: relative; display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; flex: 0 0 22px; cursor: pointer; }
.ll-wp-navcheck input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.ll-wp-navcheck-box {
  width: 16px; height: 16px; border-radius: 50%;
  border: 1.5px solid color-mix(in srgb, var(--ll-wp-fg) 30%, transparent);
  background: transparent; display: inline-flex; align-items: center; justify-content: center;
  transition: background .12s ease, border-color .12s ease;
}
.ll-wp-navcheck input:checked + .ll-wp-navcheck-box { background: var(--ll-wp-accent); border-color: var(--ll-wp-accent); }
.ll-wp-navcheck input:checked + .ll-wp-navcheck-box::after {
  content: ''; width: 7px; height: 4px; border-left: 1.6px solid #fff; border-bottom: 1.6px solid #fff;
  transform: rotate(-45deg) translate(0.5px, -1px);
}
.ll-wp-navcheck input:focus-visible + .ll-wp-navcheck-box { outline: 2px solid color-mix(in srgb, var(--ll-wp-accent) 45%, transparent); outline-offset: 2px; }
.ll-wp-side-foot { margin-top: auto; padding: 10px 10px 2px; font-size: 11px; line-height: 1.55; color: var(--ll-wp-muted); }
.ll-wp-ednav-item {
  appearance: none; -webkit-appearance: none; border: 1px solid transparent; background: transparent;
  display: flex; align-items: center; gap: 8px; width: 100%; min-height: 36px; min-width: 0;
  padding: 6px 10px; border-radius: 8px; font: inherit; font-size: 13px; color: var(--ll-wp-fg); text-align: left; cursor: pointer;
}
.ll-wp-ednav-item:hover { background: var(--ll-wp-chip-bg); }
.ll-wp-ednav-item.is-active {
  background: color-mix(in srgb, var(--ll-wp-accent) 11%, transparent);
  border-color: color-mix(in srgb, var(--ll-wp-accent) 28%, transparent);
  color: var(--ll-wp-accent); font-weight: 600;
}
.ll-wp-ednav-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ll-wp-ednav-lock { flex: 0 0 auto; font-size: 10.5px; font-weight: 600; color: var(--ll-wp-accent); }

/* —— 右栏 —— */
.ll-wp-main { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.ll-wp-main-head {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 8px 12px; flex-wrap: wrap;
  padding: 14px 16px 10px; border-bottom: 1px solid color-mix(in srgb, var(--ll-wp-border) 55%, transparent);
}
.ll-wp-main-titlebox { min-width: 0; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ll-wp-title { font-size: 15px; font-weight: 600; line-height: 1.35; }
.ll-wp-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; font-size: 11.5px; color: var(--ll-wp-muted); margin-top: 3px; min-width: 0; }
.ll-wp-pills { display: flex; flex-wrap: wrap; gap: 6px; flex: 0 0 auto; }
.ll-wp-pill { font-size: 11.5px; padding: 3px 9px; border-radius: 999px; background: var(--ll-wp-chip-bg); color: var(--ll-wp-muted); white-space: nowrap; }
.ll-wp-pill.is-warn { background: var(--ll-wp-warn-bg); color: var(--ll-wp-warn); font-weight: 600; }
.ll-wp-main-body { display: flex; flex-direction: column; gap: 10px; padding: 12px 16px 14px; min-width: 0; }
.ll-wp-notice { display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: 11.5px; color: var(--ll-wp-muted); }
.ll-wp-warnings { padding: 8px 10px; border-radius: 10px; border: 1px dashed color-mix(in srgb, var(--ll-wp-border) 90%, transparent); font-size: 12px; color: var(--ll-wp-muted); line-height: 1.55; }
.ll-wp-warnings b { color: var(--ll-wp-fg); font-weight: 600; }
.ll-wp-conflicts {
  display: flex; flex-direction: column; gap: 8px; min-width: 0;
  padding: 10px 12px; border-radius: 12px;
  border: 1px solid var(--ll-wp-warn-border); background: var(--ll-wp-warn-bg);
}
.ll-wp-conflicts-title { display: flex; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 600; color: var(--ll-wp-warn); }
.ll-wp-conflict-row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; min-width: 0; }
.ll-wp-conflict-field { flex: 0 0 auto; min-width: 76px; font-size: 12px; font-weight: 600; color: var(--ll-wp-warn); }
.ll-wp-conflict-picks { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; }
.ll-wp-pick {
  appearance: none; -webkit-appearance: none; min-height: 30px; padding: 4px 11px;
  border: 1px solid color-mix(in srgb, var(--ll-wp-warn) 35%, transparent); border-radius: 999px;
  background: var(--ll-wp-card); color: var(--ll-wp-fg); font: inherit; font-size: 12px; cursor: pointer;
  max-width: 100%; overflow-wrap: anywhere; text-align: left;
}
.ll-wp-pick.is-picked { border-color: var(--ll-wp-warn); background: color-mix(in srgb, var(--ll-wp-warn) 16%, transparent); color: var(--ll-wp-warn); font-weight: 600; }

/* 详情 */
.ll-wp-detail {
  display: flex; flex-direction: column; gap: 10px; min-width: 0;
  padding: 12px 14px; border-radius: 12px; border: 1px solid color-mix(in srgb, var(--ll-wp-border) 70%, transparent);
}
.ll-wp-detail-head { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; min-width: 0; }
.ll-wp-detail-title { font-size: 14px; font-weight: 600; }
.ll-wp-detail-idx { margin-left: auto; font-size: 11.5px; color: var(--ll-wp-muted); }
.ll-wp-badge { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: var(--ll-wp-chip-bg); color: var(--ll-wp-muted); white-space: nowrap; }
.ll-wp-badge.is-on { background: var(--ll-wp-ok-bg); color: var(--ll-wp-ok); }
.ll-wp-badge.is-warn { background: var(--ll-wp-warn-bg); color: var(--ll-wp-warn); }
.ll-wp-detail-body { display: flex; flex-direction: column; gap: 8px; min-width: 0; font-size: 13px; }
.ll-wp-kv { display: grid; grid-template-columns: minmax(64px, 20%) minmax(0, 1fr); gap: 7px 12px; min-width: 0; }
.ll-wp-kv dt { color: var(--ll-wp-muted); font-size: 12.5px; }
.ll-wp-kv dd { min-width: 0; overflow-wrap: anywhere; }
.ll-wp-chiplist { display: flex; flex-wrap: wrap; gap: 5px; min-width: 0; }
.ll-wp-chip { display: inline-flex; align-items: center; max-width: 100%; padding: 2px 8px; border-radius: 999px; background: var(--ll-wp-chip-bg); color: var(--ll-wp-fg); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.ll-wp-chip.is-warn { background: var(--ll-wp-warn-bg); color: var(--ll-wp-warn); }
.ll-wp-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.ll-wp-list li { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-width: 0; }
.ll-wp-empty { color: var(--ll-wp-muted); font-size: 12.5px; }
.ll-wp-evidence { display: flex; flex-wrap: wrap; gap: 4px; }
.ll-wp-impact { border-top: 1px solid color-mix(in srgb, var(--ll-wp-border) 50%, transparent); padding-top: 8px; font-size: 11.5px; color: var(--ll-wp-muted); }

/* 底栏 */
.ll-wp-footer {
  position: sticky; bottom: 0; z-index: 1;
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 10px 16px; border-top: 1px solid color-mix(in srgb, var(--ll-wp-border) 60%, transparent);
  background: var(--ll-wp-soft);
}
.ll-wp-footer-note { font-size: 11.5px; color: var(--ll-wp-muted); min-width: 0; }
.ll-wp-footer-acts { display: flex; gap: 8px; flex: 0 0 auto; margin-left: auto; }
.ll-wp-btn {
  appearance: none; -webkit-appearance: none; min-height: 34px; padding: 0 14px;
  border: 1px solid color-mix(in srgb, var(--ll-wp-border) 90%, transparent); border-radius: 9px;
  background: var(--ll-wp-card); color: var(--ll-wp-fg); font: inherit; font-size: 13px; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center; text-align: center; max-width: 100%;
}
.ll-wp-btn.is-small { padding: 0 10px; min-height: 30px; font-size: 12px; }
.ll-wp-btn.is-primary { background: var(--ll-wp-accent); border-color: var(--ll-wp-accent); color: var(--ll-acc-contrast, #fff); font-weight: 500; }
.ll-wp-btn.is-danger { color: #b91c1c; border-color: color-mix(in srgb, #b91c1c 30%, transparent); }
.ll-wp-btn:disabled { opacity: .45; cursor: not-allowed; }
.ll-wp-btn:hover:not(:disabled) { border-color: color-mix(in srgb, var(--ll-wp-fg) 22%, transparent); }
.ll-wp-btn.is-primary:hover:not(:disabled) { border-color: var(--ll-wp-accent); }
.ll-wp-back {
  display: none; align-items: center; gap: 2px; min-height: 32px; padding: 0 10px 0 4px;
  border: none; background: transparent; color: var(--ll-wp-accent); font: inherit; font-size: 13px; font-weight: 500; cursor: pointer;
}

/* 编辑器 */
.ll-wp-ed-body { display: flex; flex-direction: column; gap: 10px; padding: 12px 16px 16px; min-width: 0; }
.ll-wp-ed-body .ll-wp-section {
  display: none; flex-direction: column; gap: 10px; min-width: 0; margin: 0;
  padding: 12px 14px; border-radius: 12px; border: 1px solid color-mix(in srgb, var(--ll-wp-border) 70%, transparent);
}
.ll-wp-ed-body .ll-wp-section.is-active { display: flex; }
.ll-wp-section.is-locked { box-shadow: inset 3px 0 0 var(--ll-wp-accent); }
.ll-wp-sec-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; min-width: 0; }
.ll-wp-sec-title { font-size: 14px; font-weight: 600; }
.ll-wp-sec-note { font-size: 12px; color: var(--ll-wp-muted); line-height: 1.55; }
.ll-wp-row { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr) minmax(0, 0.8fr) auto; gap: 8px; align-items: end; min-width: 0; }
.ll-wp-row.is-3 { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; }
.ll-wp-row-wrap { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; min-width: 0; }
.ll-wp-row-wrap > .ll-wp-field { flex: 1 1 132px; }
.ll-wp-row-wrap > .ll-wp-check { flex: 0 0 auto; }
.ll-wp-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: 11.5px; color: var(--ll-wp-muted); }
.ll-wp-input, .ll-wp-select {
  width: 100%; min-width: 0; max-width: 100%; min-height: 36px; padding: 6px 10px;
  border: 1px solid color-mix(in srgb, var(--ll-wp-border) 90%, transparent); border-radius: 8px;
  background: var(--ll-wp-card); color: var(--ll-wp-fg); font: inherit; font-size: 13px;
}
.ll-wp-input:focus, .ll-wp-select:focus { outline: none; border-color: var(--ll-wp-accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--ll-wp-accent) 16%, transparent); }
.ll-wp-input:disabled { opacity: .55; }
.ll-wp-inline { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; min-width: 0; }
.ll-wp-row .ll-wp-btn, .ll-wp-row-wrap .ll-wp-btn { align-self: end; }
.ll-wp-check { display: inline-flex; align-items: center; gap: 8px; min-height: 36px; font-size: 13px; cursor: pointer; }
.ll-wp-check input[type="checkbox"] { width: 16px; height: 16px; accent-color: var(--ll-wp-accent); }

/* —— 窄容器（手机）：列表 / 详情两态 —— */
@container ll-wp (max-width: 700px) {
  .ll-wp-shell { grid-template-columns: minmax(0, 1fr); }
  .ll-wp-side { border-right: none; border-bottom: 1px solid color-mix(in srgb, var(--ll-wp-border) 60%, transparent); padding: 8px 8px 6px; background: transparent; }
  .ll-wp-root:not(.is-detail) .ll-wp-main { display: none; }
  .ll-wp-root.is-detail .ll-wp-side { display: none; }
  .ll-wp-root.is-detail .ll-wp-back { display: inline-flex; }
  .ll-wp-nav-item, .ll-wp-ednav-item { min-height: 46px; padding: 8px 10px; font-size: 14px; }
  .ll-wp-navcheck { width: 32px; height: 32px; flex-basis: 32px; }
  .ll-wp-navcheck-box { width: 20px; height: 20px; }
  .ll-wp-main-head { padding: 10px 12px 8px; }
  .ll-wp-main-body, .ll-wp-ed-body { padding: 10px 12px 12px; gap: 8px; }
  .ll-wp-detail, .ll-wp-ed-body .ll-wp-section { padding: 10px 12px; }
  .ll-wp-footer { padding: 10px 12px; }
  .ll-wp-footer-acts { flex: 1 1 100%; }
  .ll-wp-footer-acts .ll-wp-btn { flex: 1 1 auto; min-height: 44px; }
  .ll-wp-kv { grid-template-columns: minmax(0, 1fr); gap: 2px; }
  .ll-wp-kv dt { margin-top: 6px; }
  .ll-wp-row, .ll-wp-row.is-3 { grid-template-columns: minmax(0, 1fr); }
  .ll-wp-row-wrap > .ll-wp-field { flex: 1 1 100%; }
  .ll-wp-row .ll-wp-btn, .ll-wp-row-wrap .ll-wp-btn { width: 100%; min-height: 44px; }
  .ll-wp-input, .ll-wp-select { min-height: 44px; font-size: 16px; }
  .ll-wp-btn.is-small { min-height: 40px; }
  .ll-wp-pick { min-height: 40px; font-size: 13px; }
  .ll-wp-conflict-picks .ll-wp-pick { flex: 1 1 100%; }
  .ll-wp-conflict-row { align-items: flex-start; }
  .ll-wp-conflict-field { width: 100%; }
  .ll-wp-check { min-height: 44px; }
  .ll-wp-side-foot { padding: 8px 10px 2px; }
}
`;

function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function esc(v) {
    return String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function clone(v) {
    if (v === null || typeof v !== 'object') return v;
    try { return structuredClone(v); } catch { return JSON.parse(JSON.stringify(v)); }
}

function resolveContainer(container) {
    let el = container;
    if (typeof container === 'string' && typeof document !== 'undefined') el = document.querySelector(container);
    if (!el || typeof el.appendChild !== 'function') {
        throw new Error('mountWorldProfileUI / renderWorldProfile* 需要有效的容器元素');
    }
    return el;
}

function ensureStyle() {
    if (typeof document === 'undefined') return;
    if (document.getElementById(WORLD_PROFILE_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = WORLD_PROFILE_STYLE_ID;
    style.textContent = WP_STYLE;
    (document.head || document.documentElement).appendChild(style);
}

function createRoot(containerEl, viewName) {
    for (const child of [...containerEl.children]) {
        if (child.classList && child.classList.contains('ll-wp-root')) child.remove();
    }
    const root = document.createElement('div');
    root.className = 'll-wp-root';
    root.dataset.wpView = viewName;
    containerEl.appendChild(root);
    return root;
}

function kv(label, valueHtml) {
    return `<dt>${esc(label)}</dt><dd>${valueHtml}</dd>`;
}

// ---------------------------------------------------------------------------
// 报告视图
// ---------------------------------------------------------------------------

function conflictDomainOf(field) {
    const f = String(field || '');
    if (f === 'era') return 'era';
    if (f.startsWith('currency')) return 'currency';
    if (f.startsWith('calendar')) return 'calendar';
    return '';
}

function domainHasContent(domain, profile) {
    switch (domain) {
        case 'era': return Boolean(profile.era || profile.genre || profile.geography);
        case 'calendar': return true;
        case 'festivals': return profile.festivals.length > 0;
        case 'currency': {
            const c = profile.currencySystem;
            return Boolean(c.base || c.denominations.length || c.vouchers.length);
        }
        case 'priceAnchors': return Object.keys(profile.priceAnchors).length > 0;
        case 'appSkin': return true;
        case 'glossary': return Object.keys(profile.glossary).length > 0;
        case 'titles': return Boolean(profile.titles.user || profile.titles.char || profile.titles.others);
        case 'tone': return Boolean(profile.tone);
        case 'delivery': return profile.delivery.mode === 'delayed' || profile.delivery.delayMinutes > 0 || Boolean(profile.delivery.note);
        case 'places': return profile.places.length > 0;
        default: return false;
    }
}

function renderDomainBody(domain, profile) {
    const emptyText = '<div class="ll-wp-empty">未识别</div>';
    switch (domain) {
        case 'era': {
            const rows = [];
            if (profile.era) rows.push(kv('时代', esc(profile.era)));
            if (profile.genre) rows.push(kv('题材', esc(profile.genre)));
            if (profile.geography) rows.push(kv('地理', esc(profile.geography)));
            return rows.length ? `<dl class="ll-wp-kv">${rows.join('')}</dl>` : emptyText;
        }
        case 'calendar': {
            const c = profile.calendarSystem;
            const rows = [kv('历法', esc(CAL_LABELS[c.system] || c.system))];
            if (c.eraName) rows.push(kv('纪年', esc(c.eraName)));
            if (c.yearOffset) rows.push(kv('纪年偏移', esc(String(c.yearOffset))));
            if (c.system === 'custom') {
                if (c.months && c.months.length) {
                    rows.push(kv(`月份（${c.months.length}）`, `<div class="ll-wp-chiplist">${c.months.map((m) => `<span class="ll-wp-chip">${esc(m.name)} ${esc(String(m.days))}天</span>`).join('')}</div>`));
                } else {
                    rows.push(kv('月份', '<span class="ll-wp-chip is-warn">缺少月份，无法计算</span>'));
                }
                rows.push(kv('闰法', esc(c.leap && c.leap.rule === 'everyN' ? `每 ${c.leap.n} 年一闰（年末加 1 天）` : '无')));
            } else if (c.system === 'lunar') {
                rows.push(kv('换算', '<span class="ll-wp-chip is-warn">农历暂不做换算</span>'));
            }
            if (c.weekdayNames && c.weekdayNames.length) {
                rows.push(kv('星期名', esc(c.weekdayNames.join(' / '))));
            }
            return `<dl class="ll-wp-kv">${rows.join('')}</dl>`;
        }
        case 'festivals': {
            const list = profile.festivals;
            if (!list.length) return emptyText;
            const items = list.map((f) => {
                const d = f.date || {};
                const dateText = d.gregorianMonth !== undefined
                    ? `公历 ${d.gregorianMonth}月${d.gregorianDay}日`
                    : `${d.month}月${d.day}日`;
                const typeText = f.type === 'anniversary' ? '纪念日' : '节日';
                return `<li><span class="ll-wp-chip">${esc(typeText)}</span><b>${esc(f.name)}</b><span class="ll-wp-meta">${esc(dateText)}</span>${f.note ? `<span class="ll-wp-meta">${esc(f.note)}</span>` : ''}</li>`;
            }).join('');
            return `<ul class="ll-wp-list">${items}</ul>`;
        }
        case 'currency': {
            const c = profile.currencySystem;
            const rows = [];
            if (c.base) rows.push(kv('基准单位', esc(c.base)));
            if (c.denominations.length) {
                rows.push(kv('面额', `<div class="ll-wp-chiplist">${c.denominations
                    .map((d) => `<span class="ll-wp-chip" title="1 ${esc(d.name)} = ${esc(String(d.rateToBase))} ${esc(c.base || '基准')}">${esc(d.name)}${d.symbol ? `（${esc(d.symbol)}）` : ''} ×${esc(String(d.rateToBase))}</span>`)
                    .join('')}</div>`));
            } else {
                rows.push(kv('面额', '<span class="ll-wp-empty">未定义（按基准单位显示）</span>'));
            }
            if (c.base && c.denominations.length) {
                rows.push(kv('换算示例', `<b>${esc(`12345 ${c.base} → ${formatCurrencyAmount(12345, c)}`)}</b>`));
            }
            if (c.vouchers.length) {
                const items = c.vouchers.map((v) => `<li><b>${esc(v.name)}</b>${v.scope ? `<span class="ll-wp-meta">${esc(v.scope)}</span>` : ''}${v.notes ? `<span class="ll-wp-meta">${esc(v.notes)}</span>` : ''}<span class="ll-wp-chip">${v.exchangeable ? '可兑换' : '不可兑换 · 不参与余额换算'}</span></li>`).join('');
                rows.push(kv('票证', `<ul class="ll-wp-list">${items}</ul>`));
            }
            return rows.length ? `<dl class="ll-wp-kv">${rows.join('')}</dl>` : emptyText;
        }
        case 'priceAnchors': {
            const entries = Object.entries(profile.priceAnchors);
            if (!entries.length) return emptyText;
            const unit = profile.currencySystem.base || '';
            const items = entries.map(([key, v]) => `<li><b>${esc(v.label || key)}</b><span>${esc(`${v.amountBase}${unit ? ` ${unit}` : ''}`)}</span></li>`).join('');
            return `<ul class="ll-wp-list">${items}</ul>`;
        }
        case 'appSkin': {
            const entries = Object.entries(profile.appSkin).filter(([id]) => id !== 'settings');
            if (!entries.length) return '<div class="ll-wp-empty">未定制（全部按默认显示；设置固定显示且不可改名）</div>';
            const items = entries.map(([id, e]) => {
                const parts = [`<b>${esc(APP_DEFAULT_LABELS[id] || id)}</b>`];
                if (e.displayLabel) parts.push(`<span class="ll-wp-chip">显示为 ${esc(e.displayLabel)}</span>`);
                if (e.iconStyle) parts.push(`<span class="ll-wp-meta">图标 ${esc(e.iconStyle)}</span>`);
                parts.push(e.visible === false ? '<span class="ll-wp-chip is-warn">隐藏</span>' : '<span class="ll-wp-meta">显示</span>');
                return `<li>${parts.join('')}</li>`;
            }).join('');
            return `<ul class="ll-wp-list">${items}</ul>`;
        }
        case 'glossary': {
            const entries = Object.entries(profile.glossary);
            if (!entries.length) return emptyText;
            const items = entries.map(([from, to]) => `<li><b>${esc(from)}</b><span class="ll-wp-meta">→</span><span>${esc(to)}</span></li>`).join('');
            return `<ul class="ll-wp-list">${items}</ul>`;
        }
        case 'titles': {
            const rows = [];
            if (profile.titles.user) rows.push(kv('用户称呼', esc(profile.titles.user)));
            if (profile.titles.char) rows.push(kv('角色称呼', esc(profile.titles.char)));
            if (profile.titles.others) rows.push(kv('其他称谓', esc(profile.titles.others)));
            return rows.length ? `<dl class="ll-wp-kv">${rows.join('')}</dl>` : emptyText;
        }
        case 'tone':
            return profile.tone ? `<div>${esc(profile.tone)}</div>` : emptyText;
        case 'delivery': {
            const d = profile.delivery;
            if (!domainHasContent('delivery', profile)) return '<div class="ll-wp-empty">未配置延迟（按即时送达）</div>';
            const rows = [kv('模式', esc(d.mode === 'delayed' ? '延迟送达' : '即时送达'))];
            rows.push(kv('基础延迟', esc(`${d.delayMinutes} 分钟`)));
            if (d.note) rows.push(kv('说明', esc(d.note)));
            return `<dl class="ll-wp-kv">${rows.join('')}</dl>`;
        }
        case 'places': {
            if (!profile.places.length) return emptyText;
            const items = profile.places.map((p) => `<li><b>${esc(p.name)}</b><span class="ll-wp-chip">${esc(p.kind)}</span><span class="ll-wp-meta">(${esc(p.x)}, ${esc(p.y)})</span></li>`).join('');
            return `<ul class="ll-wp-list">${items}</ul>`;
        }
        default:
            return emptyText;
    }
}

function renderEvidence(profile, domain) {
    const aliases = domain === 'calendar' ? ['calendar', 'calendarSystem'] : domain === 'currency' ? ['currency', 'currencySystem'] : [domain];
    const seen = new Set();
    const chips = [];
    for (const e of profile.evidence) {
        if (!aliases.includes(e.domain) || seen.has(e.source)) continue;
        seen.add(e.source);
        chips.push(`<span class="ll-wp-chip" title="${esc(e.quote || '')}">来源：${esc(SOURCE_LABELS[e.source] || e.source)}</span>`);
    }
    return chips.length ? `<div class="ll-wp-evidence">${chips.join('')}</div>` : '';
}

const DOMAIN_IMPACT = Object.freeze({
    era: '各 App 的世界观上下文与提示词',
    calendar: '日历的日期显示与节日提醒',
    currency: '钱包、淘宝、闲鱼 的金额显示与换算',
    priceAnchors: '淘宝、闲鱼、外卖 的商品定价与委托奖励',
    appSkin: 'Dock 与各 App 的显示名、图标与显隐',
    glossary: '提示词与生成文案中的用词替换',
    titles: '提示词里的称呼与口吻',
    tone: '提示词里的语气与用词',
    delivery: '微信、QQ 的消息送达时间',
    places: '地图与位置底座的初始地点',
    festivals: '日历的节庆与纪念日提醒',
});

function buildReportHtml(profile, report, state, opts) {
    const conflicts = Array.isArray(report.conflicts) ? report.conflicts : [];
    const warnings = Array.isArray(report.warnings) ? report.warnings : [];
    const dropped = isPlainObject(report.dropped) ? report.dropped : {};
    const usedSources = Array.isArray(report.usedSources) ? report.usedSources : [];
    const conflictDomains = new Set(conflicts.map((c) => conflictDomainOf(c.field)).filter(Boolean));
    const title = opts.title || '世界观画像识别报告';

    const activeDomain = DOMAIN_LABELS[state.detailDomain] ? state.detailDomain : WORLD_PROFILE_DOMAINS[0];
    const activeIndex = WORLD_PROFILE_DOMAINS.indexOf(activeDomain);
    const activeChecked = state.selected.has(activeDomain);
    const activeConflict = conflictDomains.has(activeDomain);

    const navHtml = WORLD_PROFILE_DOMAINS.map((domain) => {
        const checked = state.selected.has(domain);
        const isConflict = conflictDomains.has(domain);
        const isActive = domain === activeDomain;
        const hasContent = domainHasContent(domain, profile);
        return `<div class="ll-wp-nav-item ll-wp-domain ${checked ? 'is-on' : 'is-off'}${isActive ? ' is-active' : ''}${isConflict ? ' is-conflict' : ''}" data-wp-nav="${esc(domain)}" data-domain="${esc(domain)}">
            <label class="ll-wp-navcheck" title="${checked ? '将应用此维度' : '不应用此维度'}"><input type="checkbox" data-wp-check data-domain="${esc(domain)}" ${checked ? 'checked' : ''}><span class="ll-wp-navcheck-box"></span></label>
            <span class="ll-wp-nav-name">${esc(DOMAIN_LABELS[domain] || domain)}</span>
            ${isConflict ? '<span class="ll-wp-nav-flag">冲突</span>' : (!hasContent ? '<span class="ll-wp-nav-flag is-muted">未识别</span>' : '')}
        </div>`;
    }).join('');

    const sideHtml = `<aside class="ll-wp-side">
        <div class="ll-wp-side-head"><b>识别维度</b><span>${state.selected.size} / ${WORLD_PROFILE_DOMAINS.length} 将应用</span></div>
        <div class="ll-wp-nav">${navHtml}</div>
        <div class="ll-wp-side-foot">未选中的维度保持默认值；应用后仍可在画像编辑器中修改。</div>
    </aside>`;

    const headHtml = `<div class="ll-wp-main-head">
        <div class="ll-wp-main-titlebox">
            <h3 class="ll-wp-title">${esc(title)}</h3>
            <div class="ll-wp-meta">${usedSources.map((s) => `<span class="ll-wp-chip">来源：${esc(SOURCE_LABELS[s] || s)}</span>`).join('')}${report.totalChars ? `<span>输入 ${esc(String(report.totalChars))} 字符</span>` : ''}</div>
        </div>
        <div class="ll-wp-pills">
            ${conflicts.length ? `<span class="ll-wp-pill is-warn">${conflicts.length} 项待裁决</span>` : ''}
            <span class="ll-wp-pill">${WORLD_PROFILE_DOMAINS.length} 个维度</span>
        </div>
    </div>`;

    const noticeHtml = `<div class="ll-wp-notice" data-wp-dropped><span>世界书条目：采用 ${esc(String(report.worldbookEntries ?? 0))} 条</span><span>丢弃：禁用 ${esc(String(dropped.disabled ?? 0))} · 未触发 ${esc(String(dropped.untriggered ?? 0))} · 作者注释 ${esc(String(dropped.authorNote ?? 0))} · 超上限 ${esc(String(dropped.overLimit ?? 0))}</span></div>`;

    const warningsHtml = warnings.length
        ? `<div class="ll-wp-warnings" data-wp-warnings><b>提示（${warnings.length}）</b>：${warnings.map((w) => esc(w)).join('；')}</div>`
        : '';

    let conflictsHtml = '';
    if (conflicts.length) {
        const rows = conflicts.map((c) => {
            const field = String(c.field || '');
            const picked = state.picks.get(field) || '';
            const cands = Array.isArray(c.candidates) ? c.candidates : [];
            return `<div class="ll-wp-conflict-row" data-wp-conflict-field="${esc(field)}">
                <span class="ll-wp-conflict-field">${esc(FIELD_LABELS[field] || field)}</span>
                <div class="ll-wp-conflict-picks">${cands.map((cd) => `<button type="button" class="ll-wp-pick ${picked === cd.source ? 'is-picked' : ''}" data-wp-action="pick-conflict" data-wp-field="${esc(field)}" data-wp-source="${esc(cd.source)}">${esc(SOURCE_LABELS[cd.source] || cd.source)}：${esc(cd.value)}</button>`).join('')}</div>
            </div>`;
        }).join('');
        conflictsHtml = `<div class="ll-wp-conflicts" data-wp-conflicts><div class="ll-wp-conflicts-title">来源冲突 · 需要你裁决</div>${rows}</div>`;
    }

    const detailHtml = `<section class="ll-wp-detail" data-wp-detail>
        <div class="ll-wp-detail-head">
            <button type="button" class="ll-wp-back" data-wp-back>‹ 返回</button>
            <span class="ll-wp-detail-title">${esc(DOMAIN_LABELS[activeDomain] || activeDomain)}</span>
            <span class="ll-wp-badge ${activeChecked ? 'is-on' : ''}">${activeChecked ? '已选中 · 将应用' : '未选中 · 不应用'}</span>
            ${activeConflict ? '<span class="ll-wp-badge is-warn">待裁决冲突</span>' : ''}
            <span class="ll-wp-detail-idx">${activeIndex + 1} / ${WORLD_PROFILE_DOMAINS.length}</span>
        </div>
        <div class="ll-wp-detail-body">${renderDomainBody(activeDomain, profile)}${renderEvidence(profile, activeDomain)}</div>
        <div class="ll-wp-impact">将改动：${esc(DOMAIN_IMPACT[activeDomain] || '相关 App 的显示与生成')}</div>
    </section>`;

    const footerHtml = `<div class="ll-wp-footer">
        <div class="ll-wp-footer-note">已选 ${state.selected.size} 项 · 未选维度保持默认 · 应用后可继续在画像编辑器修改</div>
        <div class="ll-wp-footer-acts">
            <button type="button" class="ll-wp-btn" data-wp-action="cancel">取消</button>
            <button type="button" class="ll-wp-btn" data-wp-action="preview" data-wp-preview ${state.selected.size ? '' : 'disabled'}>试穿 30 秒</button>
            <button type="button" class="ll-wp-btn is-primary" data-wp-action="apply" data-wp-apply ${state.selected.size ? '' : 'disabled'}>应用选中（${state.selected.size}）</button>
        </div>
    </div>`;

    return `<div class="ll-wp-shell">
        ${sideHtml}
        <div class="ll-wp-main">
            ${headHtml}
            <div class="ll-wp-main-body">
                ${noticeHtml}${warningsHtml}${conflictsHtml}${detailHtml}
            </div>
            ${footerHtml}
        </div>
    </div>`;
}

function createReportView(container, opts = {}) {
    ensureStyle();
    const containerEl = resolveContainer(container);
    const root = createRoot(containerEl, 'report');
    const view = document.createElement('div');
    view.className = 'll-wp-view';
    root.appendChild(view);

    const profile = normalizeWorldProfile(opts.profile);
    const report = isPlainObject(opts.report) ? opts.report : {};
    const defaultRaw = opts.defaultSelected !== undefined ? opts.defaultSelected : REPORT_DEFAULT_DOMAINS;
    const selected = new Set();
    if (Array.isArray(defaultRaw) || defaultRaw instanceof Set) {
        for (const d of defaultRaw) if (DOMAIN_LABELS[d]) selected.add(d);
    } else if (isPlainObject(defaultRaw)) {
        for (const [k, v] of Object.entries(defaultRaw)) if (v && DOMAIN_LABELS[k]) selected.add(k);
    }
    const state = { selected, picks: new Map(), detailDomain: WORLD_PROFILE_DOMAINS[0], mobDetail: false };
    const ac = new AbortController();
    const paint = () => {
        root.classList.toggle('is-detail', Boolean(state.mobDetail));
        view.innerHTML = buildReportHtml(profile, report, state, opts);
    };

    view.addEventListener('click', (ev) => {
        const btn = ev.target.closest('[data-wp-action]');
        if (btn) {
            const action = btn.dataset.wpAction;
            if (action === 'cancel') {
                if (typeof opts.onCancel === 'function') opts.onCancel();
                return;
            }
            if (action === 'apply') {
                const domains = WORLD_PROFILE_DOMAINS.filter((d) => state.selected.has(d));
                const picks = [...state.picks.entries()].map(([field, source]) => ({ field, source }));
                if (typeof opts.onApply === 'function') opts.onApply(domains, { picks });
                return;
            }
            if (action === 'preview') {
                const domains = WORLD_PROFILE_DOMAINS.filter((d) => state.selected.has(d));
                const picks = [...state.picks.entries()].map(([field, source]) => ({ field, source }));
                if (typeof opts.onPreview === 'function') opts.onPreview(domains, { picks });
                return;
            }
            if (action === 'pick-conflict') {
                const field = btn.dataset.wpField || '';
                const source = btn.dataset.wpSource || '';
                if (!field || !source) return;
                state.picks.set(field, source);
                if (typeof opts.onPickConflict === 'function') opts.onPickConflict(field, source);
                paint();
            }
            return;
        }
        if (ev.target.closest('[data-wp-back]')) {
            state.mobDetail = false;
            paint();
            return;
        }
        if (ev.target.closest('.ll-wp-navcheck') || ev.target.closest('input[data-wp-check]')) return;
        const nav = ev.target.closest('[data-wp-nav]');
        if (!nav) return;
        const domain = nav.dataset.wpNav || '';
        if (!DOMAIN_LABELS[domain]) return;
        state.detailDomain = domain;
        state.mobDetail = true;
        paint();
    }, { signal: ac.signal });

    view.addEventListener('change', (ev) => {
        const input = ev.target.closest('input[data-wp-check]');
        if (!input) return;
        const domain = input.dataset.domain || '';
        if (!DOMAIN_LABELS[domain]) return;
        if (input.checked) state.selected.add(domain);
        else state.selected.delete(domain);
        paint();
    }, { signal: ac.signal });

    paint();
    return {
        root,
        destroy() {
            ac.abort();
            if (root.parentNode === containerEl) containerEl.removeChild(root);
        },
    };
}

// ---------------------------------------------------------------------------
// 编辑器
// ---------------------------------------------------------------------------

function lockState(profile, paths) {
    const locks = profile.meta.lockedFields;
    return paths.every((p) => isPathLocked(locks, p));
}

function editorSecHead(title, lockPaths, profile) {
    const locked = lockState(profile, lockPaths);
    return `<div class="ll-wp-sec-head"><h4 class="ll-wp-sec-title">${esc(title)}</h4><button type="button" class="ll-wp-btn is-small ${locked ? 'is-primary' : ''}" data-wp-action="toggle-lock" data-wp-lock="${esc(lockPaths.join(','))}" aria-pressed="${locked ? 'true' : 'false'}">${locked ? '已锁定' : '锁定'}</button></div>`;
}

function editInput(label, attrs, value, { type = 'text', placeholder = '' } = {}) {
    const extra = type === 'number' ? ' step="any"' : '';
    return `<label class="ll-wp-field"><span>${esc(label)}</span><input class="ll-wp-input" type="${type}"${extra} ${attrs} value="${esc(value ?? '')}"${placeholder ? ` placeholder="${esc(placeholder)}"` : ''}></label>`;
}

function buildEditorHtml(profile, opts) {
    const title = opts.title || '世界观画像编辑';
    const hint = opts.hint || '修改即时通过 onChange 回调传出，组件不保存数据；锁定后 AI 重新识别不会覆盖该域。';
    const activeSec = String(opts.activeSec || 'basic');
    const sec = (key, titleText, paths, inner) => {
        const locked = lockState(profile, paths);
        return `<section class="ll-wp-section ${locked ? 'is-locked' : ''}${key === activeSec ? ' is-active' : ''}" data-wp-sec="${esc(key)}">
            ${editorSecHead(titleText, paths, profile)}
            ${inner}
        </section>`;
    };

    // 基本信息
    const basicInner = `<div class="ll-wp-row-wrap">
        ${editInput('时代', 'data-wp-edit="era"', profile.era)}
        ${editInput('题材', 'data-wp-edit="genre"', profile.genre)}
        ${editInput('地理', 'data-wp-edit="geography"', profile.geography)}
        ${editInput('口吻', 'data-wp-edit="tone"', profile.tone)}
    </div>`;

    // 货币体系
    const cur = profile.currencySystem;
    const denomRows = cur.denominations.map((d, i) => `<div class="ll-wp-row" data-wp-row="denom" data-i="${i}">
        ${editInput('面额名称', `data-wp-edit="denom-name" data-i="${i}"`, d.name)}
        ${editInput('符号', `data-wp-edit="denom-symbol" data-i="${i}"`, d.symbol || '')}
        ${editInput('折合基准', `data-wp-edit="denom-rate" data-i="${i}"`, d.rateToBase, { type: 'number' })}
        <button type="button" class="ll-wp-btn is-small is-danger" data-wp-action="del-denom" data-i="${i}">删除</button>
    </div>`).join('');
    const voucherRows = cur.vouchers.map((v, i) => `<div class="ll-wp-row-wrap" data-wp-row="voucher" data-i="${i}">
        ${editInput('票证名称', `data-wp-edit="voucher-name" data-i="${i}"`, v.name)}
        ${editInput('适用范围', `data-wp-edit="voucher-scope" data-i="${i}"`, v.scope)}
        ${editInput('备注', `data-wp-edit="voucher-notes" data-i="${i}"`, v.notes)}
        <label class="ll-wp-check"><input type="checkbox" data-wp-edit="voucher-exchangeable" data-i="${i}" ${v.exchangeable ? 'checked' : ''}><span>可兑换</span></label>
        <button type="button" class="ll-wp-btn is-small is-danger" data-wp-action="del-voucher" data-i="${i}">删除</button>
    </div>`).join('');
    const currencyInner = `
        <div class="ll-wp-row-wrap">
            ${editInput('货币基准单位', 'data-wp-edit="currency-base"', cur.base, { placeholder: '如 铜 / 灵石 / 元' })}
        </div>
        <div class="ll-wp-sec-note">面额按折合基准从大到小换算显示；账本数值始终以基准单位存储。</div>
        ${denomRows || '<div class="ll-wp-empty">暂无面额，按基准单位显示</div>'}
        <div class="ll-wp-inline"><button type="button" class="ll-wp-btn is-small" data-wp-action="add-denom">添加面额</button></div>
        <div class="ll-wp-sec-note">票证（粮票 / 肉票等受限凭证）只展示，不参与余额换算。</div>
        ${voucherRows || '<div class="ll-wp-empty">暂无票证</div>'}
        <div class="ll-wp-inline"><button type="button" class="ll-wp-btn is-small" data-wp-action="add-voucher">添加票证</button></div>`;

    // 历法
    const cal = profile.calendarSystem;
    const calSystemOptions = ['gregorian', 'lunar', 'custom'].map((s) => `<option value="${s}" ${cal.system === s ? 'selected' : ''}>${esc(CAL_LABELS[s])}</option>`).join('');
    const leapRule = cal.leap && cal.leap.rule === 'everyN' ? 'everyN' : 'none';
    const leapOptions = `<option value="none" ${leapRule === 'none' ? 'selected' : ''}>无闰年</option><option value="everyN" ${leapRule === 'everyN' ? 'selected' : ''}>每 N 年一闰</option>`;
    const monthRows = cal.system === 'custom'
        ? ((cal.months && cal.months.length) ? cal.months.map((m, i) => `<div class="ll-wp-row is-3" data-wp-row="month" data-i="${i}">
            ${editInput('月份名称', `data-wp-edit="cal-month-name" data-i="${i}"`, m.name)}
            ${editInput('天数', `data-wp-edit="cal-month-days" data-i="${i}"`, m.days, { type: 'number' })}
            <button type="button" class="ll-wp-btn is-small is-danger" data-wp-action="del-month" data-i="${i}">删除</button>
        </div>`).join('') : '<div class="ll-wp-empty">自定义历法尚未配置月份，日期暂不可计算</div>')
        : '';
    const calInner = `
        <div class="ll-wp-row-wrap">
            <label class="ll-wp-field"><span>历法类型</span><select class="ll-wp-select" data-wp-edit="cal-system">${calSystemOptions}</select></label>
            ${editInput('纪年名称', 'data-wp-edit="cal-era-name"', cal.eraName, { placeholder: '如 青云历' })}
            ${editInput('纪年偏移', 'data-wp-edit="cal-year-offset"', cal.yearOffset, { type: 'number' })}
            <label class="ll-wp-field"><span>闰法</span><select class="ll-wp-select" data-wp-edit="cal-leap-rule">${leapOptions}</select></label>
            ${leapRule === 'everyN' ? editInput('闰年周期 N', 'data-wp-edit="cal-leap-n"', cal.leap?.n ?? 1, { type: 'number' }) : ''}
        </div>
        ${cal.system === 'custom' ? `<div class="ll-wp-sec-note">自定义历法：闰年为纪年数值能被 N 整除的年份，在最后一个月末尾加 1 天。</div>${monthRows}<div class="ll-wp-inline"><button type="button" class="ll-wp-btn is-small" data-wp-action="add-month">添加月份</button></div>` : ''}
        ${cal.system === 'lunar' ? '<div class="ll-wp-sec-note">农历只记录类型，暂不做日期换算。</div>' : ''}`;

    // 节庆
    const festRows = profile.festivals.map((f, i) => {
        const d = f.date || {};
        const isGreg = d.gregorianMonth !== undefined || d.gregorianDay !== undefined;
        const dateInputs = isGreg
            ? `${editInput('公历月', `data-wp-edit="fest-greg-month" data-i="${i}"`, d.gregorianMonth, { type: 'number' })}${editInput('公历日', `data-wp-edit="fest-greg-day" data-i="${i}"`, d.gregorianDay, { type: 'number' })}`
            : `${editInput('月', `data-wp-edit="fest-month" data-i="${i}"`, d.month, { type: 'number' })}${editInput('日', `data-wp-edit="fest-day" data-i="${i}"`, d.day, { type: 'number' })}`;
        return `<div class="ll-wp-row-wrap" data-wp-row="festival" data-i="${i}">
            ${editInput('节日名称', `data-wp-edit="fest-name" data-i="${i}"`, f.name)}
            <label class="ll-wp-field"><span>类型</span><select class="ll-wp-select" data-wp-edit="fest-type" data-i="${i}"><option value="festival" ${f.type === 'festival' ? 'selected' : ''}>节日</option><option value="anniversary" ${f.type === 'anniversary' ? 'selected' : ''}>纪念日</option></select></label>
            ${dateInputs}
            ${editInput('备注', `data-wp-edit="fest-note" data-i="${i}"`, f.note || '')}
            <button type="button" class="ll-wp-btn is-small is-danger" data-wp-action="del-festival" data-i="${i}">删除</button>
        </div>`;
    }).join('');
    const festivalsInner = `${festRows || '<div class="ll-wp-empty">暂无节日或纪念日</div>'}<div class="ll-wp-inline"><button type="button" class="ll-wp-btn is-small" data-wp-action="add-festival">添加节日</button></div>`;

    // APP 别名与显隐
    const appRows = APP_WHITELIST.map((appId) => {
        const isSettings = appId === 'settings';
        const entry = profile.appSkin[appId] || {};
        const visible = isSettings ? true : entry.visible !== false;
        const label = isSettings ? '' : (entry.displayLabel || '');
        return `<div class="ll-wp-row is-3" data-wp-row="app" data-app="${esc(appId)}">
            <label class="ll-wp-check"><input type="checkbox" data-wp-edit="app-visible" data-app="${esc(appId)}" ${visible ? 'checked' : ''} ${isSettings ? 'disabled' : ''}><span>${esc(APP_DEFAULT_LABELS[appId])}（${esc(appId)}）</span></label>
            <input class="ll-wp-input" data-wp-edit="app-label" data-app="${esc(appId)}" value="${esc(label)}" placeholder="${esc(isSettings ? '设置（不可改名）' : APP_DEFAULT_LABELS[appId])}" ${isSettings ? 'disabled' : ''}>
            ${isSettings ? '<span class="ll-wp-chip">固定显示 · 不可改名</span>' : '<span class="ll-wp-empty">留空使用默认名</span>'}
        </div>`;
    }).join('');
    const appSkinInner = `<div class="ll-wp-sec-note">只改显示名与显隐，appId 与内部路由不变；设置为固定显示且不可改名。</div>${appRows}`;

    // 术语表
    const glossaryEntries = Object.entries(profile.glossary);
    const glossaryRows = glossaryEntries.map(([from, to], i) => `<div class="ll-wp-row is-3" data-wp-row="glossary" data-i="${i}">
        ${editInput('原词', `data-wp-edit="glossary-from" data-i="${i}"`, from)}
        ${editInput('替换为', `data-wp-edit="glossary-to" data-i="${i}"`, to)}
        <button type="button" class="ll-wp-btn is-small is-danger" data-wp-action="del-glossary" data-i="${i}">删除</button>
    </div>`).join('');
    const glossaryInner = `${glossaryRows || '<div class="ll-wp-empty">暂无术语替换</div>'}<div class="ll-wp-inline"><button type="button" class="ll-wp-btn is-small" data-wp-action="add-glossary">添加术语</button></div>`;

    // 称谓
    const titlesInner = `<div class="ll-wp-row-wrap">
        ${editInput('用户称呼', 'data-wp-edit="titles-user"', profile.titles.user)}
        ${editInput('角色称呼', 'data-wp-edit="titles-char"', profile.titles.char)}
        ${editInput('其他称谓', 'data-wp-edit="titles-others"', profile.titles.others)}
    </div>`;

    const edSecs = [
        ['basic', '基本信息', ['era', 'genre', 'geography', 'tone'], basicInner],
        ['currency', '货币体系', ['currencySystem'], currencyInner],
        ['calendar', '历法', ['calendarSystem'], calInner],
        ['festivals', '节庆与纪念日', ['festivals'], festivalsInner],
        ['appSkin', 'APP 别名与显隐', ['appSkin'], appSkinInner],
        ['glossary', '术语表', ['glossary'], glossaryInner],
        ['titles', '称谓', ['titles'], titlesInner],
    ];
    const navHtml = edSecs.map(([key, label, paths]) => {
        const locked = lockState(profile, paths);
        return `<button type="button" class="ll-wp-ednav-item${key === activeSec ? ' is-active' : ''}" data-wp-ednav="${esc(key)}">
            <span class="ll-wp-ednav-name">${esc(label)}</span>
            ${locked ? '<span class="ll-wp-ednav-lock">已锁</span>' : ''}
        </button>`;
    }).join('');
    const activeLabel = (edSecs.find(([key]) => key === activeSec) || edSecs[0])[1];
    return `<div class="ll-wp-shell">
        <aside class="ll-wp-side">
            <div class="ll-wp-side-head"><b>画像内容</b><span>${edSecs.length} 组</span></div>
            <div class="ll-wp-nav">${navHtml}</div>
            <div class="ll-wp-side-foot">${esc(hint)}</div>
        </aside>
        <div class="ll-wp-main">
            <div class="ll-wp-main-head">
                <div class="ll-wp-main-titlebox">
                    <button type="button" class="ll-wp-back" data-wp-back>‹ 返回</button>
                    <h3 class="ll-wp-title">${esc(title)}</h3>
                </div>
                <div class="ll-wp-pills"><span class="ll-wp-pill">${esc(activeLabel)}</span></div>
            </div>
            <div class="ll-wp-ed-body">
                ${edSecs.map(([key, label, paths, inner]) => sec(key, label, paths, inner)).join('')}
            </div>
        </div>
    </div>`;
}

function createEditorView(container, opts = {}) {
    ensureStyle();
    const containerEl = resolveContainer(container);
    const root = createRoot(containerEl, 'editor');
    const view = document.createElement('div');
    view.className = 'll-wp-view';
    root.appendChild(view);

    const ctx = {
        profile: normalizeWorldProfile(opts.profile),
        opts,
        activeSec: 'basic',
        mobDetail: false,
        paint: () => {},
    };
    const ac = new AbortController();
    ctx.paint = () => {
        root.classList.toggle('is-detail', Boolean(ctx.mobDetail));
        view.innerHTML = buildEditorHtml(ctx.profile, { ...ctx.opts, activeSec: ctx.activeSec });
        enhanceCustomSelects(view); // 历法/闰法/节日类型等下拉升级为自绘选择器，禁用原生 <select>
    };

    const commit = (nextRaw, guard) => {
        const normalized = normalizeWorldProfile(nextRaw);
        if (typeof guard === 'function' && !guard(normalized)) return false;
        ctx.profile = normalized;
        if (typeof opts.onChange === 'function') opts.onChange(clone(normalized));
        return true;
    };

    const sameCount = (listPath, count) => (normalized) => {
        const arr = listPath(normalized);
        return Array.isArray(arr) && arr.length === count;
    };

    const onTextOrNumber = (ev) => {
        const target = ev.target;
        if (!target || !target.dataset) return;
        const edit = target.dataset.wpEdit;
        if (!edit) return;
        if (target.tagName === 'SELECT' || target.type === 'checkbox') return;
        const i = Number(target.dataset.i);
        const cur = ctx.profile;
        const next = clone(cur);
        let guard = null;

        switch (edit) {
            case 'era': next.era = target.value; break;
            case 'genre': next.genre = target.value; break;
            case 'geography': next.geography = target.value; break;
            case 'tone': next.tone = target.value; break;
            case 'currency-base': next.currencySystem.base = target.value; break;
            case 'denom-name': {
                const row = next.currencySystem.denominations[i];
                if (!row) return;
                row.name = target.value;
                guard = sameCount((p) => p.currencySystem.denominations, cur.currencySystem.denominations.length);
                break;
            }
            case 'denom-symbol': {
                const row = next.currencySystem.denominations[i];
                if (!row) return;
                row.symbol = target.value;
                break;
            }
            case 'denom-rate': {
                const row = next.currencySystem.denominations[i];
                if (!row) return;
                row.rateToBase = Number(target.value);
                guard = sameCount((p) => p.currencySystem.denominations, cur.currencySystem.denominations.length);
                break;
            }
            case 'voucher-name': {
                const row = next.currencySystem.vouchers[i];
                if (!row) return;
                row.name = target.value;
                guard = sameCount((p) => p.currencySystem.vouchers, cur.currencySystem.vouchers.length);
                break;
            }
            case 'voucher-scope': {
                const row = next.currencySystem.vouchers[i];
                if (!row) return;
                row.scope = target.value;
                break;
            }
            case 'voucher-notes': {
                const row = next.currencySystem.vouchers[i];
                if (!row) return;
                row.notes = target.value;
                break;
            }
            case 'cal-era-name': next.calendarSystem.eraName = target.value; break;
            case 'cal-year-offset': next.calendarSystem.yearOffset = Number(target.value); break;
            case 'cal-leap-n': {
                next.calendarSystem.leap = { rule: 'everyN', n: Number(target.value) };
                guard = (p) => p.calendarSystem.leap && p.calendarSystem.leap.rule === 'everyN';
                break;
            }
            case 'cal-month-name': {
                const months = next.calendarSystem.months || (next.calendarSystem.months = []);
                if (!months[i]) return;
                months[i].name = target.value;
                break;
            }
            case 'cal-month-days': {
                const months = next.calendarSystem.months || [];
                if (!months[i]) return;
                months[i].days = Number(target.value);
                guard = sameCount((p) => p.calendarSystem.months || [], (cur.calendarSystem.months || []).length);
                break;
            }
            case 'fest-name': {
                const row = next.festivals[i];
                if (!row) return;
                row.name = target.value;
                guard = sameCount((p) => p.festivals, cur.festivals.length);
                break;
            }
            case 'fest-note': {
                const row = next.festivals[i];
                if (!row) return;
                row.note = target.value;
                break;
            }
            case 'fest-month': {
                const row = next.festivals[i];
                if (!row || !row.date) return;
                row.date.month = Number(target.value);
                guard = sameCount((p) => p.festivals, cur.festivals.length);
                break;
            }
            case 'fest-day': {
                const row = next.festivals[i];
                if (!row || !row.date) return;
                row.date.day = Number(target.value);
                guard = sameCount((p) => p.festivals, cur.festivals.length);
                break;
            }
            case 'fest-greg-month': {
                const row = next.festivals[i];
                if (!row || !row.date) return;
                row.date.gregorianMonth = Number(target.value);
                guard = sameCount((p) => p.festivals, cur.festivals.length);
                break;
            }
            case 'fest-greg-day': {
                const row = next.festivals[i];
                if (!row || !row.date) return;
                row.date.gregorianDay = Number(target.value);
                guard = sameCount((p) => p.festivals, cur.festivals.length);
                break;
            }
            case 'app-label': {
                const appId = target.dataset.app || '';
                if (!appId || appId === 'settings') return;
                const prev = next.appSkin[appId] || { visible: true };
                next.appSkin[appId] = { ...prev, displayLabel: target.value };
                break;
            }
            case 'glossary-from': {
                const entries = Object.entries(cur.glossary);
                if (!entries[i]) return;
                entries[i] = [target.value, entries[i][1]];
                next.glossary = Object.fromEntries(entries);
                guard = (p) => Object.keys(p.glossary).length === Object.keys(cur.glossary).length;
                break;
            }
            case 'glossary-to': {
                const entries = Object.entries(cur.glossary);
                if (!entries[i]) return;
                entries[i] = [entries[i][0], target.value];
                next.glossary = Object.fromEntries(entries);
                guard = (p) => Object.keys(p.glossary).length === Object.keys(cur.glossary).length;
                break;
            }
            case 'titles-user': next.titles.user = target.value; break;
            case 'titles-char': next.titles.char = target.value; break;
            case 'titles-others': next.titles.others = target.value; break;
            default: return;
        }
        commit(next, guard);
    };

    const onChange = (ev) => {
        const target = ev.target;
        if (!target || !target.dataset) return;
        const edit = target.dataset.wpEdit;
        if (!edit) return;
        const i = Number(target.dataset.i);
        const appId = target.dataset.app || '';
        const cur = ctx.profile;
        const next = clone(cur);
        let repaint = false;

        if (edit === 'cal-system') {
            next.calendarSystem.system = target.value;
            repaint = true;
        } else if (edit === 'cal-leap-rule') {
            if (target.value === 'everyN') {
                const prevN = Number(cur.calendarSystem.leap?.n);
                next.calendarSystem.leap = { rule: 'everyN', n: Number.isFinite(prevN) && prevN >= 1 ? prevN : 1 };
            } else {
                next.calendarSystem.leap = { rule: 'none' };
            }
            repaint = true;
        } else if (edit === 'voucher-exchangeable') {
            const row = next.currencySystem.vouchers[i];
            if (!row) return;
            row.exchangeable = target.checked === true;
        } else if (edit === 'fest-type') {
            const row = next.festivals[i];
            if (!row) return;
            row.type = target.value === 'anniversary' ? 'anniversary' : 'festival';
        } else if (edit === 'app-visible') {
            if (!appId || appId === 'settings') return;
            const prev = next.appSkin[appId] || {};
            next.appSkin[appId] = { ...prev, visible: target.checked === true };
            repaint = true;
        } else {
            return;
        }
        if (commit(next)) {
            if (repaint) ctx.paint();
        }
    };

    const onClick = (ev) => {
        const navBtn = ev.target.closest('[data-wp-ednav]');
        if (navBtn) {
            ctx.activeSec = navBtn.dataset.wpEdnav || 'basic';
            ctx.mobDetail = true;
            ctx.paint();
            return;
        }
        if (ev.target.closest('[data-wp-back]')) {
            ctx.mobDetail = false;
            ctx.paint();
            return;
        }
        const btn = ev.target.closest('[data-wp-action]');
        if (!btn) return;
        const action = btn.dataset.wpAction;
        const i = Number(btn.dataset.i);
        const cur = ctx.profile;
        const next = clone(cur);
        let repaint = true;

        switch (action) {
            case 'add-denom': {
                next.currencySystem.denominations.push({ name: '新面额', rateToBase: 1 });
                break;
            }
            case 'del-denom': {
                if (!next.currencySystem.denominations[i]) return;
                next.currencySystem.denominations.splice(i, 1);
                break;
            }
            case 'add-voucher': {
                next.currencySystem.vouchers.push({ name: '新票证', scope: '', notes: '', exchangeable: false });
                break;
            }
            case 'del-voucher': {
                if (!next.currencySystem.vouchers[i]) return;
                next.currencySystem.vouchers.splice(i, 1);
                break;
            }
            case 'add-month': {
                const months = next.calendarSystem.months || (next.calendarSystem.months = []);
                months.push({ name: `第${months.length + 1}月`, days: 30 });
                break;
            }
            case 'del-month': {
                const months = next.calendarSystem.months || [];
                if (!months[i]) return;
                months.splice(i, 1);
                break;
            }
            case 'add-festival': {
                next.festivals.push({ name: '新节日', type: 'festival', date: { rule: 'fixed', month: 1, day: 1 } });
                break;
            }
            case 'del-festival': {
                if (!next.festivals[i]) return;
                next.festivals.splice(i, 1);
                break;
            }
            case 'add-glossary': {
                const entries = Object.entries(cur.glossary);
                let key = '新术语';
                let n = 2;
                const used = new Set(entries.map(([k]) => k));
                while (used.has(key)) key = `新术语${n++}`;
                entries.push([key, '替换词']);
                next.glossary = Object.fromEntries(entries);
                break;
            }
            case 'del-glossary': {
                const entries = Object.entries(cur.glossary);
                if (!entries[i]) return;
                entries.splice(i, 1);
                next.glossary = Object.fromEntries(entries);
                break;
            }
            case 'toggle-lock': {
                const paths = String(btn.dataset.wpLock || '').split(',').map((s) => s.trim()).filter(Boolean);
                if (!paths.length) return;
                const locks = Array.isArray(next.meta.lockedFields) ? next.meta.lockedFields : [];
                const locked = paths.every((p) => isPathLocked(locks, p));
                let updated;
                if (locked) {
                    updated = locks.filter((l) => !paths.some((p) => l === p || l.startsWith(`${p}.`)));
                } else {
                    updated = [...locks, ...paths];
                }
                next.meta.lockedFields = normalizeLockedFields(updated);
                break;
            }
            default:
                return;
        }
        if (commit(next)) {
            if (repaint) ctx.paint();
        }
    };

    view.addEventListener('input', onTextOrNumber, { signal: ac.signal });
    view.addEventListener('change', onChange, { signal: ac.signal });
    view.addEventListener('click', onClick, { signal: ac.signal });

    ctx.paint();
    return {
        root,
        destroy() {
            ac.abort();
            if (root.parentNode === containerEl) containerEl.removeChild(root);
        },
    };
}

// ---------------------------------------------------------------------------
// 对外 API
// ---------------------------------------------------------------------------

/** 在容器内渲染报告视图（覆盖容器内已有的 .ll-wp-root），返回 { root, destroy } */
export function renderWorldProfileReport(container, opts = {}) {
    return createReportView(container, opts);
}

/** 在容器内渲染画像编辑器（覆盖容器内已有的 .ll-wp-root），返回 { root, destroy } */
export function renderWorldProfileEditor(container, opts = {}) {
    return createEditorView(container, opts);
}

/**
 * 挂载统一入口：返回 { renderReport, renderEditor, destroy }。
 * opts 作为默认参数，每次 renderReport / renderEditor 可再传局部覆盖。
 */
export function mountWorldProfileUI(container, opts = {}) {
    const containerEl = resolveContainer(container);
    ensureStyle();
    let reportHandle = null;
    let editorHandle = null;
    const destroyAll = () => {
        if (reportHandle) { reportHandle.destroy(); reportHandle = null; }
        if (editorHandle) { editorHandle.destroy(); editorHandle = null; }
    };
    return {
        renderReport(reportOpts = {}) {
            destroyAll();
            reportHandle = createReportView(containerEl, { ...opts, ...reportOpts });
            return reportHandle;
        },
        renderEditor(editorOpts = {}) {
            destroyAll();
            editorHandle = createEditorView(containerEl, { ...opts, ...editorOpts });
            return editorHandle;
        },
        destroy: destroyAll,
    };
}
