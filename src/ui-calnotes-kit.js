/**
 * ST-LifeLink · 日历 / 备忘录 Apple HIG 三端专属样式与纯函数
 * 样式独立注入、只作用于 .ll-cn-* 命名空间，不与其他会话在途文件共享写入面。
 * 复用 ui-hig-kit.js 的语义组件与 CSS 变量。
 */

import { escapeHtml } from './utils.js';
import { higIcon, installHigStyles, attachHigDividers } from './ui-hig-kit.js';
export { attachHigDividers };

const CN_PATHS = {
    calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 9.5h17M8 3.2v3.6M16 3.2v3.6"/>',
    note: '<path d="M5.5 3.5h9l4.5 4.5v12a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 20V5a1.5 1.5 0 0 1 1.5-1.5Z"/><path d="M14.5 3.5V8h4.5M7.5 12h9M7.5 15.5h9M7.5 19h5"/>',
    chevLeft: '<path d="m14.5 5.5-6.5 6.5 6.5 6.5"/>',
    chevRight: '<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>',
    pin: '<path d="M12 21s-6.5-5.6-6.5-10a6.5 6.5 0 0 1 13 0c0 4.4-6.5 10-6.5 10Z"/><circle cx="12" cy="10.6" r="2.2"/>',
    clock: '<circle cx="12" cy="12" r="8.8"/><path d="M12 7v5.2l3.4 2"/>',
    checklist: '<path d="m4 7.2 1.8 1.8L9 5.8M4 16.2l1.8 1.8L9 14.8M12.5 7.5h7.2M12.5 16.5h7.2"/>',
    listBullet: '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="5" cy="6.5" r="1" fill="currentColor" stroke="none"/><circle cx="5" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="5" cy="17.5" r="1" fill="currentColor" stroke="none"/>',
    table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 4.5v15M15 4.5v15"/>',
    textformat: '<path d="M4 6.5h16M12 6.5v12M8.5 18.5h7"/>',
    pinNote: '<path d="m4.5 12.5 10-7.5 3 3-7.5 10-4.5 1.5 1-4.5-2-2.5Z"/>',
    folder: '<path d="M3.5 6.8a2 2 0 0 1 2-2h4.2l2 2.2h6.8a2 2 0 0 1 2 2v8.2a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V6.8Z"/>',
    sparkleAi: '<path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6-5.6-1.9 5.6-1.9L12 3Z"/><path d="m18.5 16.5.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z"/>',
};

export function cnIcon(name, size = 16) {
    return higIcon(CN_PATHS[name] ? name : ({
        checkmark: 'checkmark', plus: 'plus', search: 'magnifyingglass', ellipsis: 'ellipsis',
        sidebar: 'sidebarLeft', info: 'infoCircle', trash: 'trash', link: 'link', star: 'star',
        clock: 'clock', person: 'person', paperclip: 'paperclip', xmark: 'xmark',
    }[name] || 'info'), size);
}

/** 与全局 HIG 变量一致的系统语义色（accent 变体，非大面积渐变） */
export const CN_COLORS = Object.freeze({
    mine: 'var(--ll-acc, #0a84ff)',
    meet: '#30d158',
    ai: '#bf5af2',
    story: '#ff9f0a',
    todo: '#64d2ff',
});

export function cnCategoryOf(ev) {
    if (ev?.noteId) return 'todo';
    if (ev?.placeId || ev?.placeName) return 'meet';
    if (ev?.source === 'story') return 'story';
    if (ev?.source === 'ai') return 'ai';
    return 'mine';
}

export function cnSourceLabel(ev) {
    if (ev?.noteId) return '待办排程';
    if (ev?.placeId || ev?.placeName) return '行程赴约';
    if (ev?.source === 'story') return '正楼';
    if (ev?.source === 'ai') return 'AI 排程';
    return '我的日历';
}

