/**
 * ST-LifeLink · L10 世界观画像会话层（D35 接线）
 *
 * 把纯数据层（world-profile*）接到 settings / storage / AI 路由 / 注入与显示派生：
 * - 总开关「世界观自适应」默认关（settings.worldProfile.enabled）；关时派生消费一律回现代默认，
 *   画像本体与手改项保留不删，重开不重烧；
 * - 只做读写、来源收集与提取编排，不碰 DOM、不改 UI；
 * - 画像本体不随单楼重 roll 自动重写（只由手动识别 / 报告应用 / 手改写入）。
 */

import { getSTContext, getActiveChatId, normalizeName, formatMoney } from './utils.js';
import {
    getSettings, saveSettings, WORLDPROFILE_DATA_SOURCES, WORLDPROFILE_DOMAINS, WORLDPROFILE_EXISTING_POLICIES,
    createDefaultWorldProfileSettings,
} from './settings.js';
import { getChatState } from './storage.js';
import { runLifeLinkAi } from './ai-router.js';
import {
    normalizeWorldProfile, createEmptyWorldProfile, buildProfileCacheKey, hashText,
    normalizeDomainList, APP_DEFAULT_LABELS,
} from './world-profile.js';
import { extractWorldProfile, applyReport, collectOpeningText, filterWorldbookEntries } from './world-profile-engine.js';
import { formatCurrencyAmount, listVouchers } from './world-currency.js';

const MAX_KEYWORDS = 12;

function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// ---------------------------------------------------------------------------
// 设置（三层开关）
// ---------------------------------------------------------------------------

export function normalizeWorldProfileSettings(raw) {
    const defs = createDefaultWorldProfileSettings();
    const src = isPlainObject(raw) ? raw : {};
    const out = { ...defs };
    out.enabled = src.enabled === true;
    out.sources = { ...defs.sources };
    if (isPlainObject(src.sources)) {
        for (const k of WORLDPROFILE_DATA_SOURCES) if (typeof src.sources[k] === 'boolean') out.sources[k] = src.sources[k];
    }
    out.domains = { ...defs.domains };
    if (isPlainObject(src.domains)) {
        for (const k of WORLDPROFILE_DOMAINS) if (typeof src.domains[k] === 'boolean') out.domains[k] = src.domains[k];
    }
    out.existingPolicy = WORLDPROFILE_EXISTING_POLICIES.includes(src.existingPolicy) ? src.existingPolicy : defs.existingPolicy;
    for (const nk of ['maxInputChars', 'worldbookMaxEntries', 'worldbookMaxChars']) {
        const n = Number(src[nk]);
        if (Number.isFinite(n) && n > 0) out[nk] = Math.trunc(n);
    }
    return out;
}

export function getWorldProfileSettings() {
    const s = getSettings();
    s.worldProfile = normalizeWorldProfileSettings(s.worldProfile);
    return s.worldProfile;
}

// ---------------------------------------------------------------------------
// 试穿态（内存草稿，零持久化；D7 草稿语义）
// ---------------------------------------------------------------------------
let previewState = null;

function emitPreviewChanged() {
    if (typeof document === 'undefined') return;
    try { document.dispatchEvent(new CustomEvent('ll:world-preview-changed')); } catch { /* ignore */ }
}

function expirePreviewIfNeeded() {
    if (previewState && Date.now() > previewState.deadline) {
        previewState = null;
        emitPreviewChanged();
    }
}

/** 试穿一份识别报告或手改画像，seconds 秒后自动还原；不写 chatState / extensionSettings */
export function startWorldProfilePreview(profile, { domains = null, seconds = 30, chatId = '' } = {}) {
    const clean = normalizeWorldProfile(profile);
    if (!clean) return null;
    const selected = Array.isArray(domains) && domains.length ? domains.slice() : WORLDPROFILE_DOMAINS.slice();
    previewState = {
        profile: clean,
        domains: new Set(selected),
        deadline: Date.now() + Math.max(5, Number(seconds) || 30) * 1000,
        chatId: String(chatId || ''),
    };
    emitPreviewChanged();
    return getWorldPreviewState();
}

