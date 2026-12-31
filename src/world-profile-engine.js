/**
 * ST-LifeLink · L10 世界观画像提取引擎（纯函数 + 可注入 callAi）
 *
 * 约束：
 * - 不 import settings.js / storage.js / ui-shell.js，不写存储、不保存任何东西；
 * - 只 import ./utils.js 的 parseJsonLoose 与 ./world-profile*.js；
 * - 所有导出函数都不向外抛未捕获异常（extractWorldProfile 永不 reject）。
 */

import { parseJsonLoose } from './utils.js';
import {
    normalizeWorldProfile,
    normalizeLockedFields,
    normalizeSourceWeights,
    createEmptyWorldProfile,
    buildProfileCacheKey,
    hashText,
    diffProfiles,
    detectSourceConflicts,
    applySelectedDomains,
} from './world-profile.js';
import { buildWorldProfilePrompts } from './world-profile-prompts.js';

const AUTHOR_NOTE_RE = /作者注释|作者注|作者的话|author\s*note|author'?s\s*note|注释|\booc\b|out\s*of\s*character/i;

function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function keyListOf(entry) {
    const out = [];
    const pushRaw = (raw) => {
        if (Array.isArray(raw)) {
            for (const k of raw) {
                const s = String(k ?? '').trim();
                if (s) out.push(s);
            }
        } else if (typeof raw === 'string') {
            for (const part of raw.split(/[,，、;；\n]/)) {
                const s = part.trim();
                if (s) out.push(s);
            }
        }
    };
    if (entry && typeof entry === 'object') {
        pushRaw(entry.keys);
        if (!out.length) pushRaw(entry.key);
    }
    return out;
}

/**
 * 筛选世界书条目：
 * - 只保留 enabled !== false（且 disable !== true）的条目；
 * - 排除 comment 含「作者注释 / author note / 注释 / OOC」等标记的条目；
 * - constant === true 或 keys 命中 keywords（大小写不敏感，子串匹配，双向包含）；
 * - 按原顺序截断到 maxEntries / maxChars 上限。
 * 返回 { used, dropped: { disabled, untriggered, authorNote, overLimit }, text }。
 */
export function filterWorldbookEntries(entries, { keywords = [], maxEntries = 20, maxChars = 6000 } = {}) {
    const list = Array.isArray(entries) ? entries : [];
    const maxCount = Math.max(0, Math.trunc(Number(maxEntries) || 0));
    const charCap = Math.max(0, Math.trunc(Number(maxChars) || 0));
    const kws = (Array.isArray(keywords) ? keywords : [])
        .map((k) => String(k ?? '').trim().toLowerCase())
        .filter(Boolean);
    const used = [];
    const dropped = { disabled: 0, untriggered: 0, authorNote: 0, overLimit: 0 };
    let totalChars = 0;

    for (const raw of list) {
        if (!raw || typeof raw !== 'object') continue;
        if (raw.enabled === false || raw.disable === true) { dropped.disabled++; continue; }
        const comment = String(raw.comment ?? '');
        if (comment && AUTHOR_NOTE_RE.test(comment)) { dropped.authorNote++; continue; }
        const keys = keyListOf(raw);
        const constant = raw.constant === true;
        let hit = constant;
        if (!hit && kws.length && keys.length) {
            const lowerKeys = keys.map((k) => k.toLowerCase());
            hit = kws.some((kw) => lowerKeys.some((k) => k.includes(kw) || kw.includes(k)));
        }
        if (!hit) { dropped.untriggered++; continue; }
        if (used.length >= maxCount || totalChars >= charCap) { dropped.overLimit++; continue; }
        const name = String(raw.name ?? raw.uid ?? `条目 ${used.length + 1}`).trim();
        let content = String(raw.content ?? '').trim();
        if (!content) { dropped.untriggered++; continue; }
        if (content.length > charCap - totalChars) {
            if (used.length === 0) {
                content = content.slice(0, charCap);
            } else {
                dropped.overLimit++;
                continue;
            }
        }
        totalChars += content.length;
        used.push({
            uid: raw.uid ?? null,
            name,
            content,
            constant,
            keys,
        });
    }

    const text = used.map((e) => `【${e.name}】\n${e.content}`).join('\n\n');
    return { used, dropped, text };
}

function openingListFromRaw(raw) {
    if (Array.isArray(raw)) return raw.map((x) => String(x ?? ''));
    if (raw && typeof raw === 'object') {
        const keys = Object.keys(raw).sort((a, b) => {
            const na = /^\d+$/.test(a);
            const nb = /^\d+$/.test(b);
            if (na && nb) return Number(a) - Number(b);
            if (na) return -1;
            if (nb) return 1;
            return a.localeCompare(b);
        });
        return keys.map((k) => String(raw[k] ?? ''));
    }
    return [];
}