export function cnPad(n) { return String(n).padStart(2, '0'); }
export function cnDateStr(y, mo, d) { return `${y}-${cnPad(mo)}-${cnPad(d)}`; }
export function cnTodayStr(st) { return String(st?.worldTime?.date || '').slice(0, 10); }

export function cnParseDate(ds) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ds || ''));
    return m ? { y: Number(m[1]), mo: Number(m[2]), d: Number(m[3]) } : null;
}

export function cnAddDays(ds, delta) {
    const p = cnParseDate(ds);
    if (!p) return ds;
    const dt = new Date(p.y, p.mo - 1, p.d + delta);
    return cnDateStr(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
}

export function cnWeekdayCn(ds, short = true) {
    const p = cnParseDate(ds);
    if (!p) return '';
    const names = short ? ['日', '一', '二', '三', '四', '五', '六'] : ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    return names[new Date(p.y, p.mo - 1, p.d).getDay()];
}

/** 周一开头的 7 天 */
export function cnWeekDates(anchor) {
    const p = cnParseDate(anchor);
    if (!p) return [];
    const dt = new Date(p.y, p.mo - 1, p.d);
    const off = (dt.getDay() + 6) % 7;
    return Array.from({ length: 7 }, (_, i) => cnAddDays(anchor, i - off));
}

export function cnMinutesOf(time) {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(time || ''));
    return m ? Math.min(23, Number(m[1])) * 60 + Math.min(59, Number(m[2])) : null;
}

export function cnHourLabel(h, hourStart = 7) {
    return `${cnPad(h)}:00`;
}

/** 自定义复选框：屏蔽宿主 checkbox::after 勾号，使用独立语义图形 */
export function cnCheckbox(checked, label = '', { id = '', title = '' } = {}) {
    return `<label class="ll-cn-cbox"${title ? ` title="${escapeHtml(title)}"` : ''}>
        <input type="checkbox"${id ? ` id="${escapeHtml(id)}"` : ''}${checked ? ' checked' : ''} />
        <i aria-hidden="true">${cnIcon('checkmark', 11)}</i>
        ${label ? `<span>${escapeHtml(label)}</span>` : ''}
    </label>`;
}

