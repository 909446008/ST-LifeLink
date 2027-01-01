/**
 * ST-LifeLink · 动态书调度器（一期：常亮 / 功能开关 / role / depth / position / order / token 预算；二期：关键词 / 概率）
 * - 多路 setExtensionPrompt，按 chatId 与当前有效时间线命中，生成开始注入、结束/切会话清理
 * - 只写插件扩展提示词 key，绝不改写角色卡或共享世界书
 */

import { getSTContext } from './utils.js';
import { hashText } from './scan-ledger.js';
import { getSettings, saveSettings } from './settings.js';
import { getChatState } from './storage.js';
import { buildInjectionParts } from './sync-inject-parts.js';
import { getCommittedState } from './timeline-store.js';
import { getMvuShellText } from './mvu-bridge.js';

const KEY_PREFIX = 'll_dyn_';
const appliedKeys = new Map(); // chatId -> Set<string>
const runtimes = new Map(); // chatId -> { timer }

export const DEFAULT_DYNAMIC_ENTRIES = Object.freeze([
    { id: 'source_boundary', feature: 'core', label: '来源边界', enabled: true, constant: true, keywords: [], role: 'system', depth: 8, position: 'in_chat', order: 0, probability: 100, maxChars: 400 },
    { id: 'core_events', feature: 'core', label: '手机动态', enabled: true, constant: true, keywords: [], role: 'system', depth: 1, position: 'in_chat', order: 10, probability: 100, maxChars: 1600 },
    { id: 'memory_digest', feature: 'memoryDigest', label: '有效时间线摘要', enabled: true, constant: true, keywords: [], role: 'system', depth: 2, position: 'in_chat', order: 20, probability: 100, maxChars: 800 },
    { id: 'social_cognition', feature: 'social', label: '社交认知', enabled: true, constant: true, keywords: [], role: 'system', depth: 2, position: 'in_chat', order: 30, probability: 100, maxChars: 1200 },
    { id: 'world_profile', feature: 'worldProfile', label: '世界观画像', enabled: true, constant: true, keywords: [], role: 'system', depth: 3, position: 'in_chat', order: 40, probability: 100, maxChars: 1200 },
    { id: 'geo_status', feature: 'geo', label: '当前位置', enabled: true, constant: true, keywords: [], role: 'system', depth: 3, position: 'in_chat', order: 50, probability: 100, maxChars: 500 },
    { id: 'food_status', feature: 'food', label: '外卖在途', enabled: true, constant: true, keywords: [], role: 'system', depth: 3, position: 'in_chat', order: 60, probability: 100, maxChars: 500 },
    { id: 'ride_status', feature: 'ride', label: '打车行程', enabled: true, constant: true, keywords: [], role: 'system', depth: 3, position: 'in_chat', order: 70, probability: 100, maxChars: 500 },
    { id: 'qq_presence', feature: 'qq', label: 'QQ 状态', enabled: true, constant: true, keywords: [], role: 'system', depth: 3, position: 'in_chat', order: 80, probability: 100, maxChars: 400 },
    { id: 'peer_chat', feature: 'peerChat', label: '角色私下往来', enabled: true, constant: true, keywords: [], role: 'system', depth: 3, position: 'in_chat', order: 90, probability: 100, maxChars: 800 },
    { id: 'qq_direct', feature: 'qqTemp', label: 'QQ 私聊', enabled: true, constant: true, keywords: [], role: 'system', depth: 3, position: 'in_chat', order: 100, probability: 100, maxChars: 800 },
    { id: 'mvu_shell', feature: 'mvuHost', label: 'MVU 托管壳', enabled: true, constant: true, keywords: [], role: 'system', depth: 0, position: 'in_chat', order: -10, probability: 100, maxChars: 2400 },
]);

export function getDynamicBookEntries() {
    const s = getSettings();
    const saved = Array.isArray(s.dynamicBook?.entries) ? s.dynamicBook.entries : [];
    const map = new Map(saved.map((e) => [e.id, e]));
    return DEFAULT_DYNAMIC_ENTRIES.map((def) => ({ ...def, ...(map.get(def.id) || {}) }));
}

export function saveDynamicBookEntries(entries) {
    const s = getSettings();
    if (!s.dynamicBook || typeof s.dynamicBook !== 'object') s.dynamicBook = { enabled: true, maxChars: 3200, entries: [] };
    const defaults = new Map(DEFAULT_DYNAMIC_ENTRIES.map((e) => [e.id, e]));
    const next = (Array.isArray(entries) ? entries : []).map((e) => ({ ...(defaults.get(e.id) || {}), ...e }));
    s.dynamicBook.entries = next;
    saveSettings();
    return getDynamicBookEntries();
}

export function setDynamicBookEnabled(enabled) {
    const s = getSettings();
    if (!s.dynamicBook || typeof s.dynamicBook !== 'object') s.dynamicBook = { enabled: true, maxChars: 3200, entries: [] };
    s.dynamicBook.enabled = Boolean(enabled);
    saveSettings();
}

