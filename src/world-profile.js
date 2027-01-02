/**
 * ST-LifeLink · L10 世界观画像纯数据层（D35）
 *
 * 本模块只做数据归一化、缓存键、合并、域选择应用、差异与冲突检测、序列化，
 * 不读写 storage / settings，不触碰 DOM，不依赖酒馆上下文。
 * 导出 / 导入的 JSON 统一带 schema 标记，便于集成方做版本校验。
 */

export const WORLD_PROFILE_VERSION = 1;
export const WORLD_PROFILE_SCHEMA = 'st-lifelink.worldProfile';

/** appSkin 允许的 appId 白名单（与 ui-shell APPS 一致；settings 永不隐藏、永不改名） */
export const APP_WHITELIST = Object.freeze([
    'wechat', 'qq', 'tieba', 'douyin', 'contacts', 'calendar',
    'notes', 'taobao', 'xianyu', 'wallet', 'settings',
]);

/** 默认显示名（仅用于 UI 占位与读取默认值，真实显示名始终以 appSkin.displayLabel 覆盖） */
export const APP_DEFAULT_LABELS = Object.freeze({
    wechat: '微信', qq: 'QQ', tieba: '贴吧', douyin: '抖音', contacts: '通讯录',
    calendar: '日历', notes: '备忘录', taobao: '淘宝', xianyu: '闲鱼', wallet: '钱包',
    map: '地图', ride: '打车', food: '外卖', mvu: '角色卡变量', settings: '设置',
});

/** 来源权重默认值（仅作冲突取舍参考，四源之和为 1） */
export const DEFAULT_SOURCE_WEIGHTS = Object.freeze({
    card: 0.3,
    opening: 0.25,
    worldbook: 0.3,
    story: 0.15,
});

/**
 * 应用域 → 画像顶层字段映射。
 * era 域同时覆盖 era / genre / geography；其余域与字段一一对应。
 */
export const DOMAIN_FIELDS = Object.freeze({
    era: ['era', 'genre', 'geography'],
    calendar: ['calendarSystem'],
    currency: ['currencySystem'],
    priceAnchors: ['priceAnchors'],
    appSkin: ['appSkin'],
    glossary: ['glossary'],
    titles: ['titles'],
    tone: ['tone'],
    delivery: ['delivery'],
    places: ['places'],
    festivals: ['festivals'],
});

export const WORLD_PROFILE_DOMAINS = Object.freeze(Object.keys(DOMAIN_FIELDS));

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const EVIDENCE_SOURCES = ['card', 'opening', 'worldbook', 'story', 'manual'];

function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isDangerKey(k) {
    return DANGEROUS_KEYS.has(k);
}

function clone(v) {
    if (v === undefined) return undefined;
    if (v === null || typeof v !== 'object') return v;
    try { return structuredClone(v); } catch { return JSON.parse(JSON.stringify(v)); }
}

function str(v, max = 400) {
    if (typeof v !== 'string' && typeof v !== 'number') return '';
    return String(v).trim().slice(0, max);
}

function intOr(v, fallback, min = -Infinity, max = Infinity) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    const i = Math.trunc(n);
    return Math.min(max, Math.max(min, i));
}

function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
}

function safeEntries(obj) {
    const out = [];
    for (const k of Object.keys(obj)) {
        if (isDangerKey(k)) continue;
        out.push([k, obj[k]]);
    }
    return out;
}

// ---------------------------------------------------------------------------
// 各域归一化
// ---------------------------------------------------------------------------

function normalizeCalendar(raw) {
    const src = isPlainObject(raw) ? raw : {};
    const system = ['gregorian', 'lunar', 'custom'].includes(src.system) ? src.system : 'gregorian';
    const out = {
        system,
        eraName: str(src.eraName, 40),
        yearOffset: intOr(src.yearOffset, 0, -99999, 99999),
    };
    let months = [];
    if (Array.isArray(src.months)) {
        for (const m of src.months) {
            if (!isPlainObject(m)) continue;
            const name = str(m.name, 20) || `${months.length + 1}月`;
            const days = intOr(m.days, 0, 0, 99);
            if (days < 1) continue;
            months.push({ name, days });
            if (months.length >= 24) break;
        }
    }
    if (system === 'custom' || months.length) out.months = months;
    let leap = { rule: 'none' };
    if (isPlainObject(src.leap) && src.leap.rule === 'everyN') {
        const n = intOr(src.leap.n, 0, 0, 100);
        if (n >= 1) leap = { rule: 'everyN', n };
    }
    out.leap = leap;
    if (Array.isArray(src.weekdayNames)) {
        const names = src.weekdayNames.map((x) => str(x, 12)).filter(Boolean).slice(0, 14);
        if (names.length) out.weekdayNames = names;
    }
    return out;
}