export function extendWorldProfilePreview(seconds = 30) {
    expirePreviewIfNeeded();
    if (!previewState) return null;
    previewState.deadline = Date.now() + Math.max(5, Number(seconds) || 30) * 1000;
    emitPreviewChanged();
    return getWorldPreviewState();
}

export function stopWorldProfilePreview() {
    if (!previewState) return false;
    previewState = null;
    emitPreviewChanged();
    return true;
}

export function isWorldProfilePreviewActive() {
    expirePreviewIfNeeded();
    return Boolean(previewState);
}

export function getWorldPreviewState() {
    expirePreviewIfNeeded();
    if (!previewState) return null;
    return {
        active: true,
        domains: [...previewState.domains],
        leftSec: Math.max(0, Math.ceil((previewState.deadline - Date.now()) / 1000)),
        chatId: previewState.chatId,
    };
}

/** 派生消费统一读口：试穿时临时全开，真实设置不动 */
export function getEffectiveWorldSettings() {
    expirePreviewIfNeeded();
    if (!previewState) return getWorldProfileSettings();
    const base = getWorldProfileSettings();
    const domains = {};
    for (const k of WORLDPROFILE_DOMAINS) domains[k] = previewState.domains.has(k);
    return { ...base, enabled: true, domains };
}

export function isWorldProfileEnabled() {
    try { return getWorldProfileSettings().enabled === true; } catch { return false; }
}

export function setWorldProfileEnabled(on) {
    const s = getSettings();
    const next = normalizeWorldProfileSettings(s.worldProfile);
    next.enabled = Boolean(on);
    s.worldProfile = next;
    saveSettings();
    return next.enabled;
}

export function updateWorldProfileSettings(patch = {}) {
    const s = getSettings();
    const base = normalizeWorldProfileSettings(s.worldProfile);
    const p = isPlainObject(patch) ? patch : {};
    const next = normalizeWorldProfileSettings({
        ...base,
        ...p,
        sources: { ...base.sources, ...(isPlainObject(p.sources) ? p.sources : {}) },
        domains: { ...base.domains, ...(isPlainObject(p.domains) ? p.domains : {}) },
    });
    s.worldProfile = next;
    saveSettings();
    return next;
}

// ---------------------------------------------------------------------------
// 会话画像读写（按 chatId 存 chatState.worldProfile / worldProfileMeta）
// ---------------------------------------------------------------------------

export function resolveWorldProfileChatId(chatId = '') {
    const raw = String(chatId || '').trim();
    if (raw) return raw;
    try {
        const id = String(getActiveChatId() || '').trim();
        if (id) return id;
    } catch { /* ignore */ }
    return '__global_sandbox__';
}

/** 真实落盘画像（设置页 / 编辑器状态显示用，不受试穿影响） */
export function loadStoredWorldProfile(chatId = '') {
    try {
        const st = getChatState(resolveWorldProfileChatId(chatId));
        if (!st.worldProfile || typeof st.worldProfile !== 'object') return null;
        return normalizeWorldProfile(st.worldProfile);
    } catch { return null; }
}

/** 派生消费入口：试穿激活时返回内存画像，否则读落盘 */
export function loadWorldProfile(chatId = '') {
    expirePreviewIfNeeded();
    if (previewState) return normalizeWorldProfile(previewState.profile);
    return loadStoredWorldProfile(chatId);
}

export function loadWorldProfileMeta(chatId = '') {
    try {
        const st = getChatState(resolveWorldProfileChatId(chatId));
        return isPlainObject(st.worldProfileMeta) ? { ...st.worldProfileMeta } : null;
    } catch { return null; }
}

/** 派生消费用：总开关关时返回 null（界面与提示词回现代默认） */
export function getEffectiveWorldProfile(chatId = '') {
    expirePreviewIfNeeded();
    if (previewState) return normalizeWorldProfile(previewState.profile);
    if (!isWorldProfileEnabled()) return null;
    return loadStoredWorldProfile(chatId);
}

/**
 * 保存画像。source: 'ai' 识别应用 | 'manual' 手改 | 'preset' 作者预置。
 * 这里落盘不递增 chatState.rev：画像改动不参与正文同步闸门的乐观锁，避免打断生成中的派生动作。
 */