const CN_CSS = `
/* ===== Apple HIG 三端：日历 / 备忘录专属结构 ===== */
#ll-overlay .ll-cn-app {
    display: flex; flex-direction: column; height: 100%; min-height: 0; min-width: 0; overflow: hidden;
    font-family: var(--ll-hig-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", sans-serif);
    color: var(--ll-fg); background: var(--ll-bg);
}
#ll-overlay .ll-cn-app button, #ll-overlay .ll-cn-app input, #ll-overlay .ll-cn-app textarea { font-family: inherit; }
#ll-overlay .ll-cn-body { flex: 1 1 auto; min-height: 0; min-width: 0; display: flex; overflow: hidden; }
#ll-overlay .ll-cn-app .ll-hig-rail {
    flex: 0 0 216px; width: 216px; display: flex; flex-direction: column; min-height: 0; overflow-y: auto;
    background: var(--ll-sub); border-right: 1px solid var(--ll-border-soft); padding: 10px 8px;
}
#ll-overlay .ll-cn-app .ll-hig-listpane {
    flex: 0 0 290px; width: 290px; display: flex; flex-direction: column; min-height: 0; min-width: 0;
    overflow: hidden; background: color-mix(in srgb, var(--ll-bg) 93%, var(--ll-sub) 7%);
    border-right: 1px solid var(--ll-border-soft);
}
#ll-overlay .ll-hig-detail { flex: 1 1 auto; min-width: 0; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
#ll-overlay .ll-cn-app .ll-hig-inspector {
    flex: 0 0 300px; width: 300px; display: flex; flex-direction: column; min-height: 0; overflow-y: auto;
    background: color-mix(in srgb, var(--ll-bg) 94%, var(--ll-sub) 6%);
}
#ll-overlay .ll-hig-divider { flex: 0 0 1px; background: var(--ll-border-soft); cursor: col-resize; position: relative; z-index: 2; }
#ll-overlay .ll-hig-divider::after { content: ''; position: absolute; top: 0; bottom: 0; left: -3px; right: -3px; }
#ll-overlay .ll-hig-divider:hover { background: var(--ll-acc); }
#ll-overlay .ll-cn-grp { font-size: max(10.5px, 0.6875rem); font-weight: 600; color: var(--ll-muted); padding: 10px 8px 5px; letter-spacing: .02em; }
#ll-overlay .ll-cn-cat {
    display: flex; align-items: center; gap: 8px; width: 100%; min-height: 34px; padding: 5px 8px;
    border-radius: 7px; cursor: pointer; text-align: left; color: var(--ll-fg); font-size: max(12px, 0.75rem);
}
#ll-overlay .ll-cn-cat:hover { background: color-mix(in srgb, var(--ll-sub) 70%, var(--ll-fg) 6%); }
#ll-overlay .ll-cn-cat.is-on { background: var(--ll-acc-soft); color: var(--ll-acc); font-weight: 600; }
#ll-overlay .ll-cn-cat .ll-cn-dot { width: 9px; height: 9px; border-radius: 50%; flex: 0 0 9px; }
#ll-overlay .ll-cn-cat .ll-cn-cat-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-cn-cat .ll-cn-cat-n { font-size: max(10px, 0.625rem); color: var(--ll-muted); flex: 0 0 auto; }
#ll-overlay .ll-cn-cbox { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; flex: 0 0 auto; font-size: max(11.5px, 0.75rem); }
#ll-overlay .ll-cn-cbox input { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
#ll-overlay .ll-cn-cbox i {
    width: 15px; height: 15px; border-radius: 4px; border: 1.5px solid var(--ll-muted);
    display: inline-flex; align-items: center; justify-content: center; color: transparent; flex: 0 0 auto;
}
#ll-overlay .ll-cn-cbox input:checked + i { background: var(--ll-acc); border-color: var(--ll-acc); color: var(--ll-acc-contrast, #fff); }
#ll-overlay .ll-cn-cbox input:focus-visible + i { box-shadow: 0 0 0 2px var(--ll-acc-soft); }
#ll-overlay .ll-cn-cbox input::before, #ll-overlay .ll-cn-cbox input::after { content: none !important; display: none !important; }

/* 日历主区：工具栏下的周/日时间网格 */
#ll-overlay .ll-cn-cal-subbar {
    flex: 0 0 auto; display: flex; align-items: center; gap: 8px; padding: 8px 12px;
    border-bottom: 1px solid var(--ll-border-soft); font-size: max(12.5px, 0.8125rem); font-weight: 600;
}
#ll-overlay .ll-cn-cal-subbar .ll-cn-span-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-cn-grid-wrap { flex: 1 1 auto; min-height: 0; overflow: auto; position: relative; }
#ll-overlay .ll-cn-timegrid { display: grid; position: relative; min-width: 100%; }
#ll-overlay .ll-cn-timegutter { flex: 0 0 46px; width: 46px; position: relative; background: var(--ll-bg); }
#ll-overlay .ll-cn-hourlabel { position: absolute; right: 7px; transform: translateY(-50%); font-size: max(10px, 0.625rem); color: var(--ll-muted); }
#ll-overlay .ll-cn-daycol { position: relative; border-left: 1px solid var(--ll-border-soft); min-width: 0; }
#ll-overlay .ll-cn-dayhead {
    position: sticky; top: 0; z-index: 3; display: flex; flex-direction: column; align-items: center; gap: 1px;
    padding: 6px 2px; background: var(--ll-bg); border-bottom: 1px solid var(--ll-border-soft);
}
#ll-overlay .ll-cn-dayhead small { font-size: max(10px, 0.625rem); color: var(--ll-muted); }
#ll-overlay .ll-cn-dayhead b { font-size: max(13px, 0.875rem); line-height: 1.1; }
#ll-overlay .ll-cn-dayhead.is-today b { width: 24px; height: 24px; border-radius: 50%; background: var(--ll-acc); color: var(--ll-acc-contrast, #fff); display: inline-flex; align-items: center; justify-content: center; }
#ll-overlay .ll-cn-gridbody { position: relative; }
#ll-overlay .ll-cn-hourline { position: absolute; left: 0; right: 0; height: 1px; background: var(--ll-border-soft); opacity: .7; pointer-events: none; }
#ll-overlay .ll-cn-slot { position: absolute; left: 0; right: 0; cursor: pointer; }
#ll-overlay .ll-cn-slot:hover { background: color-mix(in srgb, var(--ll-acc) 6%, transparent); }
#ll-overlay .ll-cn-ev {
    position: absolute; left: 3px; right: 3px; z-index: 2; border-radius: 6px; padding: 4px 6px;
    background: color-mix(in srgb, var(--cn-ev-color) 18%, var(--ll-card));
    border-left: 3px solid var(--cn-ev-color); overflow: hidden; cursor: pointer;
    display: flex; flex-direction: column; gap: 1px;
}
#ll-overlay .ll-cn-ev:hover { filter: brightness(1.04); }
#ll-overlay .ll-cn-ev.is-sel { box-shadow: 0 0 0 2px var(--ll-acc); }
#ll-overlay .ll-cn-ev.is-dragging { opacity: .72; cursor: grabbing; }
#ll-overlay .ll-cn-ev b { font-size: max(11px, 0.6875rem); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-cn-ev small { font-size: max(10px, 0.625rem); color: var(--ll-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-cn-nowline { position: absolute; left: 0; right: 0; height: 1.5px; background: #ff453a; z-index: 4; pointer-events: none; }
#ll-overlay .ll-cn-nowline::before { content: ''; position: absolute; left: -3px; top: -3px; width: 7px; height: 7px; border-radius: 50%; background: #ff453a; }

/* 月 / 年网格（主区视图，不进侧栏） */
#ll-overlay .ll-cn-month { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; overflow: auto; padding: 0 12px 12px; }
#ll-overlay .ll-cn-month-wk { display: grid; grid-template-columns: repeat(7, 1fr); padding: 6px 0; font-size: max(10.5px, 0.6875rem); color: var(--ll-muted); text-align: center; }
#ll-overlay .ll-cn-month-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); grid-auto-rows: minmax(74px, auto); gap: 1px; background: var(--ll-border-soft); border: 1px solid var(--ll-border-soft); border-radius: 8px; overflow: hidden; }
#ll-overlay .ll-cn-mcell { background: var(--ll-bg); padding: 5px 5px 4px; display: flex; flex-direction: column; gap: 3px; min-width: 0; cursor: pointer; }
#ll-overlay .ll-cn-mcell:hover { background: var(--ll-sub); }
#ll-overlay .ll-cn-mcell.is-empty { background: color-mix(in srgb, var(--ll-sub) 60%, var(--ll-bg)); cursor: default; }
#ll-overlay .ll-cn-mcell .ll-cn-mday { font-size: max(11px, 0.6875rem); color: var(--ll-muted); display: inline-flex; align-items: center; justify-content: flex-end; }
#ll-overlay .ll-cn-mcell.is-today .ll-cn-mday b { width: 20px; height: 20px; border-radius: 50%; background: var(--ll-acc); color: var(--ll-acc-contrast, #fff); display: inline-flex; align-items: center; justify-content: center; }
#ll-overlay .ll-cn-mev { display: flex; align-items: center; gap: 4px; min-width: 0; padding: 2px 4px; border-radius: 4px; font-size: max(10px, 0.625rem); background: color-mix(in srgb, var(--cn-ev-color) 16%, var(--ll-card)); border-left: 2px solid var(--cn-ev-color); }
#ll-overlay .ll-cn-mev span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-cn-year { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 12px; display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 12px; align-content: start; }
#ll-overlay .ll-cn-ym { border: 1px solid var(--ll-border-soft); border-radius: 10px; padding: 9px; background: var(--ll-bg); cursor: pointer; }
#ll-overlay .ll-cn-ym:hover { border-color: var(--ll-acc); }
#ll-overlay .ll-cn-ym b { font-size: max(12px, 0.75rem); }
#ll-overlay .ll-cn-ym-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; margin-top: 6px; }
#ll-overlay .ll-cn-ym-d { aspect-ratio: 1; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: max(9.5px, 0.6rem); color: var(--ll-muted); }
#ll-overlay .ll-cn-ym-d.has-ev { background: var(--ll-acc-soft); color: var(--ll-acc); font-weight: 700; }
#ll-overlay .ll-cn-ym-d.is-today { background: var(--ll-acc); color: var(--ll-acc-contrast, #fff); }

/* 右栏 Inspector：表单纵向 */
#ll-overlay .ll-cn-insp-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 11px 12px; border-bottom: 1px solid var(--ll-border-soft); font-size: max(12.5px, 0.8125rem); font-weight: 600; }
#ll-overlay .ll-cn-form { display: flex; flex-direction: column; gap: 10px; padding: 12px; }
#ll-overlay .ll-cn-field { display: flex; flex-direction: column; gap: 4px; font-size: max(11px, 0.6875rem); color: var(--ll-muted); }
#ll-overlay .ll-cn-field input, #ll-overlay .ll-cn-field textarea, #ll-overlay .ll-cn-field select {
    width: 100%; box-sizing: border-box; padding: 7px 9px; border-radius: 7px; border: 1px solid var(--ll-border-soft);
    background: var(--ll-card); color: var(--ll-fg); font-size: max(12px, 0.75rem); outline: none;
}
#ll-overlay .ll-cn-field input:focus, #ll-overlay .ll-cn-field textarea:focus, #ll-overlay .ll-cn-field select:focus { border-color: var(--ll-acc); }
#ll-overlay .ll-cn-field textarea { resize: vertical; min-height: 64px; }
#ll-overlay .ll-cn-field-row { display: grid; grid-template-columns: 1fr 100px; gap: 8px; }
#ll-overlay .ll-cn-insp-acts { display: flex; gap: 6px; flex-wrap: wrap; padding: 0 12px 12px; }
#ll-overlay .ll-cn-src-chip { display: inline-flex; align-items: center; gap: 3px; font-size: max(10px, 0.625rem); padding: 2px 7px; border-radius: 999px; background: var(--ll-acc-soft); color: var(--ll-acc); }
#ll-overlay .ll-cn-empty { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 7px; padding: 22px; text-align: center; color: var(--ll-muted); font-size: max(12.5px, 0.8125rem); }
#ll-overlay .ll-cn-empty small { font-size: max(11px, 0.6875rem); opacity: .82; }

/* 备忘录三栏 */
#ll-overlay .ll-cn-folder {
    display: flex; align-items: center; gap: 8px; width: 100%; min-height: 36px; padding: 6px 9px;
    border-radius: 8px; cursor: pointer; text-align: left; color: var(--ll-fg); font-size: max(12px, 0.75rem);
}
#ll-overlay .ll-cn-folder:hover { background: color-mix(in srgb, var(--ll-sub) 70%, var(--ll-fg) 6%); }
#ll-overlay .ll-cn-folder.is-on { background: var(--ll-acc-soft); color: var(--ll-acc); font-weight: 600; }
#ll-overlay .ll-cn-folder .ll-cn-cat-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-cn-ntlist { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 6px; }
#ll-overlay .ll-cn-ntrow {
    display: flex; flex-direction: column; gap: 3px; width: 100%; text-align: left; padding: 9px 10px;
    border-radius: 8px; cursor: pointer; border: none; background: transparent; color: var(--ll-fg);
}
#ll-overlay .ll-cn-ntrow:hover { background: var(--ll-sub); }
#ll-overlay .ll-cn-ntrow.is-on { background: var(--ll-acc-soft); }
#ll-overlay .ll-cn-ntrow.is-on .ll-cn-nt-title { color: var(--ll-acc); }
#ll-overlay .ll-cn-nt-title { font-size: max(12.5px, 0.8125rem); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: flex; align-items: center; gap: 5px; }
#ll-overlay .ll-cn-nt-title span { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-cn-nt-sub { font-size: max(11px, 0.6875rem); color: var(--ll-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-cn-nt-meta { display: flex; align-items: center; gap: 6px; font-size: max(10px, 0.625rem); color: var(--ll-muted); }
#ll-overlay .ll-cn-nt-ai { padding: 1px 5px; border-radius: 999px; background: rgba(191,90,242,.16); color: #bf5af2; }
#ll-overlay .ll-cn-editor { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
#ll-overlay .ll-cn-ed-bar {
    flex: 0 0 auto; display: flex; align-items: center; gap: 4px; padding: 6px 12px;
    border-bottom: 1px solid var(--ll-border-soft); background: var(--ll-bg);
}
#ll-overlay .ll-cn-ed-date { flex: 1 1 auto; text-align: right; font-size: max(10.5px, 0.6875rem); color: var(--ll-muted); }
#ll-overlay .ll-cn-ed-body { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; padding: 14px 18px; gap: 8px; overflow: auto; }
#ll-overlay .ll-cn-ed-title {
    border: none; outline: none; background: transparent; color: var(--ll-fg);
    font-size: max(19px, 1.25rem); font-weight: 700; line-height: 1.3; width: 100%;
}
#ll-overlay .ll-cn-ed-text {
    flex: 1 1 auto; min-height: 140px; border: none; outline: none; resize: none; background: transparent;
    color: var(--ll-fg); font-size: max(13px, 0.875rem); line-height: 1.7; width: 100%;
}
#ll-overlay .ll-cn-ed-foot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding-top: 8px; border-top: 1px solid var(--ll-border-soft); font-size: max(11px, 0.6875rem); color: var(--ll-muted); }

/* iPadOS NavigationSplitView：侧栏加宽承载文件夹与列表 */
#ll-overlay .ll-cn-app[data-hig="tablet"] .ll-hig-rail { flex-basis: 280px; width: 280px; }
#ll-overlay .ll-cn-app[data-hig="tablet"] .ll-cn-listpane { display: none !important; }
#ll-overlay .ll-cn-app[data-hig="phone"] .ll-hig-detail { flex: 1 1 auto; }
#ll-overlay .ll-cn-app[data-hig="phone"][data-stage="list"] > .ll-hig-listpane { display: flex !important; flex: 1 1 auto; width: auto; border-right: none; }
#ll-overlay .ll-cn-app[data-hig="phone"][data-stage="detail"] > .ll-hig-listpane { display: none !important; }
#ll-overlay .ll-cn-app[data-hig="phone"][data-stage="list"] .ll-hig-detail { display: none !important; }
#ll-overlay .ll-cn-app[data-hig="phone"][data-stage="detail"] .ll-hig-inspector { display: flex !important; flex: 1 1 auto; width: auto; border-left: none; }
#ll-overlay .ll-cn-app .ll-hig-tb-trailing .ll-hig-search { flex: 0 1 160px; width: 160px; }
#ll-overlay .ll-cn-app[data-hig="phone"] .ll-cn-month-grid { grid-auto-rows: minmax(56px, auto); }
#ll-overlay .ll-cn-app[data-hig="phone"] .ll-cn-cal-subbar { flex-wrap: wrap; }
`;

let installed = false;
export function installCalNotesStyles() {
    if (installed || typeof document === 'undefined') return;
    installHigStyles();
    if (document.getElementById('ll-cn-native-style')) { installed = true; return; }
    const style = document.createElement('style');
    style.id = 'll-cn-native-style';
    style.textContent = CN_CSS;
    document.head.appendChild(style);
    installed = true;
}