function normalizeFestivalDate(raw) {
    if (!isPlainObject(raw)) return null;
    if (raw.rule === 'fixed') {
        const month = intOr(raw.month, 0, 0, 99);
        const day = intOr(raw.day, 0, 0, 99);
        if (month >= 1 && month <= 24 && day >= 1 && day <= 99) return { rule: 'fixed', month, day };
        return null;
    }
    if (raw.gregorianMonth !== undefined || raw.gregorianDay !== undefined) {
        const gm = intOr(raw.gregorianMonth, 0, 0, 99);
        const gd = intOr(raw.gregorianDay, 0, 0, 99);
        if (gm >= 1 && gm <= 12 && gd >= 1 && gd <= 31) return { gregorianMonth: gm, gregorianDay: gd };
        return null;
    }
    const month = intOr(raw.month, 0, 0, 99);
    const day = intOr(raw.day, 0, 0, 99);
    if (month >= 1 && month <= 24 && day >= 1 && day <= 99) return { month, day };
    return null;
}

function normalizeFestivals(rawFestivals, rawAnniversaries) {
    const out = [];
    const seenIds = new Set();
    const push = (f, defaultType) => {
        if (!isPlainObject(f)) return;
        const name = str(f.name, 40);
        if (!name) return;
        const date = normalizeFestivalDate(f.date);
        if (!date) return;
        const type = f.type === 'anniversary' || f.type === 'festival' ? f.type : defaultType;
        let baseId = str(f.id, 60);
        if (!baseId) {
            const m = date.month ?? date.gregorianMonth ?? 0;
            const d = date.day ?? date.gregorianDay ?? 0;
            baseId = `${type}_${m}_${d}_${name}`;
        }
        let id = baseId;
        let k = 2;
        while (seenIds.has(id)) id = `${baseId}_${k++}`;
        seenIds.add(id);
        const item = { id, name, date, type };
        const note = str(f.note, 160);
        if (note) item.note = note;
        out.push(item);
    };
    if (Array.isArray(rawFestivals)) for (const f of rawFestivals) push(f, 'festival');
    // anniversaries 并入 festivals，用 type 区分
    if (Array.isArray(rawAnniversaries)) for (const f of rawAnniversaries) push(f, 'anniversary');
    return out.slice(0, 120);
}

function normalizeCurrency(raw) {
    const src = isPlainObject(raw) ? raw : {};
    const base = str(src.base, 20);
    const denominations = [];
    const denIds = new Set();
    if (Array.isArray(src.denominations)) {
        for (const d of src.denominations) {
            if (!isPlainObject(d) || denominations.length >= 30) continue;
            const name = str(d.name, 20);
            const rate = Number(d.rateToBase);
            if (!name || !Number.isFinite(rate) || rate <= 0) continue;
            let id = str(d.id, 40);
            if (!id) id = `den_${denominations.length + 1}`;
            let unique = id;
            let k = 2;
            while (denIds.has(unique)) unique = `${id}_${k++}`;
            denIds.add(unique);
            const item = { id: unique, name, rateToBase: rate };
            const symbol = str(d.symbol, 8);
            if (symbol) item.symbol = symbol;
            denominations.push(item);
        }
    }
    const vouchers = [];
    const voucherIds = new Set();
    if (Array.isArray(src.vouchers)) {
        for (const v of src.vouchers) {
            if (!isPlainObject(v) || vouchers.length >= 30) continue;
            const name = str(v.name, 30);
            if (!name) continue;
            let id = str(v.id, 40);
            if (!id) id = `voucher_${vouchers.length + 1}`;
            let unique = id;
            let k = 2;
            while (voucherIds.has(unique)) unique = `${id}_${k++}`;
            voucherIds.add(unique);
            vouchers.push({
                id: unique,
                name,
                scope: str(v.scope, 80),
                notes: str(v.notes, 160),
                exchangeable: v.exchangeable === true,
            });
        }
    }
    const source = ['ai', 'manual', 'preset'].includes(src.source) ? src.source : 'ai';
    return {
        base,
        denominations,
        vouchers,
        source,
        lockedFields: normalizeLockedFields(src.lockedFields),
    };
}

