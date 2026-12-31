/**
 * ST-LifeLink · L10 世界历法纯函数（零依赖）
 *
 * - gregorian：按公历解析，返回纪年 / 月 / 日 / 月名 / 星期；
 * - custom：按 months 数组换算年内天数，支持 leap.everyN（纪年数值能被 n 整除的年份为闰年，
 *   闰年在最后一个月末尾加 1 天）；纪年显示 = 年份 + yearOffset，前加 eraName；
 * - lunar：不做假计算，统一返回 { ok: false, reason: 'lunar-not-computed' }。
 */

const DEFAULT_WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const pad2 = (n) => String(n).padStart(2, '0');

function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function parseDateString(dateStr) {
    const m = String(dateStr ?? '').match(/^(\d{1,4})-(\d{1,2})-(\d{1,2})$/);
    if (!m) return null;
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
    return { year, month, day };
}

function formatDateString(year, month, day) {
    return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

function normalizeMonths(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const m of raw) {
        if (!isPlainObject(m)) continue;
        const days = Math.trunc(Number(m.days));
        if (!Number.isFinite(days) || days < 1 || days > 99) continue;
        const name = String(m.name ?? '').trim() || `${out.length + 1}月`;
        out.push({ name, days });
        if (out.length >= 24) break;
    }
    return out;
}

function normalizeWeekNames(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.map((x) => String(x ?? '').trim()).filter(Boolean).slice(0, 14);
}

function resolveLeap(leap) {
    if (isPlainObject(leap) && leap.rule === 'everyN') {
        const n = Math.trunc(Number(leap.n));
        if (Number.isFinite(n) && n >= 1 && n <= 100) return { rule: 'everyN', n };
    }
    return { rule: 'none' };
}

/** 闰年判定规则：纪年数值能被 n 整除即闰年（rule 非 everyN 恒为 false） */
export function isCustomLeapYear(year, leap) {
    const rule = resolveLeap(leap);
    if (rule.rule !== 'everyN') return false;
    return Math.abs(Math.trunc(Number(year))) % rule.n === 0;
}

function getDaysInMonth(year, monthIndex, months, leap) {
    const base = months[monthIndex]?.days ?? 0;
    const last = monthIndex === months.length - 1;
    return base + (last && isCustomLeapYear(year, leap) ? 1 : 0);
}

function getDaysInYear(year, months, leap) {
    let total = 0;
    for (let i = 0; i < months.length; i++) total += getDaysInMonth(year, i, months, leap);
    return total;
}

function resolveCustomDate(d, cal) {
    const months = normalizeMonths(cal.months);
    if (!months.length) return { ok: false, reason: 'custom-months-missing' };
    if (d.month < 1 || d.month > months.length) return { ok: false, reason: 'month-out-of-range' };
    const leap = resolveLeap(cal.leap);
    const daysInMonth = getDaysInMonth(d.year, d.month - 1, months, leap);
    if (d.day < 1 || d.day > daysInMonth) return { ok: false, reason: 'day-out-of-range' };
    let dayOfYear = d.day;
    for (let i = 0; i < d.month - 1; i++) dayOfYear += getDaysInMonth(d.year, i, months, leap);
    const daysInYear = getDaysInYear(d.year, months, leap);
    const isLeapYear = isCustomLeapYear(d.year, leap);
    const offsetRaw = Number(cal.yearOffset);
    const yearOffset = Number.isFinite(offsetRaw) ? Math.trunc(offsetRaw) : 0;
    const eraName = String(cal.eraName ?? '').trim();
    const eraYear = d.year + yearOffset;
    const monthName = months[d.month - 1].name;
    const weekNames = normalizeWeekNames(cal.weekdayNames);
    const result = {
        ok: true,
        system: 'custom',
        year: d.year,
        month: d.month,
        day: d.day,
        monthName,
        dayOfYear,
        daysInYear,
        isLeapYear,
        eraName,
        eraYear,
        label: `${eraName ? `${eraName} ` : ''}${eraYear}年 ${monthName}${d.day}日`,
    };
    if (weekNames.length) result.weekday = weekNames[(dayOfYear - 1) % weekNames.length];
    return result;
}

