/**
 * ST-LifeLink · MVU 契约托管与同构角色卡变量桥（默认关，按卡特性检测）
 * - 同构：只读解析当前卡 stat_data 路径树、命名、类型与约束，生成同构数据供 LINK 三端 App 展示
 * - 托管开启后：生成前内存态临时屏蔽原卡 [mvu_update] 基础格式条目并注入简版 <UpdateVariable> 壳，
 *   主模型只看我们一套；生成后按宿主合法变量接口写回，不直接改角色卡 / 共享世界书内容
 * - 中途加入：从当前会话最新楼层 variables.stat_data 原位接管，不清空、不重置历史
 */

import { getSTContext } from './utils.js';
import { getSettings } from './settings.js';
import { getChatState, saveChatState } from './storage.js';
import { syncFromMvuToLifeLink } from './mvu-sync.js';

const suppressed = new Map(); // chatId -> [{ entry, prev }]
const hostState = new Map(); // chatId -> { active, reason, formatBlocked, at }
const HOST_TAG = '<UpdateVariable>';

function getMvuGlobal() {
    if (typeof window !== 'undefined' && window.Mvu) return window.Mvu;
    if (typeof globalThis !== 'undefined' && globalThis.Mvu) return globalThis.Mvu;
    return null;
}

function getWorldInfoContainers(ctx) {
    const out = [];
    const push = (wi) => {
        if (!wi) return;
        const entries = Array.isArray(wi) ? wi : (Array.isArray(wi.entries) ? wi.entries : (wi.entries && typeof wi.entries === 'object' ? Object.values(wi.entries) : []));
        if (entries.length) out.push({ root: wi, entries });
    };
    try {
        push(ctx?.worldInfo); push(ctx?.world_info);
        const ch = ctx?.characters?.[ctx?.characterId];
        push(ch?.data?.character_world_info || ch?.character_world_info || ch?.data?.worldInfo);
        if (typeof window !== 'undefined') { push(window.world_info); push(window.worldInfo); }
    } catch { /* ignore */ }
    return out;
}