function normalizePriceAnchors(raw) {
    const out = {};
    if (!isPlainObject(raw)) return out;
    let count = 0;
    for (const [rawKey, v] of safeEntries(raw)) {
        if (count >= 80) break;
        const key = str(rawKey, 40);
        if (!key) continue;
        if (isPlainObject(v)) {
            const amt = Number(v.amountBase);
            if (!Number.isFinite(amt)) continue;
            out[key] = { label: str(v.label, 40) || key, amountBase: Math.max(0, amt) };
        } else {
            const amt = Number(v);
            if (!Number.isFinite(amt)) continue;
            out[key] = { label: key, amountBase: Math.max(0, amt) };
        }
        count++;
    }
    return out;
}

function normalizeAppSkin(raw) {
    const src = isPlainObject(raw) ? raw : {};
    const out = {};
    for (const appId of APP_WHITELIST) {
        if (appId === 'settings') {
            // 强制规则：设置永不隐藏、永不改名，也不保留 iconStyle
            out.settings = { visible: true };
            continue;
        }
        const entry = src[appId];
        if (!isPlainObject(entry)) continue;
        const normalized = { visible: entry.visible !== false };
        const label = str(entry.displayLabel, 20);
        if (label) normalized.displayLabel = label;
        const icon = str(entry.iconStyle, 20);
        if (icon) normalized.iconStyle = icon;
        out[appId] = normalized;
    }
    return out;
}

function normalizeGlossary(raw) {
    const out = {};
    if (!isPlainObject(raw)) return out;
    let count = 0;
    for (const [k, v] of safeEntries(raw)) {
        if (count >= 200) break;
        const from = str(k, 30);
        const to = str(v, 40);
        if (!from || !to) continue;
        out[from] = to;
        count++;
    }
    return out;
}

function normalizeTitles(raw) {
    if (typeof raw === 'string') return { user: '', char: '', others: str(raw, 40) };
    const src = isPlainObject(raw) ? raw : {};
    return {
        user: str(src.user ?? src.me, 40),
        char: str(src.char ?? src.assistant ?? src.ai, 40),
        others: str(src.others ?? src.other, 40),
    };
}

/**
 * delivery：消息投递延迟配置（依赖 L6 分钟时钟，v1 只存不用）。
 * - mode: 'instant'（即时，默认）| 'delayed'（按剧情节拍延迟）
 * - delayMinutes: 基础延迟分钟数（0–1440）
 * - perApp: 可选，按白名单 appId 覆盖延迟分钟数
 * - note: 文字说明（如「飞鸽传书半日可达」）
 */
function normalizeDelivery(raw) {
    const src = isPlainObject(raw) ? raw : {};
    const mode = src.mode === 'delayed' ? 'delayed' : 'instant';
    const delayMinutes = intOr(src.delayMinutes, 0, 0, 1440);
    const out = { mode, delayMinutes, note: str(src.note, 120) };
    if (isPlainObject(src.perApp)) {
        const perApp = {};
        for (const appId of APP_WHITELIST) {
            const n = Number(src.perApp[appId]);
            if (Number.isFinite(n) && n >= 0) perApp[appId] = clamp(Math.trunc(n), 0, 1440);
        }
        if (Object.keys(perApp).length) out.perApp = perApp;
    }
    return out;
}

