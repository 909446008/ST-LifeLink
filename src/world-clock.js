/**
 * ST-LifeLink · 剧情时钟解析
 * 优先级：MVU 时间变量 > 正文/开场白/场景中出现的日期时间 > 设备当前时间（实时走字）
 * - source = 'device'：尚未从剧情取到时间，界面显示设备实时时间
 * - source = 'story' | 'mvu' | 'manual'：已锁定剧情时间，只随正楼扫描、MVU 或手动推进变化
 */

import { getSTContext } from './utils.js';

const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const LEGACY = { date: '2025-05-01', time: '09:30' };

const pad = (n) => String(n).padStart(2, '0');

export function weekdayOf(dateStr) {
    const m = String(dateStr || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (!m) return '';
    return WEEK[new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDay()];
}

export function deviceWorldTime() {
    const d = new Date();
    const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return { date, weekday: WEEK[d.getDay()], time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}

/**
 * 从任意文本中提取日期与时间（支持 2026-03-14 / 2026年3月14日 / 3月14日 / 14:30 / 下午3点半）
 */
export function parseWorldTimeText(text) {
    const s = String(text || '');
    if (!s.trim()) return null;
    let date = '';
    let time = '';
    const full = s.match(/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*[日号]?/);
    if (full) {
        const mo = Number(full[2]), da = Number(full[3]);
        if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) date = `${full[1]}-${pad(mo)}-${pad(da)}`;
    }
    if (!date) {
        const md = s.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/);
        if (md) {
            const mo = Number(md[1]), da = Number(md[2]);
            if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) date = `${new Date().getFullYear()}-${pad(mo)}-${pad(da)}`;
        }
    }
    const hm = s.match(/(?:^|[^\d])([01]?\d|2[0-3])\s*[:：]\s*([0-5]\d)(?!\d)/);
    if (hm) time = `${pad(Number(hm[1]))}:${hm[2]}`;
    if (!time) {
        const cn = s.match(/(凌晨|早上|上午|中午|下午|傍晚|晚上|深夜)?\s*(\d{1,2})\s*[点時时]\s*(半|(\d{1,2})\s*分?)?/);
        if (cn && Number(cn[2]) <= 24) {
            let h = Number(cn[2]);
            if (/下午|傍晚|晚上/.test(cn[1] || '') && h < 12) h += 12;
            const mi = cn[3] === '半' ? 30 : Math.min(59, Number(cn[4]) || 0);
            time = `${pad(h % 24)}:${pad(mi)}`;
        }
    }
    if (!date && !time) return null;
    return { date, time, weekday: date ? weekdayOf(date) : '' };
}

function collectStoryTexts() {
    const ctx = getSTContext();
    const out = [];
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    for (let i = chat.length - 1; i >= Math.max(0, chat.length - 10); i--) {
        const m = chat[i];
        if (m && !m.is_system) out.push(String(m.mes || ''));
    }
    const ch = ctx?.characters?.[ctx?.characterId];
    if (ch?.first_mes) out.push(String(ch.first_mes));
    if (ch?.scenario) out.push(String(ch.scenario));
    return out;
}

export function resolveInitialWorldTime() {
    for (const t of collectStoryTexts()) {
        const p = parseWorldTimeText(t);
        if (p?.date) {
            return { date: p.date, weekday: p.weekday, time: p.time || '09:00', dayCount: 1, source: 'story' };
        }
    }
    return { ...deviceWorldTime(), dayCount: 1, source: 'device' };
}

/**
 * 旧版本写死的 2025-05-01 09:30 或缺失来源字段时，自动迁移到真实来源
 */
export function ensureWorldTimeSource(st) {
    if (!st) return;
    const wt = st.worldTime;
    if (!wt || typeof wt !== 'object' || !wt.date) { st.worldTime = resolveInitialWorldTime(); return; }
    if (wt.source) return;
    const isLegacy = wt.date === LEGACY.date && wt.time === LEGACY.time && (Number(wt.dayCount) || 1) <= 1;
    if (isLegacy) st.worldTime = resolveInitialWorldTime();
    else wt.source = 'story';
}

/**
 * 读取当前用于展示的剧情时间：设备来源时实时走字，并同步写回（保证各应用拿到的时间一致）
 */
export function refreshLiveWorldTime(st) {
    if (!st?.worldTime) return st?.worldTime;
    if (st.worldTime.source === 'device') {
        const live = deviceWorldTime();
        st.worldTime.date = live.date;
        st.worldTime.weekday = live.weekday;
        st.worldTime.time = live.time;
    }
    return st.worldTime;
}

/**
 * 应用一次剧情时间更新（来自正楼扫描 / MVU / 手动），并锁定为剧情来源
 */
export function applyWorldTimePatch(st, patch, source = 'story') {
    if (!st || !patch) return false;
    const wt = st.worldTime || (st.worldTime = { date: '', weekday: '', time: '', dayCount: 1 });
    let changed = false;
    if (patch.date && patch.date !== wt.date) { wt.date = String(patch.date); changed = true; }
    if (patch.time && patch.time !== wt.time) { wt.time = String(patch.time); changed = true; }
    const wk = patch.weekday || weekdayOf(wt.date);
    if (wk && wk !== wt.weekday) { wt.weekday = wk; changed = true; }
    if (changed || wt.source === 'device') wt.source = source;
    return changed;
}

const dayAdvanceHooks = [];

/**
 * 注册"推进一天"钩子（物流推进、当日日程提醒等）
 */
export function registerDayAdvanceHook(fn) {
    if (typeof fn === 'function') dayAdvanceHooks.push(fn);
}

function shiftDate(dateStr, days) {
    const m = String(dateStr || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (!m) return '';
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(dateStr, days) {
    return shiftDate(dateStr, days);
}

/**
 * 统一推进一天：日期 +1、锁定为手动剧情时间、触发跨应用钩子
 */
export function advanceWorldDay(st, days = 1) {
    if (!st?.worldTime) return null;
    const base = st.worldTime.date && /^\d{4}-/.test(st.worldTime.date) ? st.worldTime.date : deviceWorldTime().date;
    const next = shiftDate(base, days);
    st.worldTime.date = next;
    st.worldTime.weekday = weekdayOf(next);
    st.worldTime.time = st.worldTime.time || '09:00';
    st.worldTime.dayCount = (Number(st.worldTime.dayCount) || 1) + days;
    st.worldTime.source = 'manual';
    const notes = [];
    for (const fn of dayAdvanceHooks) {
        try { const r = fn(st, next); if (r) notes.push(r); } catch { /* ignore */ }
    }
    return { date: next, notes };
}

export function worldTimeSourceLabel(wt) {
    const src = wt?.source || 'story';
    if (src === 'device') return '设备时间';
    if (src === 'mvu') return '变量时间';
    if (src === 'manual') return '手动设定';
    return '剧情时间';
}