function resolveGregorianDate(d, cal) {
    const jsMonth = d.month - 1;
    const dt = new Date(0);
    dt.setUTCFullYear(d.year, jsMonth, d.day);
    dt.setUTCHours(0, 0, 0, 0);
    const valid = d.month >= 1 && d.month <= 12 && d.day >= 1
        && dt.getUTCFullYear() === d.year
        && dt.getUTCMonth() === jsMonth
        && dt.getUTCDate() === d.day;
    if (!valid) return { ok: false, reason: 'invalid-gregorian-date' };
    const customWeek = normalizeWeekNames(cal.weekdayNames);
    const weekNames = customWeek.length === 7 ? customWeek : DEFAULT_WEEKDAYS;
    const offsetRaw = Number(cal.yearOffset);
    const yearOffset = Number.isFinite(offsetRaw) ? Math.trunc(offsetRaw) : 0;
    const eraName = String(cal.eraName ?? '').trim();
    const eraYear = d.year + yearOffset;
    const startOfYear = new Date(0);
    startOfYear.setUTCFullYear(d.year, 0, 1);
    startOfYear.setUTCHours(0, 0, 0, 0);
    const dayOfYear = Math.round((dt.getTime() - startOfYear.getTime()) / 86400000) + 1;
    return {
        ok: true,
        system: 'gregorian',
        year: d.year,
        month: d.month,
        day: d.day,
        monthName: `${d.month}月`,
        weekday: weekNames[dt.getUTCDay()],
        dayOfYear,
        daysInYear: (d.year % 4 === 0 && d.year % 100 !== 0) || d.year % 400 === 0 ? 366 : 365,
        isLeapYear: (d.year % 4 === 0 && d.year % 100 !== 0) || d.year % 400 === 0,
        eraName,
        eraYear,
        label: `${eraName ? `${eraName} ` : ''}${eraYear}年${d.month}月${d.day}日`,
    };
}

/**
 * 解析世界日期（基于剧情时间 worldTime = { date: 'YYYY-MM-DD', time }）。
 * 返回 { ok: true, ... } 或 { ok: false, reason }，绝不抛错。
 */
export function resolveWorldDate(worldTime, calendarSystem) {
    const cal = isPlainObject(calendarSystem) ? calendarSystem : {};
    const system = ['gregorian', 'lunar', 'custom'].includes(cal.system) ? cal.system : 'gregorian';
    const rawDate = typeof worldTime === 'string' ? worldTime : worldTime?.date;
    const d = parseDateString(rawDate);
    if (!d) return { ok: false, reason: 'invalid-world-date' };
    if (system === 'lunar') return { ok: false, reason: 'lunar-not-computed' };
    if (system === 'custom') return resolveCustomDate(d, cal);
    return resolveGregorianDate(d, cal);
}

function festivalDateMatches(festival, rawDate, resolvedMonth, resolvedDay, system) {
    const date = isPlainObject(festival?.date) ? festival.date : null;
    if (!date) return false;
    if (date.gregorianMonth !== undefined || date.gregorianDay !== undefined) {
        const gm = Math.trunc(Number(date.gregorianMonth));
        const gd = Math.trunc(Number(date.gregorianDay));
        if (!Number.isFinite(gm) || !Number.isFinite(gd)) return false;
        // 公历绝对日期：直接按日期串本身的年月日数字匹配
        return rawDate.month === gm && rawDate.day === gd;
    }
    const month = Math.trunc(Number(date.month));
    const day = Math.trunc(Number(date.day));
    if (!Number.isFinite(month) || !Number.isFinite(day)) return false;
    if (system === 'custom') return resolvedMonth === month && resolvedDay === day;
    return rawDate.month === month && rawDate.day === day;
}

/**
 * 匹配某一天命中的节日 / 纪念日（含 type / name）。
 * - { month, day } / { rule: 'fixed', month, day }：按当前历法的月日匹配（公历即公历月日，自定义历法即自定义月日）；
 * - { gregorianMonth, gregorianDay }：按日期串本身的公历数字匹配；
 * - lunar：不计算，返回 []。
 */