export function saveWorldProfile(profile, { chatId = '', source = 'manual', meta = {} } = {}) {
    const id = resolveWorldProfileChatId(chatId);
    const st = getChatState(id);
    const norm = normalizeWorldProfile(profile || {});
    norm.meta.chatId = id;
    st.worldProfile = norm;
    const src = ['ai', 'manual', 'preset'].includes(source) ? source : 'manual';
    st.worldProfileMeta = {
        cacheKey: norm.meta.cacheKey || '',
        openingId: norm.meta.openingId || '',
        extractedAt: new Date().toISOString(),
        source: src,
        stale: false,
        ...(isPlainObject(meta) ? meta : {}),
    };
    saveSettings();
    return norm;
}

export function clearWorldProfile(chatId = '') {
    const id = resolveWorldProfileChatId(chatId);
    const st = getChatState(id);
    st.worldProfile = null;
    st.worldProfileMeta = null;
    saveSettings();
    return true;
}

// ---------------------------------------------------------------------------
// 来源收集（角色卡 / 世界书 / 开场白）
// ---------------------------------------------------------------------------

function pickCurrentCard(ctx) {
    const chars = Array.isArray(ctx?.characters) ? ctx.characters : null;
    if (!chars || !chars.length) return null;
    const idx = Number(ctx.characterId);
    if (Number.isFinite(idx) && chars[idx]) return chars[idx];
    const name = String(ctx?.name2 || '').trim();
    if (name) {
        const hit = chars.find((c) => normalizeName(c?.name) === normalizeName(name));
        if (hit) return hit;
    }
    return chars[0] || null;
}

/** 宿主世界书条目：拿不到已启用 / 已触发状态时返回 available=false，由调用方退化处理 */
function hostWorldbookEntries(ctx) {
    const cands = [];
    try { cands.push(ctx?.worldInfo, ctx?.world_info); } catch { /* ignore */ }
    try { if (typeof window !== 'undefined' && window) cands.push(window.world_info, window.worldInfo); } catch { /* ignore */ }
    try { if (typeof globalThis !== 'undefined') cands.push(globalThis.world_info, globalThis.worldInfo); } catch { /* ignore */ }
    for (const raw of cands) {
        if (!raw) continue;
        if (Array.isArray(raw)) return { entries: raw, available: true };
        if (typeof raw === 'object') {
            if (Array.isArray(raw.entries)) return { entries: raw.entries, available: true };
            if (raw.entries && typeof raw.entries === 'object') return { entries: Object.values(raw.entries), available: true };
        }
    }
    return { entries: [], available: false };
}

function collectWorldKeywords(ctx) {
    const out = [];
    const push = (v) => {
        const s = String(v ?? '').trim();
        if (!s || out.includes(s) || out.length >= MAX_KEYWORDS) return;
        out.push(s);
    };
    push(ctx?.name2);
    push(ctx?.name1);
    return out;
}

/** 角色卡指纹（与 engine.cardHashOf 同口径：name/description/personality/scenario/first_mes/alternate_greetings） */
function cardFingerprint(card) {
    if (!isPlainObject(card)) return hashText('');
    const data = isPlainObject(card.data) ? card.data : {};
    const pick = (k) => {
        const a = card[k];
        if (typeof a === 'string' && a) return a;
        const b = data[k];
        return typeof b === 'string' ? b : '';
    };
    return hashText(JSON.stringify({
        name: pick('name'),
        description: pick('description'),
        personality: pick('personality'),
        scenario: pick('scenario'),
        first_mes: pick('first_mes'),
        alternate_greetings: card.alternate_greetings ?? data.alternate_greetings ?? [],
    }));
}

/**
 * 收集三源并按三层开关过滤，返回 { sources, meta }：
 * meta 含 chatId / openingId / cardHash / worldbookHash / worldbookAvailable / worldbookUsed / worldbookDropped，
 * 供缓存键与「是否重新识别」提示使用。
 */