function normalizePlaces(raw) {
    const out = [];
    const ids = new Set();
    if (!Array.isArray(raw)) return out;
    for (const p of raw) {
        if (!isPlainObject(p) || out.length >= 60) continue;
        const name = str(p.name, 40);
        if (!name) continue;
        let baseId = str(p.id, 40) || `place_${out.length + 1}`;
        let id = baseId;
        let k = 2;
        while (ids.has(id)) id = `${baseId}_${k++}`;
        ids.add(id);
        out.push({
            id,
            name,
            kind: str(p.kind, 20) || 'other',
            x: clamp(Math.round(Number.isFinite(Number(p.x)) ? Number(p.x) : 500), 0, 1000),
            y: clamp(Math.round(Number.isFinite(Number(p.y)) ? Number(p.y) : 500), 0, 1000),
        });
    }
    return out;
}

function normalizeEvidence(raw) {
    const out = [];
    if (!Array.isArray(raw)) return out;
    for (const e of raw) {
        if (!isPlainObject(e) || out.length >= 60) continue;
        const domain = str(e.domain, 30);
        const source = EVIDENCE_SOURCES.includes(e.source) ? e.source : '';
        if (!domain || !source) continue;
        const item = { domain, source };
        const quote = str(e.quote, 200);
        if (quote) item.quote = quote;
        out.push(item);
    }
    return out;
}

export function normalizeLockedFields(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for (const f of raw) {
        if (out.length >= 100) break;
        const p = str(f, 80);
        if (!p || seen.has(p)) continue;
        if (!/^[A-Za-z0-9_.[\]-]+$/.test(p)) continue;
        seen.add(p);
        out.push(p);
    }
    return out;
}

export function normalizeSourceWeights(raw) {
    const src = isPlainObject(raw) ? raw : {};
    const out = { ...DEFAULT_SOURCE_WEIGHTS };
    for (const key of ['card', 'opening', 'worldbook', 'story']) {
        const n = Number(src[key]);
        if (Number.isFinite(n) && n >= 0 && n <= 100) out[key] = n;
    }
    return out;
}

/**
 * 归一化世界画像：
 * - 未知顶层字段丢弃、未知 appId 丢弃、未知字段丢弃；
 * - appSkin.settings 强制恢复为 { visible: true }，不认 displayLabel / iconStyle；
 * - 返回全新对象，不修改入参。
 */
export function normalizeWorldProfile(raw) {
    const src = isPlainObject(raw) ? raw : {};
    const calSrc = isPlainObject(src.calendarSystem) ? src.calendarSystem : src.calendar;
    const curSrc = isPlainObject(src.currencySystem) ? src.currencySystem : src.currency;
    const metaSrc = isPlainObject(src.meta) ? src.meta : {};
    return {
        era: str(src.era, 80),
        genre: str(src.genre, 80),
        geography: str(src.geography, 120),
        calendarSystem: normalizeCalendar(calSrc),
        festivals: normalizeFestivals(src.festivals, src.anniversaries),
        currencySystem: normalizeCurrency(curSrc),
        priceAnchors: normalizePriceAnchors(src.priceAnchors),
        appSkin: normalizeAppSkin(src.appSkin),
        glossary: normalizeGlossary(src.glossary),
        titles: normalizeTitles(src.titles),
        tone: str(src.tone, 200),
        delivery: normalizeDelivery(src.delivery),
        places: normalizePlaces(src.places),
        evidence: normalizeEvidence(src.evidence),
        meta: {
            profileVersion: WORLD_PROFILE_VERSION,
            chatId: str(metaSrc.chatId, 120),
            openingId: str(metaSrc.openingId, 80),
            cacheKey: str(metaSrc.cacheKey, 80),
            generatedAt: str(metaSrc.generatedAt, 40),
            sourceWeights: normalizeSourceWeights(metaSrc.sourceWeights),
            lockedFields: normalizeLockedFields(metaSrc.lockedFields ?? src.lockedFields),
        },
    };
}

/** 创建带指定 meta 的空画像 */
export function createEmptyWorldProfile(meta = {}) {
    return normalizeWorldProfile({ meta });
}

/** 归一化选中的域列表：接受数组 / Set / { domain: true }，过滤未知域名并保序去重 */
export function normalizeDomainList(selectedDomains) {
    const raw = [];
    if (Array.isArray(selectedDomains)) raw.push(...selectedDomains);
    else if (selectedDomains instanceof Set) raw.push(...selectedDomains);
    else if (isPlainObject(selectedDomains)) {
        for (const [k, v] of Object.entries(selectedDomains)) if (v) raw.push(k);
    }
    const out = [];
    for (const d of raw) {
        const key = String(d ?? '').trim();
        if (DOMAIN_FIELDS[key] && !out.includes(key)) out.push(key);
    }
    return out;
}