function featureEnabled(entry, s) {
    if (entry.enabled === false) return false;
    switch (entry.feature) {
        case 'core': return Boolean(s.autoInjectToStory);
        case 'worldProfile': return Boolean(s.worldProfile?.enabled);
        case 'memoryDigest': return Boolean(s.memoryDigest?.enabled !== false);
        case 'mvuHost': return Boolean(s.mvuHost?.enabled);
        case 'qq': return true;
        default: return Boolean(s.autoInjectToStory);
    }
}

function keywordMatched(entry, ctx) {
    if (entry.constant !== false) return true;
    const keys = (Array.isArray(entry.keywords) ? entry.keywords : []).map((k) => String(k || '').trim()).filter(Boolean);
    if (!keys.length) return false;
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    const recent = chat.slice(-Math.max(1, Math.min(10, Number(entry.scanDepth) || 3)))
        .map((m) => String(m?.mes || '')).join('\n');
    return keys.some((k) => recent.includes(k));
}

function probabilityMatched(entry, chatId, key) {
    const p = Number(entry.probability);
    if (!Number.isFinite(p) || p >= 100) return true;
    if (p <= 0) return false;
    const h = hashText(`${chatId}|${key}|${entry.id}`);
    return (parseInt(h.slice(0, 6), 16) % 100) < p;
}

function clip(text, maxChars) {
    const cap = Math.max(120, Number(maxChars) || 1200);
    const str = String(text || '').trim();
    return str.length <= cap ? str : str.slice(0, cap - 12) + '\n…（已截断）';
}

function placementArgs(entry) {
    const pos = entry.position || 'in_chat';
    const role = entry.role === 'user' ? 1 : entry.role === 'assistant' ? 2 : 0;
    const depth = Math.max(0, Math.min(8, Number(entry.depth) || 0));
    // setExtensionPrompt(key, text, type, depth, scan, position)
    // type: 0=主提示词前, 1=聊天深度, 2=主提示词后；position: 0=system, 1=user, 2=assistant
    if (pos === 'before_main') return { type: 0, depth: 0, position: 0 };
    if (pos === 'after_main') return { type: 2, depth: 0, position: 0 };
    return { type: 1, depth, position: role };
}

function clearKeysForChat(chatId) {
    const ctx = getSTContext();
    const keys = appliedKeys.get(chatId);
    if (!ctx || typeof ctx.setExtensionPrompt !== 'function' || !keys) {
        appliedKeys.delete(chatId);
        return;
    }
    for (const key of keys) {
        try { ctx.setExtensionPrompt(key, '', 1, 0, false, 0); } catch { /* ignore */ }
    }
    appliedKeys.delete(chatId);
}

/** 生成前按当前 chatId + committedState 组装并注入；返回注入条目数 */
export function applyDynamicBook(chatId = '') {
    const ctx = getSTContext();
    if (!ctx || typeof ctx.setExtensionPrompt !== 'function') return 0;
    const s = getSettings();
    clearKeysForChat(chatId);
    if (!s.enabled) return 0;
    const parts = buildInjectionParts(chatId);
    let mvuText = '';
    try { mvuText = getMvuShellText(chatId); } catch { mvuText = ''; }
    if (mvuText) parts.mvu_shell = mvuText;
    const committed = getCommittedState(chatId);
    const entries = getDynamicBookEntries()
        .filter((e) => featureEnabled(e, s) && keywordMatched(e, ctx) && probabilityMatched(e, chatId, committed.key))
        .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
    let budget = Math.max(400, Number(s.dynamicBook?.maxChars) || 3200);
    const keys = new Set();
    let count = 0;
    for (const entry of entries) {
        const raw = parts[entry.id];
        if (!raw) continue;
        const text = clip(raw, entry.maxChars);
        if (budget <= 0) break;
        const useText = text.length > budget ? clip(text, budget) : text;
        budget -= useText.length;
        const key = KEY_PREFIX + entry.id;
        const args = placementArgs(entry);
        try {
            ctx.setExtensionPrompt(key, useText, args.type, args.depth, false, args.position);
            keys.add(key);
            count++;
        } catch { /* 单条失败不影响其它条目 */ }
    }
    if (keys.size) appliedKeys.set(chatId, keys);
    return count;
}

export function clearDynamicBook(chatId = '') {
    clearKeysForChat(chatId);
}

export function resetDynamicBookRuntime(chatId = '') {
    const rt = runtimes.get(chatId);
    if (rt?.timer) clearTimeout(rt.timer);
    runtimes.delete(chatId);
    clearKeysForChat(chatId);
}

export function resetAllDynamicBookRuntimes() {
    for (const id of [...runtimes.keys()]) resetDynamicBookRuntime(id);
    for (const id of [...appliedKeys.keys()]) clearKeysForChat(id);
}