export function collectWorldProfileSources({ chatId = '', openingId = 'first', includeStory = false, storyText = '' } = {}) {
    const wp = getWorldProfileSettings();
    const ctx = getSTContext() || {};
    const card = pickCurrentCard(ctx);
    const wb = hostWorldbookEntries(ctx);
    const keywords = collectWorldKeywords(ctx);
    const opening = collectOpeningText(card, openingId || 'first');
    const filtered = wb.available && wp.sources.worldbook
        ? filterWorldbookEntries(wb.entries, { keywords, maxEntries: wp.worldbookMaxEntries, maxChars: wp.worldbookMaxChars })
        : { used: [], dropped: { disabled: 0, untriggered: 0, authorNote: 0, overLimit: 0 }, text: '' };
    const id = resolveWorldProfileChatId(chatId);
    const sources = {
        card: wp.sources.card ? card : null,
        opening: wp.sources.opening ? { id: opening.id, text: opening.text } : { id: opening.id, text: '' },
        worldbookEntries: wp.sources.worldbook ? filtered.used : [],
        keywords,
        chatId: id,
        maxInputChars: wp.maxInputChars,
        worldbookMaxEntries: wp.worldbookMaxEntries,
        worldbookMaxChars: wp.worldbookMaxChars,
    };
    if (includeStory) sources.storyText = String(storyText || '');
    const meta = {
        chatId: id,
        openingId: opening.id,
        cardHash: cardFingerprint(card),
        worldbookHash: hashText(filtered.text),
        worldbookAvailable: wb.available,
        worldbookUsed: filtered.used.length,
        worldbookDropped: filtered.dropped,
        hasCard: Boolean(card),
    };
    return { sources, meta };
}

// ---------------------------------------------------------------------------
// 缓存键与陈旧判定
// ---------------------------------------------------------------------------

export function computeWorldProfileCacheKey({ chatId = '', openingId = 'first', cardHash = '', worldbookHash = '' } = {}) {
    try {
        return buildProfileCacheKey({
            chatId: resolveWorldProfileChatId(chatId),
            openingId: String(openingId || 'first'),
            cardHash: cardHash || hashText(''),
            worldbookHash: worldbookHash || hashText(''),
        });
    } catch { return ''; }
}

export function currentWorldProfileCacheKey(chatId = '', openingId = 'first') {
    const { meta } = collectWorldProfileSources({ chatId, openingId });
    return computeWorldProfileCacheKey({
        chatId: meta.chatId,
        openingId: meta.openingId,
        cardHash: meta.cardHash,
        worldbookHash: meta.worldbookHash,
    });
}

/** 角色卡 / 开场白 / 世界书条目变了 → true（只提示「是否重新识别」，不后台自动重跑） */
export function isWorldProfileStale(chatId = '', openingId = '') {
    const meta = loadWorldProfileMeta(chatId);
    if (!meta || !meta.cacheKey) return false;
    const cur = currentWorldProfileCacheKey(chatId, openingId || meta.openingId || 'first');
    return Boolean(cur) && cur !== meta.cacheKey;
}

export function markWorldProfileStale(chatId = '', stale = true) {
    const id = resolveWorldProfileChatId(chatId);
    const st = getChatState(id);
    if (!isPlainObject(st.worldProfileMeta)) return false;
    st.worldProfileMeta.stale = Boolean(stale);
    saveSettings();
    return st.worldProfileMeta.stale;
}

// ---------------------------------------------------------------------------
// 手动 / 惰性识别与报告应用（不挂自动触发）
// ---------------------------------------------------------------------------

/**
 * 触发一次世界观画像识别（手动按钮 / 惰性调用）。
 * - 走 ai-router 的 worldProfile 任务路由（可被「功能模型分配」改派），不硬编码模型；
 * - callAi 可注入，供单测替换；返回 extractWorldProfile 的 { ok, profile, report, cacheKey } 或 { ok:false, error }。
 */