function collectMvuTexts(ctx) {
    const out = [];
    for (const c of getWorldInfoContainers(ctx)) {
        for (const e of c.entries) {
            if (!e || e.enabled === false) continue;
            const title = String(e.name || e.comment || '');
            const content = String(e.content || '');
            if (/\[mvu_update\]|\[initvar\]|UpdateVariable|JSONPatch|_\.set\(/i.test(title + '\n' + content)) {
                out.push({ title, content, entry: e, container: c.root });
            }
        }
    }
    const ch = ctx?.characters?.[ctx?.characterId];
    for (const key of ['description', 'personality', 'scenario', 'first_mes', 'system_prompt', 'creator_notes']) {
        const val = String(ch?.[key] || ch?.data?.[key] || '');
        if (/\[mvu_update\]|UpdateVariable|JSONPatch|_\.set\(/i.test(val)) out.push({ title: `card.${key}`, content: val, entry: null });
    }
    return out;
}

/** 从最近楼层 / chat_metadata 读取当前会话的 MvuData（只读） */
export function readMvuData(chatId = '') {
    const ctx = getSTContext();
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    for (let i = chat.length - 1; i >= Math.max(0, chat.length - 8); i--) {
        const v = chat[i]?.variables;
        const root = Array.isArray(v) ? v[v.length - 1] : v;
        if (root && typeof root === 'object' && (root.stat_data || root.display_data)) return { ...root, _source: `message:${i}` };
    }
    const meta = ctx?.chatMetadata?.variables || ctx?.chat_metadata?.variables;
    if (meta && typeof meta === 'object' && (meta.stat_data || meta.display_data)) return { ...meta, _source: 'chat_metadata' };
    return null;
}

function parseConstraints(text) {
    const minMax = /\.min\(\s*(-?\d+(?:\.\d+)?)\s*\).*?\.max\(\s*(-?\d+(?:\.\d+)?)\s*\)|\.max\(\s*(-?\d+(?:\.\d+)?)\s*\).*?\.min\(\s*(-?\d+(?:\.\d+)?)\s*\)/;
    const m = text.match(minMax);
    if (!m) return {};
    const min = m[1] !== undefined ? Number(m[1]) : Number(m[4]);
    const max = m[2] !== undefined ? Number(m[2]) : Number(m[3]);
    return Number.isFinite(min) && Number.isFinite(max) ? { min, max } : {};
}

function walkStat(node, prefix = '', out = [], depth = 0) {
    if (!node || typeof node !== 'object' || Array.isArray(node) || depth > 4) return out;
    for (const [k, v] of Object.entries(node)) {
        if (k.startsWith('$') || k === '__proto__') continue;
        const path = prefix ? `${prefix}.${k}` : k;
        if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) {
            out.push({ path, value: v, type: typeof v });
        } else if (Array.isArray(v)) {
            out.push({ path, value: `[${v.length} 项]`, type: 'array', count: v.length });
        } else {
            walkStat(v, path, out, depth + 1);
        }
    }
    return out;
}

/** 同构变量视图：路径、名称、值、类型、约束全部来自当前卡 / 当前会话 */
export function inspectMvuCard(chatId = '') {
    const ctx = getSTContext();
    const texts = collectMvuTexts(ctx);
    const data = readMvuData(chatId);
    const statData = data?.stat_data || null;
    const displayData = data?.display_data || null;
    const mvu = getMvuGlobal();
    const hasFormat = texts.some((t) => /\[mvu_update\]|UpdateVariable|JSONPatch|_\.set\(/i.test(t.title + t.content));
    const hasData = Boolean(statData && typeof statData === 'object' && Object.keys(statData).length > 0);
    const writeApi = findHostWriteApi(ctx, mvu);
    const paths = statData ? walkStat(statData) : [];
    const constraints = {};
    for (const t of texts) {
        const m = t.content.match(/([\u4e00-\u9fa5A-Za-z0-9_.]+)\s*[:：].{0,60}?z\.(?:number|coerce\.number)/g) || [];
        for (const line of m) {
            const key = line.split(/[:：]/)[0].trim();
            if (key && !constraints[key]) constraints[key] = parseConstraints(line);
        }
    }
    for (const p of paths) {
        const c = constraints[p.path] || constraints[p.path.split('.').pop()] || {};
        Object.assign(p, c);
    }
    return {
        available: hasFormat || hasData || Boolean(mvu),
        hasFormat, hasData,
        canHost: Boolean(hasFormat && hasData && writeApi),
        writeApi: writeApi?.name || '',
        source: data?._source || '',
        statData, displayData, paths,
        formatEntries: texts.filter((t) => t.entry && /\[mvu_update\]/i.test(t.title + t.content.slice(0, 120))).map((t) => t.entry),
    };
}

function findHostWriteApi(ctx, mvu) {
    const cands = [
        ['Mvu.setVariable', mvu?.setVariable],
        ['Mvu.updateVariable', mvu?.updateVariable],
        ['Mvu.setMvuVariable', mvu?.setMvuVariable],
        ['Mvu.updateMvuData', mvu?.updateMvuData],
        ['ctx.setVariable', ctx?.setVariable],
        ['ctx.updateVariables', ctx?.updateVariables],
    ];
    for (const [name, fn] of cands) if (typeof fn === 'function') return { name, fn };
    return null;
}

/** 托管会话激活条件：开关开 + MVU 卡 + 宿主合法写接口 + 基础格式条目可识别 */
export function getMvuHostState(chatId = '') {
    const s = getSettings();
    if (!s.mvuHost?.enabled) return { active: false, reason: 'disabled' };
    const info = inspectMvuCard(chatId);
    if (!info.available) return { active: false, reason: 'not_mvu_card', info };
    if (!info.canHost) return { active: false, reason: 'no_host_write_api_or_data', info };
    return { active: true, reason: 'hosted', info };
}

/** 生成前内存屏蔽原卡 [mvu_update] 基础格式条目；不落盘，生成结束必须 restore */
export function suppressOriginalMvuFormat(chatId = '') {
    const state = getMvuHostState(chatId);
    if (!state.active) {
        hostState.set(chatId, { active: false, reason: state.reason, at: Date.now() });
        return false;
    }
    const entries = state.info.formatEntries || [];
    if (!entries.length) {
        hostState.set(chatId, { active: false, reason: 'format_not_identifiable', at: Date.now() });
        return false;
    }
    const saved = [];
    for (const entry of entries) {
        if (entry.enabled === false) continue;
        saved.push({ entry, prev: entry.enabled });
        entry.enabled = false;
    }
    suppressed.set(chatId, saved);
    hostState.set(chatId, { active: true, reason: 'hosted', formatBlocked: saved.length > 0, at: Date.now() });
    return saved.length > 0;
}

export function restoreOriginalMvuFormat(chatId = '') {
    const saved = suppressed.get(chatId);
    if (!saved) return false;
    for (const item of saved) {
        try { item.entry.enabled = item.prev; } catch { /* ignore */ }
    }
    suppressed.delete(chatId);
    return true;
}

/** 拼给主模型的简版 MVU 壳：沿用原标签、只列映射路径与当前值 */
export function getMvuShellText(chatId = '') {
    const state = getMvuHostState(chatId);
    if (!state.active) return '';
    const info = state.info;
    const paths = (info.paths || []).slice(0, 60);
    if (!paths.length) return '';
    const lines = paths.map((p) => `  ${p.path} = ${JSON.stringify(p.value)}`);
    return `<MVU 托管模式>当前会话变量由 LIFELINK 托管，忽略角色卡其他变量更新格式。如需改动变量，只在回复末尾输出一个块，逐行写「路径 = 新值」，不要输出 JSONPatch 或其他代码：\n${HOST_TAG}\n${lines.join('\n')}\n</UpdateVariable>\n当前值（与原状态栏同源）：\n${lines.join('\n')}`;
}

/** 解析托管输出：<UpdateVariable> 内「路径 = 值」或路径数组 */
export function parseHostedVars(raw) {
    const text = String(raw || '');
    const m = text.match(/<UpdateVariable>([\s\S]*?)<\/UpdateVariable>/i);
    if (!m) return {};
    const body = m[1].trim();
    const out = {};
    try {
        const parsed = JSON.parse(body);
        if (Array.isArray(parsed)) {
            for (const item of parsed) {
                if (Array.isArray(item) && item.length >= 2 && typeof item[0] === 'string') out[item[0]] = item[1];
            }
        } else if (parsed && typeof parsed === 'object') Object.assign(out, parsed);
        if (Object.keys(out).length) return out;
    } catch { /* 走行解析 */ }
    for (const line of body.split('\n')) {
        const eq = line.match(/^\s*([\u4e00-\u9fa5A-Za-z0-9_.]+)\s*=\s*(.+?)\s*$/);
        if (!eq) continue;
        const [, path, rawVal] = eq;
        let val = rawVal.trim();
        try { val = JSON.parse(val); } catch { /* 保留字符串 */ }
        out[path] = val;
    }
    return out;
}

function setByPath(obj, path, value) {
    const parts = String(path).split('.').filter(Boolean);
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
        if (!cur || typeof cur !== 'object') return false;
        if (!(parts[i] in cur) || typeof cur[parts[i]] !== 'object') return false;
        cur = cur[parts[i]];
    }
    if (!cur || typeof cur !== 'object' || !(parts[parts.length - 1] in cur)) return false;
    cur[parts[parts.length - 1]] = value;
    return true;
}

/** 生成后解析并写回宿主变量；失败则用正文扫描结果推测重置 */
export function applyHostedMvuOutput(chatId, raw) {
    const state = getMvuHostState(chatId);
    if (!state.active) return { skipped: true, reason: state.reason };
    const updates = parseHostedVars(raw);
    const keys = Object.keys(updates);
    if (!keys.length) return { skipped: true, reason: 'no_update_block' };
    const allowed = new Map((state.info.paths || []).map((p) => [p.path, p]));
    const safe = {};
    for (const [path, value] of Object.entries(updates)) {
        const meta = allowed.get(path);
        if (!meta) continue;
        let val = value;
        if (meta.type === 'number') {
            const n = Number(val);
            if (!Number.isFinite(n)) continue;
            val = n;
            if (Number.isFinite(meta.min)) val = Math.max(meta.min, val);
            if (Number.isFinite(meta.max)) val = Math.min(meta.max, val);
        } else if (meta.type === 'boolean') val = Boolean(val);
        else if (meta.type === 'string') val = String(val);
        safe[path] = val;
    }
    if (!Object.keys(safe).length) return { ok: false, reason: 'no_valid_paths' };
    const ctx = getSTContext();
    const mvu = getMvuGlobal();
    const api = findHostWriteApi(ctx, mvu);
    if (!api) return { ok: false, reason: 'host_write_api_lost' };
    try {
        const data = readMvuData(chatId);
        const draft = { stat_data: data?.stat_data ? structuredClone(data.stat_data) : {} };
        let okCount = 0;
        for (const [path, val] of Object.entries(safe)) { if (setByPath(draft.stat_data, path, val)) okCount++; }
        if (!okCount) return { ok: false, reason: 'path_not_writable' };
        const call = api.fn;
        try { call(draft.stat_data, { chatId }); }
        catch { call(draft, { chatId }); }
        syncFromMvuToLifeLink(chatId);
        saveChatState(chatId);
        return { ok: true, applied: safe };
    } catch (err) {
        const fb = inferHostedResetFromStory(chatId);
        return { ok: false, error: String(err?.message || err), fallback: fb };
    }
}

/** 解析失败兜底：从最近有效 pendingEvents 的 mvuHint 推测重置（保守，不猜新值） */
export function inferHostedResetFromStory(chatId = '') {
    const st = getChatState(chatId);
    const hints = (st.pendingEvents || []).filter((e) => e && !e.tombstone && e.mvuHint).slice(-3).map((e) => e.mvuHint);
    return { hints, applied: false };
}

/** 监听宿主 MVU 更新结束事件，做托管后对账；返回取消函数 */
export function installMvuReconcileHook() {
    const mvu = getMvuGlobal();
    const ev = mvu?.events?.VARIABLE_UPDATE_ENDED;
    if (!ev || typeof window === 'undefined' || !window.addEventListener) return () => {};
    const handler = () => {
        try { syncFromMvuToLifeLink(); } catch { /* ignore */ }
    };
    window.addEventListener(ev, handler);
    return () => window.removeEventListener(ev, handler);
}

export function resetMvuRuntime(chatId = '') {
    restoreOriginalMvuFormat(chatId);
    hostState.delete(chatId);
}