export function getFestivalsForDate(worldTime, profile) {
    const prof = isPlainObject(profile) ? profile : {};
    const cal = isPlainObject(prof.calendarSystem) ? prof.calendarSystem : {};
    const system = ['gregorian', 'lunar', 'custom'].includes(cal.system) ? cal.system : 'gregorian';
    const rawDate = parseDateString(typeof worldTime === 'string' ? worldTime : worldTime?.date);
    if (!rawDate) return [];
    if (system === 'lunar') return [];
    let resolvedMonth = rawDate.month;
    let resolvedDay = rawDate.day;
    if (system === 'custom') {
        const resolved = resolveWorldDate(worldTime, cal);
        if (!resolved.ok) return [];
        resolvedMonth = resolved.month;
        resolvedDay = resolved.day;
    }
    const festivals = Array.isArray(prof.festivals) ? prof.festivals : [];
    const out = [];
    for (const f of festivals) {
        if (!isPlainObject(f)) continue;
        if (!festivalDateMatches(f, rawDate, resolvedMonth, resolvedDay, system)) continue;
        const item = {
            id: String(f.id ?? ''),
            name: String(f.name ?? ''),
            type: f.type === 'anniversary' ? 'anniversary' : 'festival',
            date: { ...f.date },
        };
        if (f.note) item.note = String(f.note);
        out.push(item);
    }
    return out;
}

function shiftGregorianDate(d, offset) {
    const dt = new Date(0);
    dt.setUTCFullYear(d.year, d.month - 1, d.day + offset);
    dt.setUTCHours(0, 0, 0, 0);
    return formatDateString(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

function shiftCustomDate(d, offset, cal) {
    const months = normalizeMonths(cal.months);
    if (!months.length) return '';
    const leap = resolveLeap(cal.leap);
    let dayOfYear = d.day;
    for (let i = 0; i < d.month - 1; i++) dayOfYear += getDaysInMonth(d.year, i, months, leap);
    let year = d.year;
    let ordinal = dayOfYear + offset;
    let guard = 0;
    while (guard++ < 200) {
        const yearDays = getDaysInYear(year, months, leap);
        if (ordinal <= yearDays) break;
        ordinal -= yearDays;
        year += 1;
    }
    while (ordinal < 1) {
        year -= 1;
        ordinal += getDaysInYear(year, months, leap);
    }
    let monthIndex = 0;
    while (monthIndex < months.length - 1) {
        const dim = getDaysInMonth(year, monthIndex, months, leap);
        if (ordinal <= dim) break;
        ordinal -= dim;
        monthIndex += 1;
    }
    return formatDateString(year, monthIndex + 1, ordinal);
}

/**
 * 从当前世界日期往后（含当天）找最近的 limit 个节日 / 纪念日，返回
 * [{ id, name, type, note?, date: 'YYYY-MM-DD', daysUntil, ... }]。
 * - 支持 gregorian 与 custom（最多向后扫一个自然年）；lunar 不支持换算，返回 []。
 */
export function nextFestivals(worldTime, profile, limit = 3) {
    const prof = isPlainObject(profile) ? profile : {};
    const cal = isPlainObject(prof.calendarSystem) ? prof.calendarSystem : {};
    const system = ['gregorian', 'lunar', 'custom'].includes(cal.system) ? cal.system : 'gregorian';
    const max = Math.max(0, Math.trunc(Number(limit) || 0));
    if (max <= 0) return [];
    if (system === 'lunar') return [];
    const start = parseDateString(typeof worldTime === 'string' ? worldTime : worldTime?.date);
    if (!start) return [];
    const startResolved = resolveWorldDate(worldTime, cal);
    if (!startResolved.ok) return [];
    const festivals = Array.isArray(prof.festivals) ? prof.festivals : [];
    if (!festivals.length) return [];
    const span = system === 'custom' ? Math.max(1, startResolved.daysInYear || 366) : 366;
    const found = [];
    const seen = new Set();
    for (let offset = 0; offset < span && found.length < max; offset++) {
        const dateStr = system === 'custom'
            ? shiftCustomDate(start, offset, cal)
            : shiftGregorianDate(start, offset);
        if (!dateStr) break;
        const matches = getFestivalsForDate({ date: dateStr }, prof);
        for (const m of matches) {
            const key = `${m.id}|${m.name}|${dateStr}`;
            if (seen.has(key)) continue;
            seen.add(key);
            found.push({ ...m, date: dateStr, daysUntil: offset });
            if (found.length >= max) break;
        }
    }
    return found.slice(0, max);
}