export async function runWorldProfileExtraction({
    chatId = '', openingId = 'first', includeStory = false, storyText = '',
    existingProfile = undefined, callAi = null,
} = {}) {
    const id = resolveWorldProfileChatId(chatId);
    const wp = getWorldProfileSettings();
    const anySource = wp.sources.card || wp.sources.worldbook || wp.sources.opening || includeStory;
    if (!anySource) return { ok: false, error: '未启用任何数据源（角色卡 / 世界书 / 首楼开场白）' };
    const built = collectWorldProfileSources({ chatId: id, openingId, includeStory, storyText });
    const aiCall = typeof callAi === 'function'
        ? callAi
        : (args) => runLifeLinkAi({
            task: 'worldProfile',
            systemPrompt: args.systemPrompt,
            userPrompt: args.userPrompt,
            temperature: args.temperature,
        });
    const existing = existingProfile !== undefined ? existingProfile : loadWorldProfile(id);
    let res;
    try {
        res = await extractWorldProfile({ sources: built.sources, callAi: aiCall, existingProfile: existing });
    } catch (err) {
        res = { ok: false, error: `世界观画像提取失败：${err?.message || String(err)}` };
    }
    if (!res || !res.ok) return { ...(res || { ok: false, error: '提取失败' }), sourcesMeta: built.meta };
    return { ...res, sourcesMeta: built.meta };
}

/**
 * 应用报告勾选的域：按 selectedDomains 合并进已有画像；已有数据策略 overwrite | fill-empty | skip（放弃）。
 * 未选中的域与 lockedFields 保留；返回 { ok, skipped, profile, applied }。
 */
export function applyWorldProfileExtraction({
    chatId = '', extractedProfile = null, selectedDomains = null, strategy = '', source = 'ai',
} = {}) {
    if (!isPlainObject(extractedProfile)) return { ok: false, error: '缺少提取结果' };
    const id = resolveWorldProfileChatId(chatId);
    const wp = getWorldProfileSettings();
    const existing = loadWorldProfile(id);
    const chosen = selectedDomains === null || selectedDomains === undefined
        ? normalizeDomainList(Object.entries(wp.domains).filter(([, v]) => v).map(([k]) => k))
        : normalizeDomainList(selectedDomains);
    const policy = WORLDPROFILE_EXISTING_POLICIES.includes(strategy)
        ? strategy
        : (wp.existingPolicy || 'fill-empty');
    if (policy === 'skip' && existing) {
        return { ok: true, skipped: true, profile: existing, applied: [] };
    }
    const base = existing ? normalizeWorldProfile(existing) : createEmptyWorldProfile({ chatId: id });
    const incoming = normalizeWorldProfile(extractedProfile);
    const merged = applyReport(base, incoming, chosen, {
        strategy: policy === 'overwrite' ? 'overwrite' : 'fill-empty',
        lockedPaths: base.meta.lockedFields,
    });
    merged.meta.chatId = id;
    merged.meta.openingId = incoming.meta.openingId || merged.meta.openingId || '';
    merged.meta.cacheKey = incoming.meta.cacheKey || merged.meta.cacheKey || '';
    const saved = saveWorldProfile(merged, {
        chatId: id,
        source,
        meta: { cacheKey: merged.meta.cacheKey, openingId: merged.meta.openingId, stale: false },
    });
    return { ok: true, skipped: false, profile: saved, applied: chosen };
}

// ---------------------------------------------------------------------------
// 派生消费（全部先看总开关，「关 = 现代默认」）
// ---------------------------------------------------------------------------

export function getWorldCurrencySystem(chatId = '') {
    const wp = getEffectiveWorldSettings();
    if (!wp.enabled || !wp.domains.currency) return null;
    const p = loadWorldProfile(chatId);
    const cs = p?.currencySystem;
    if (!cs || !Array.isArray(cs.denominations) || !cs.denominations.length) return null;
    return cs;
}

/** 钱包金额按画像面额显示（基准数值不动）；无体系或总开关关返回 ''（调用方回退原显示） */
export function formatWorldCurrency(amountBase, chatId = '', opts = {}) {
    const cs = getWorldCurrencySystem(chatId);
    if (!cs) return '';
    return formatCurrencyAmount(amountBase, cs, opts);
}

/** 统一金额显示：画像启用且货币域开 → 面额显示；否则回退原 formatMoney */
export function formatWorldMoney(amountBase, currency = '¥', chatId = '') {
    const w = formatWorldCurrency(amountBase, chatId);
    return w || formatMoney(amountBase, currency);
}

export function getWorldVouchers(chatId = '') {
    const cs = getWorldCurrencySystem(chatId);
    return cs ? listVouchers(cs) : [];
}