/**
 * 取角色卡某条开场白。
 * openingId 约定：'first'（或 0 / '0'）→ first_mes；数字索引 1..N → alternate_greetings[N-1]；
 * 也兼容 'alt:0' / 'alt_0' / 'alternate:0' 写法（指向 alternate_greetings 的第 0 条）。
 * 返回 { id, text }：id 统一为 'first' 或开场白列表索引字符串（'1'、'2'…）；空文本返回 '' 不抛错。
 */
export function collectOpeningText(characterCard, openingId = 'first') {
    const card = isPlainObject(characterCard) ? characterCard : {};
    const data = isPlainObject(card.data) ? card.data : {};
    const firstMes = String(card.first_mes ?? data.first_mes ?? '').trim();
    const alternatives = openingListFromRaw(card.alternate_greetings ?? data.alternate_greetings).map((t) => t.trim());

    let rawId = openingId === undefined || openingId === null || String(openingId).trim() === ''
        ? 'first'
        : String(openingId).trim();

    let canonicalId = 'first';
    let text = '';
    if (rawId === 'first' || rawId === 'first_mes' || rawId === '0') {
        canonicalId = 'first';
        text = firstMes;
    } else if (/^\d+$/.test(rawId)) {
        const idx = Number(rawId);
        canonicalId = String(idx);
        text = alternatives[idx - 1] ?? '';
    } else {
        const altMatch = rawId.match(/^(?:alt|alternate|greeting)[:_-]?(\d+)$/i);
        if (altMatch) {
            const altIdx = Number(altMatch[1]);
            canonicalId = String(altIdx + 1);
            text = alternatives[altIdx] ?? '';
        } else {
            canonicalId = rawId;
            text = '';
        }
    }
    return { id: canonicalId, text: String(text ?? '') };
}

function cardHasContent(card) {
    if (!isPlainObject(card)) return false;
    const data = isPlainObject(card.data) ? card.data : {};
    for (const k of ['name', 'description', 'personality', 'scenario', 'first_mes']) {
        const v = card[k] ?? data[k];
        if (typeof v === 'string' && v.trim()) return true;
    }
    const alts = card.alternate_greetings ?? data.alternate_greetings;
    if (Array.isArray(alts) && alts.some((x) => String(x ?? '').trim())) return true;
    if (isPlainObject(alts) && Object.values(alts).some((x) => String(x ?? '').trim())) return true;
    return false;
}

function cardHashOf(card) {
    if (!isPlainObject(card)) return hashText('');
    const data = isPlainObject(card.data) ? card.data : {};
    const pick = (k) => {
        const a = card[k];
        if (typeof a === 'string' && a) return a;
        const b = data[k];
        return typeof b === 'string' ? b : '';
    };
    const alt = card.alternate_greetings ?? data.alternate_greetings ?? [];
    return hashText(JSON.stringify({
        name: pick('name'),
        description: pick('description'),
        personality: pick('personality'),
        scenario: pick('scenario'),
        first_mes: pick('first_mes'),
        alternate_greetings: alt,
    }));
}

function resolveOpeningSource(sources, card) {
    const raw = sources?.opening;
    if (typeof raw === 'string') return { id: 'first', text: raw.trim() };
    if (isPlainObject(raw)) return { id: String(raw.id ?? 'first').trim() || 'first', text: String(raw.text ?? '').trim() };
    return collectOpeningText(card, 'first');
}

function sanitizeAiConflicts(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
        if (!isPlainObject(item) || out.length >= 20) continue;
        const field = String(item.field ?? '').trim();
        if (!field) continue;
        const candidates = [];
        if (Array.isArray(item.candidates)) {
            for (const c of item.candidates) {
                if (!isPlainObject(c)) continue;
                const source = String(c.source ?? '').trim();
                const value = String(c.value ?? '').trim();
                if (!source || !value) continue;
                candidates.push({ source, value });
                if (candidates.length >= 8) break;
            }
        }
        if (candidates.length) out.push({ field, candidates });
    }
    return out;
}

/**
 * 从三源提取世界观画像：
 * - 构造 prompts → 调注入的 callAi({ systemPrompt, userPrompt, temperature }) → parseJsonLoose → normalize；
 * - 成功返回 { ok: true, profile, report, cacheKey }；
 * - 失败（调用抛错 / 空输出 / 非 JSON / 任意异常）返回 { ok: false, error, rawPreview }，绝不抛出。
 * report: { usedSources, warnings, dropped, conflicts, diff, totalChars, worldbookEntries, openingId }
 */