// ---------------------------------------------------------------------------
// 锁路径 / 缓存键
// ---------------------------------------------------------------------------

/** 路径是否被锁定：精确匹配或锁定父路径（如锁 'appSkin.qq' 覆盖 'appSkin.qq.displayLabel'） */
export function isPathLocked(lockedPaths, path) {
    if (!path || !Array.isArray(lockedPaths) || !lockedPaths.length) return false;
    for (const raw of lockedPaths) {
        const lock = String(raw ?? '').trim();
        if (!lock) continue;
        if (path === lock || path.startsWith(`${lock}.`)) return true;
    }
    return false;
}

function fnv1a32(text, seed = 0x811c9dc5) {
    let h = seed >>> 0;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
}

/** 纯 JS 确定性文本 hash（FNV-1a 双种子，16 位十六进制），不依赖 crypto */
export function hashText(text) {
    const s = String(text ?? '');
    const a = fnv1a32(s, 0x811c9dc5);
    const b = fnv1a32(s, 0x9e3779b9);
    return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/**
 * 画像缓存键：chatId + openingId + 角色卡 hash + 世界书条目 hash，四项全部参与。
 * 缺任一项（空 / 仅空白）直接抛错。
 */
export function buildProfileCacheKey({ chatId, openingId, cardHash, worldbookHash } = {}) {
    const parts = { chatId, openingId, cardHash, worldbookHash };
    const missing = Object.keys(parts).filter((k) => !String(parts[k] ?? '').trim());
    if (missing.length) throw new Error(`buildProfileCacheKey 缺少必填项：${missing.join('、')}`);
    const payload = JSON.stringify([
        String(chatId).trim(),
        String(openingId).trim(),
        String(cardHash).trim(),
        String(worldbookHash).trim(),
    ]);
    const h1 = fnv1a32(payload, 0x811c9dc5);
    const h2 = fnv1a32(payload, 0x9e3779b9);
    const h3 = fnv1a32(payload.split('').reverse().join(''), 0x85ebca6b) & 0xffff;
    return `wp_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}${h3.toString(16).padStart(4, '0')}`;
}

// ---------------------------------------------------------------------------
// 合并
// ---------------------------------------------------------------------------

function isNonEmptyValue(v) {
    if (v === null || v === undefined) return false;
    if (typeof v === 'string') return v.trim().length > 0;
    if (Array.isArray(v)) return v.length > 0;
    return true;
}

function pickDefined(flags, normalized) {
    const out = {};
    for (const [key, present] of flags) {
        if (!present) continue;
        if (!Object.prototype.hasOwnProperty.call(normalized, key)) continue;
        out[key] = clone(normalized[key]);
    }
    return out;
}

/**
 * 按入参实际给出的字段构造合并补丁（避免部分入参被归一化默认值污染），
 * 让 mergeProfiles 的 overwrite 只覆盖显式提供的字段。
 */
function buildPatchFromRaw(raw) {
    if (!isPlainObject(raw)) return {};
    const norm = normalizeWorldProfile(raw);
    const patch = {};
    const has = (k) => Object.prototype.hasOwnProperty.call(raw, k);
    if (has('era')) patch.era = norm.era;
    if (has('genre')) patch.genre = norm.genre;
    if (has('geography')) patch.geography = norm.geography;
    if (has('tone')) patch.tone = norm.tone;
    if (has('calendarSystem') || has('calendar')) {
        const rc = isPlainObject(raw.calendarSystem) ? raw.calendarSystem : (isPlainObject(raw.calendar) ? raw.calendar : {});
        patch.calendarSystem = pickDefined([
            ['system', rc.system !== undefined],
            ['eraName', rc.eraName !== undefined],
            ['yearOffset', rc.yearOffset !== undefined],
            ['months', rc.months !== undefined],
            ['leap', rc.leap !== undefined],
            ['weekdayNames', rc.weekdayNames !== undefined],
        ], norm.calendarSystem);
    }
    if (has('festivals') || has('anniversaries')) patch.festivals = norm.festivals;
    if (has('currencySystem') || has('currency')) {
        const rc = isPlainObject(raw.currencySystem) ? raw.currencySystem : (isPlainObject(raw.currency) ? raw.currency : {});
        patch.currencySystem = pickDefined([
            ['base', rc.base !== undefined],
            ['denominations', rc.denominations !== undefined],
            ['vouchers', rc.vouchers !== undefined],
            ['source', rc.source !== undefined],
            ['lockedFields', rc.lockedFields !== undefined],
        ], norm.currencySystem);
    }
    if (has('priceAnchors')) patch.priceAnchors = norm.priceAnchors;
    if (has('appSkin')) patch.appSkin = norm.appSkin;
    if (has('glossary')) patch.glossary = norm.glossary;
    if (has('titles')) {
        const rt = isPlainObject(raw.titles) ? raw.titles : {};
        patch.titles = pickDefined([
            ['user', rt.user !== undefined || rt.me !== undefined],
            ['char', rt.char !== undefined || rt.assistant !== undefined || rt.ai !== undefined],
            ['others', rt.others !== undefined || rt.other !== undefined],
        ], norm.titles);
    }
    if (has('delivery')) {
        const rd = isPlainObject(raw.delivery) ? raw.delivery : {};
        patch.delivery = pickDefined([
            ['mode', rd.mode !== undefined],
            ['delayMinutes', rd.delayMinutes !== undefined],
            ['perApp', rd.perApp !== undefined],
            ['note', rd.note !== undefined],
        ], norm.delivery);
    }
    if (has('places')) patch.places = norm.places;
    if (has('evidence')) patch.evidence = norm.evidence;
    if (has('meta') || has('lockedFields')) {
        const rm = isPlainObject(raw.meta) ? raw.meta : {};
        const metaPatch = pickDefined([
            ['profileVersion', rm.profileVersion !== undefined],
            ['chatId', rm.chatId !== undefined],
            ['openingId', rm.openingId !== undefined],
            ['cacheKey', rm.cacheKey !== undefined],
            ['generatedAt', rm.generatedAt !== undefined],
            ['sourceWeights', rm.sourceWeights !== undefined],
            ['lockedFields', rm.lockedFields !== undefined || raw.lockedFields !== undefined],
        ], norm.meta);
        if (Object.keys(metaPatch).length) patch.meta = metaPatch;
    }
    return patch;
}

function isReplaceContainer(path) {
    if (!path) return false;
    if (path === 'appSkin' || path === 'glossary' || path === 'priceAnchors') return true;
    if (/^appSkin\.[A-Za-z0-9_]+$/.test(path)) return true;
    if (/^priceAnchors\.[^.]+$/.test(path)) return true;
    if (/\.perApp$/.test(path)) return true;
    return false;
}

function mergePatch(base, patch, path, ctx) {
    if (isPlainObject(base) && isPlainObject(patch)) {
        const out = {};
        const isReplace = isReplaceContainer(path);
        const keys = new Set([...Object.keys(base), ...Object.keys(patch)]);
        for (const k of keys) {
            if (isDangerKey(k)) continue;
            const childPath = path ? `${path}.${k}` : k;
            const inBase = Object.prototype.hasOwnProperty.call(base, k);
            const inPatch = Object.prototype.hasOwnProperty.call(patch, k);
            const locked = isPathLocked(ctx.lockedPaths, childPath);
            if (!inPatch) {
                if (locked || isReplace === false || ctx.strategy !== 'overwrite') {
                    if (inBase) out[k] = clone(base[k]);
                }
                continue;
            }
            if (locked) {
                if (inBase) out[k] = clone(base[k]);
                continue;
            }
            if (!inBase) {
                out[k] = clone(patch[k]);
                continue;
            }
            out[k] = mergePatch(base[k], patch[k], childPath, ctx);
        }
        return out;
    }
    if (path && isPathLocked(ctx.lockedPaths, path)) return clone(base);
    if (ctx.strategy === 'overwrite') return clone(patch);
    return isNonEmptyValue(base) ? clone(base) : clone(patch);
}

/**
 * 合并两份画像，返回全新对象：
 * - strategy = 'fill-empty'：只补 base 为空（空串 / 空数组 / 空对象）的字段；
 * - strategy = 'overwrite'：覆盖补丁中给出的未锁字段（未给出的字段保留 base）；
 * - lockedPaths（以及 base.meta.lockedFields）命中的路径永远保留 base；
 * - appSkin / glossary / priceAnchors / delivery.perApp 为字典型容器，overwrite 时以补丁为准（保留锁定项）；
 * - meta.lockedFields 始终取并集。
 */
export function mergeProfiles(base, incoming, { strategy = 'fill-empty', lockedPaths = [] } = {}) {
    const baseNorm = normalizeWorldProfile(base);
    const incNorm = normalizeWorldProfile(incoming);
    const st = strategy === 'overwrite' ? 'overwrite' : 'fill-empty';
    const extraLocks = normalizeLockedFields(Array.isArray(lockedPaths) ? lockedPaths : []);
    const locks = normalizeLockedFields([...baseNorm.meta.lockedFields, ...extraLocks]);
    const patch = buildPatchFromRaw(incoming);
    const merged = mergePatch(baseNorm, patch, '', { strategy: st, lockedPaths: locks });
    const result = normalizeWorldProfile(merged);
    result.meta.lockedFields = normalizeLockedFields([
        ...baseNorm.meta.lockedFields,
        ...incNorm.meta.lockedFields,
        ...extraLocks,
    ]);
    return result;
}

/**
 * 按选中的域合并 extracted 到 existing：未选中的域完全保留 existing；
 * 选中域内部仍走 merge 的锁与策略（existing.meta.lockedFields 与 opts.lockedPaths 生效）；
 * meta 始终沿用 existing（不被提取结果覆盖）。
 */
export function applySelectedDomains(existing, extracted, selectedDomains, opts = {}) {
    const baseNorm = normalizeWorldProfile(existing);
    const incNorm = normalizeWorldProfile(extracted);
    const selected = normalizeDomainList(selectedDomains);
    const patch = {};
    for (const domain of selected) {
        for (const field of DOMAIN_FIELDS[domain] || []) {
            patch[field] = clone(incNorm[field]);
        }
    }
    const strategy = opts.strategy === 'overwrite' ? 'overwrite' : 'fill-empty';
    const extraLocks = normalizeLockedFields(Array.isArray(opts.lockedPaths) ? opts.lockedPaths : []);
    const locks = normalizeLockedFields([...baseNorm.meta.lockedFields, ...extraLocks]);
    const merged = Object.keys(patch).length
        ? mergePatch(baseNorm, patch, '', { strategy, lockedPaths: locks })
        : clone(baseNorm);
    const result = normalizeWorldProfile(merged);
    result.meta = {
        ...clone(baseNorm.meta),
        lockedFields: normalizeLockedFields([...baseNorm.meta.lockedFields, ...extraLocks]),
    };
    return normalizeWorldProfile(result);
}

// ---------------------------------------------------------------------------
// 差异与冲突
// ---------------------------------------------------------------------------

function topDomainOf(path) {
    const idx = path.indexOf('.');
    return idx < 0 ? path : path.slice(0, idx);
}

function deepEqualJson(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * 对比前后两份画像，返回 [{ domain, path, before, after }]：
 * - 对象逐层下钻；数组与标量整体比较；
 * - domain 为顶层字段名（如 currencySystem / appSkin / era）；
 * - 不修改入参，返回值全部为独立副本。
 */
export function diffProfiles(before, after) {
    const a = normalizeWorldProfile(before);
    const b = normalizeWorldProfile(after);
    const out = [];
    const walk = (x, y, path) => {
        if (isPlainObject(x) && isPlainObject(y)) {
            const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
            for (const k of keys) {
                if (isDangerKey(k)) continue;
                const cp = path ? `${path}.${k}` : k;
                const inX = Object.prototype.hasOwnProperty.call(x, k);
                const inY = Object.prototype.hasOwnProperty.call(y, k);
                if (!inX) {
                    out.push({ domain: topDomainOf(cp), path: cp, before: undefined, after: clone(y[k]) });
                    continue;
                }
                if (!inY) {
                    out.push({ domain: topDomainOf(cp), path: cp, before: clone(x[k]), after: undefined });
                    continue;
                }
                if (isPlainObject(x[k]) && isPlainObject(y[k])) walk(x[k], y[k], cp);
                else if (!deepEqualJson(x[k], y[k])) {
                    out.push({ domain: topDomainOf(cp), path: cp, before: clone(x[k]), after: clone(y[k]) });
                }
            }
            return;
        }
        if (!deepEqualJson(x, y)) out.push({ domain: topDomainOf(path), path, before: clone(x), after: clone(y) });
    };
    walk(a, b, '');
    return out;
}

const CONFLICT_FIELDS = [
    {
        field: 'era',
        get: (p) => {
            if (typeof p === 'string') return str(p, 200);
            return isPlainObject(p) ? str(p.era, 200) : '';
        },
    },
    {
        field: 'currencySystem.base',
        get: (p) => {
            if (!isPlainObject(p)) return '';
            const c = isPlainObject(p.currencySystem) ? p.currencySystem : (isPlainObject(p.currency) ? p.currency : null);
            return c ? str(c.base, 60) : '';
        },
    },
    {
        field: 'calendarSystem.system',
        get: (p) => {
            if (!isPlainObject(p)) return '';
            const c = isPlainObject(p.calendarSystem) ? p.calendarSystem : (isPlainObject(p.calendar) ? p.calendar : null);
            return c ? str(c.system, 20).toLowerCase() : '';
        },
    },
];

/**
 * 检测三源（card / opening / worldbook / story）在 era、currency.base、calendar.system
 * 三处的取值冲突；只列候选，不做自动合并。
 */
export function detectSourceConflicts(sourcesProfile) {
    const src = isPlainObject(sourcesProfile) ? sourcesProfile : {};
    const out = [];
    for (const { field, get } of CONFLICT_FIELDS) {
        const candidates = [];
        for (const source of ['card', 'opening', 'worldbook', 'story']) {
            if (!Object.prototype.hasOwnProperty.call(src, source)) continue;
            const value = get(src[source]);
            if (value) candidates.push({ source, value });
        }
        const distinct = new Set(candidates.map((c) => c.value.toLowerCase()));
        if (distinct.size > 1) out.push({ field, candidates });
    }
    return out;
}

// ---------------------------------------------------------------------------
// 导出 / 导入
// ---------------------------------------------------------------------------

/** 导出带 schema 标记的 JSON 文本（含空两格缩进，便于人工阅读） */
export function serializeProfile(profile) {
    return JSON.stringify({
        schema: WORLD_PROFILE_SCHEMA,
        schemaVersion: WORLD_PROFILE_VERSION,
        exportedAt: new Date().toISOString(),
        profile: normalizeWorldProfile(profile),
    }, null, 2);
}

/** 导入 JSON 文本，校验 schema 与版本；失败抛出可读错误，成功返回归一化画像 */
export function deserializeProfile(jsonText) {
    let obj;
    try {
        obj = JSON.parse(String(jsonText ?? ''));
    } catch (err) {
        throw new Error(`画像 JSON 解析失败：${err.message}`);
    }
    if (!isPlainObject(obj)) throw new Error('画像 JSON 顶层必须是对象');
    if (obj.schema !== WORLD_PROFILE_SCHEMA) {
        throw new Error(`画像 JSON 缺少 schema 标记（应为 ${WORLD_PROFILE_SCHEMA}）`);
    }
    if (obj.schemaVersion !== undefined) {
        if (typeof obj.schemaVersion !== 'number' || !Number.isFinite(obj.schemaVersion) || obj.schemaVersion < 1) {
            throw new Error(`画像 JSON 版本号非法：${String(obj.schemaVersion)}`);
        }
        if (obj.schemaVersion > WORLD_PROFILE_VERSION) {
            throw new Error(`画像 JSON 版本不受支持：${obj.schemaVersion}（当前最高支持 ${WORLD_PROFILE_VERSION}）`);
        }
    }
    if (!isPlainObject(obj.profile)) throw new Error('画像 JSON 缺少 profile 对象');
    return normalizeWorldProfile(obj.profile);
}