/** App 显示名：settings 永不改名；总开关关 / appSkin 域关返回默认名 */
export function getWorldAppLabel(appId, chatId = '') {
    const id = String(appId || '').trim();
    if (!id) return '';
    const fallback = APP_DEFAULT_LABELS[id] || id;
    if (id === 'settings') return fallback;
    const wp = getEffectiveWorldSettings();
    if (!wp.enabled || !wp.domains.appSkin) return fallback;
    const p = loadWorldProfile(chatId);
    const label = p?.appSkin?.[id]?.displayLabel;
    return label && String(label).trim() ? String(label).trim() : fallback;
}

/** App 可见性：settings 永不隐藏；总开关关 / appSkin 域关一律可见 */
export function isWorldAppVisible(appId, chatId = '') {
    const id = String(appId || '').trim();
    if (!id || id === 'settings') return true;
    const wp = getEffectiveWorldSettings();
    if (!wp.enabled || !wp.domains.appSkin) return true;
    const p = loadWorldProfile(chatId);
    return p?.appSkin?.[id]?.visible !== false;
}

export function getWorldGlossary(chatId = '') {
    const wp = getEffectiveWorldSettings();
    if (!wp.enabled || !wp.domains.glossary) return {};
    const p = loadWorldProfile(chatId);
    const g = p?.glossary;
    if (!isPlainObject(g)) return {};
    return { ...g };
}

/** 术语表替换（长词优先，避免「红包」先被「红」吃掉） */
export function applyWorldGlossary(text, chatId = '') {
    let out = String(text ?? '');
    if (!out) return out;
    const g = getWorldGlossary(chatId);
    const keys = Object.keys(g).filter(Boolean).sort((a, b) => b.length - a.length);
    for (const k of keys) {
        const v = String(g[k] ?? '');
        if (!v || v === k) continue;
        out = out.split(k).join(v);
    }
    return out;
}

/**
 * 注入正文的一行式世界观摘要（时代 / 货币 / 称谓 / 术语 / 应用称呼）。
 * 总开关关或无画像返回 ''，不改调用方原有注入。
 */
export function buildWorldProfileInjectionText(chatId = '') {
    const wp = getEffectiveWorldSettings();
    if (!wp.enabled) return '';
    const p = loadWorldProfile(chatId);
    if (!p) return '';
    const raw = [];
    if (wp.domains.era) {
        const era = [p.era, p.genre, p.geography].filter(Boolean).join(' / ');
        if (era) raw.push(`时代：${era}`);
    }
    if (wp.domains.currency && p.currencySystem.base) {
        const cs = p.currencySystem;
        if (Array.isArray(cs.denominations) && cs.denominations.length) {
            const den = cs.denominations.map((d) => `${d.name}(=${d.rateToBase})`).join('、');
            raw.push(`货币：基准 ${cs.base}；面额 ${den}`);
        } else {
            raw.push(`货币：${cs.base}`);
        }
    }
    if (wp.domains.titles) {
        const t = p.titles || {};
        const tt = [];
        if (t.user) tt.push(`称用户「${t.user}」`);
        if (t.char) tt.push(`称角色「${t.char}」`);
        if (t.others) tt.push(`称他人「${t.others}」`);
        if (tt.length) raw.push(`称谓：${tt.join('，')}`);
    }
    if (wp.domains.glossary) {
        const g = Object.entries(p.glossary || {})
            .filter(([k, v]) => k && v && k !== v)
            .slice(0, 12)
            .map(([k, v]) => `${k}→${v}`);
        if (g.length) raw.push(`术语：${g.join('、')}`);
    }
    if (wp.domains.appSkin) {
        const rename = Object.entries(p.appSkin || {})
            .filter(([id, v]) => id !== 'settings' && v && v.displayLabel && v.displayLabel !== (APP_DEFAULT_LABELS[id] || id))
            .map(([id, v]) => `${APP_DEFAULT_LABELS[id] || id}→${v.displayLabel}`);
        if (rename.length) raw.push(`应用称呼：${rename.join('、')}`);
    }
    if (!raw.length) return '';
    return ['【世界观设定（仅作叙事与称呼依据，勿复述系统格式）】', ...raw].join('\n');
}