export async function extractWorldProfile({ sources, callAi, existingProfile = null } = {}) {
    let rawOutput = '';
    try {
        if (typeof callAi !== 'function') {
            return { ok: false, error: '未注入 callAi 函数', rawPreview: '' };
        }
        const src = isPlainObject(sources) ? sources : {};
        const existing = existingProfile ? normalizeWorldProfile(existingProfile) : createEmptyWorldProfile();
        const opening = resolveOpeningSource(src, src.card);
        const keywords = Array.isArray(src.keywords) ? src.keywords : [];

        let filtered = { used: [], dropped: { disabled: 0, untriggered: 0, authorNote: 0, overLimit: 0 }, text: '' };
        try {
            filtered = filterWorldbookEntries(src.worldbookEntries || [], {
                keywords,
                maxEntries: src.worldbookMaxEntries ?? 20,
                maxChars: src.worldbookMaxChars ?? 6000,
            });
        } catch {
            // 世界书结构异常时按空世界书继续，不中断提取
        }

        const prompts = buildWorldProfilePrompts({
            sources: {
                card: src.card,
                opening,
                worldbookEntries: filtered.used,
                keywords,
                storyText: src.storyText,
                sourceWeights: src.sourceWeights,
                maxInputChars: src.maxInputChars,
            },
        });

        let aiResult;
        try {
            aiResult = await callAi({
                systemPrompt: prompts.systemPrompt,
                userPrompt: prompts.userPrompt,
                temperature: 0.2,
            });
        } catch (err) {
            return { ok: false, error: `AI 调用失败：${err?.message || String(err)}`, rawPreview: '' };
        }
        if (isPlainObject(aiResult) && typeof aiResult.text === 'string') aiResult = aiResult.text;
        rawOutput = String(aiResult ?? '').trim();
        if (!rawOutput) {
            return { ok: false, error: 'AI 返回为空', rawPreview: '' };
        }

        const parsed = parseJsonLoose(rawOutput);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return { ok: false, error: 'AI 返回不是合法 JSON 对象', rawPreview: rawOutput.slice(0, 400) };
        }

        const profile = normalizeWorldProfile(parsed);
        const chatId = String(src.chatId ?? existing.meta.chatId ?? '').trim();
        const openingId = opening.id || 'first';
        const cardHash = cardHashOf(src.card);
        const worldbookHash = hashText(filtered.text);
        let cacheKey = '';
        if (chatId) {
            try {
                cacheKey = buildProfileCacheKey({ chatId, openingId, cardHash, worldbookHash });
            } catch {
                cacheKey = '';
            }
        }
        profile.meta.chatId = chatId;
        profile.meta.openingId = openingId;
        profile.meta.cacheKey = cacheKey;
        profile.meta.generatedAt = new Date().toISOString();
        profile.meta.sourceWeights = normalizeSourceWeights(src.sourceWeights);
        profile.meta.lockedFields = normalizeLockedFields(existing.meta.lockedFields);

        const warnings = [...prompts.warnings];
        const usedSources = [];
        if (cardHasContent(src.card)) usedSources.push('card');
        if (opening.text) usedSources.push('opening');
        if (filtered.used.length) usedSources.push('worldbook');
        if (typeof src.storyText === 'string' && src.storyText.trim()) usedSources.push('story');

        let conflicts = [];
        if (isPlainObject(src.sourceCandidates)) {
            conflicts = detectSourceConflicts(src.sourceCandidates);
        } else {
            conflicts = sanitizeAiConflicts(parsed.conflicts);
        }
        const diffBase = existingProfile ? existing : createEmptyWorldProfile();
        const diff = diffProfiles(diffBase, profile).filter((d) => d.domain !== 'meta');

        const report = {
            usedSources,
            warnings,
            dropped: filtered.dropped,
            conflicts,
            diff,
            totalChars: prompts.totalChars,
            worldbookEntries: filtered.used.length,
            openingId,
        };
        return { ok: true, profile, report, cacheKey };
    } catch (err) {
        return {
            ok: false,
            error: `世界观画像提取失败：${err?.message || String(err)}`,
            rawPreview: rawOutput.slice(0, 400),
        };
    }
}

/**
 * 应用预览报告中勾选的域：只合并 selectedDomains 指定的域，其余保留 existing；
 * 不写 storage、不保存，返回全新画像对象。
 */
export function applyReport(existingProfile, extractedProfile, selectedDomains, { strategy, lockedPaths } = {}) {
    const existing = existingProfile ? normalizeWorldProfile(existingProfile) : createEmptyWorldProfile();
    const extracted = extractedProfile ? normalizeWorldProfile(extractedProfile) : createEmptyWorldProfile();
    return applySelectedDomains(existing, extracted, selectedDomains, {
        strategy: strategy === 'overwrite' ? 'overwrite' : 'fill-empty',
        lockedPaths: lockedPaths ?? existing.meta.lockedFields,
    });
}
