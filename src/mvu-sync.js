/**
 * ST-LifeLink · MVU / 状态栏自动探测与安全双轨同步引擎
 * - 自动扫描 SillyTavern chat_metadata.variables / 楼层 variables 里的 stat_data 键树
 * - 自动匹配金钱、背包、时间、好感/关系路径，且允许用户在设置中手改路径
 * - 读取全自动；写回默认走安全软回写（由正楼模型合法更新），仅当用户手动确认并开启直写时同步绑定字段
 */

import { getSTContext, normalizeName } from './utils.js';
import { getSettings } from './settings.js';
import { getChatState, saveChatState, upsertBackpackItem, upsertContact } from './storage.js';
import { pushJournalEntry } from './sync-journal.js';
import { parseWorldTimeText, applyWorldTimePatch } from './world-clock.js';

const PATH_PATTERNS = {
    money: /(money|gold|coin|cash|wallet|balance|credit|yen|资金|金钱|余额|零钱|存款|货币|信用点|银两)/i,
    backpack: /(backpack|inventory|bag|items|物品|背包|行囊|道具|持有物)/i,
    worldTime: /(time|date|clock|calendar|day|时间|日期|当前时间)/i,
    affectionRoot: /(affection|favor|favorability|intimacy|love|relation|好感|亲密|关系|角色状态|npc)/i,
    statusRoot: /(status|stat|mood|state|状态|心情)/i,
};

function getMvuRootObject() {
    const ctx = getSTContext();
    if (!ctx) return null;
    // 1) 优先取最新楼层挂载的 variables（MagVarUpdate 常用存放位）
    const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
    for (let i = chat.length - 1; i >= Math.max(0, chat.length - 5); i--) {
        const vars = chat[i]?.variables;
        if (Array.isArray(vars) && vars.length > 0) {
            const latest = vars[vars.length - 1];
            if (latest && typeof latest === 'object' && Object.keys(latest).length > 0) return latest;
        }
        if (vars && !Array.isArray(vars) && typeof vars === 'object' && Object.keys(vars).length > 0) return vars;
    }
    // 2) 回退读 chat_metadata.variables
    const metaVars = ctx.chatMetadata?.variables || ctx.chat_metadata?.variables;
    if (metaVars && typeof metaVars === 'object' && Object.keys(metaVars).length > 0) return metaVars;
    return null;
}

export function getByPath(obj, dotPath) {
    if (!obj || !dotPath) return undefined;
    const parts = String(dotPath).split('.').map((s) => s.trim()).filter(Boolean);
    let cur = obj;
    for (const p of parts) {
        if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
        cur = cur[p];
    }
    return cur;
}

function setByPath(obj, dotPath, value) {
    if (!obj || !dotPath) return false;
    const parts = String(dotPath).split('.').map((s) => s.trim()).filter(Boolean);
    if (parts.length === 0) return false;
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
        if (!cur || typeof cur !== 'object') return false;
        cur = cur[parts[i]];
    }
    if (!cur || typeof cur !== 'object') return false;
    const last = parts[parts.length - 1];
    if (!(last in cur)) return false;
    cur[last] = value;
    return true;
}

/**
 * 递归自动探测当前会话 MVU 关键字段路径（最多 4 层，防深递归卡顿）
 */
export function detectMvuPaths() {
    const root = getMvuRootObject();
    const detected = { money: '', backpack: '', worldTime: '', affectionRoot: '', statusRoot: '', foundRoot: Boolean(root) };
    if (!root) return detected;
    const walk = (node, prefix, depth) => {
        if (!node || typeof node !== 'object' || depth > 4) return;
        for (const [k, v] of Object.entries(node)) {
            if (k.startsWith('$') || k === '__proto__') continue;
            const p = prefix ? `${prefix}.${k}` : k;
            if (!detected.money && PATH_PATTERNS.money.test(k) && (typeof v === 'number' || (typeof v === 'string' && /\d/.test(v)))) {
                detected.money = p;
            }
            if (!detected.backpack && PATH_PATTERNS.backpack.test(k) && (Array.isArray(v) || (v && typeof v === 'object'))) {
                detected.backpack = p;
            }
            if (!detected.worldTime && PATH_PATTERNS.worldTime.test(k) && (typeof v === 'string' || (v && typeof v === 'object'))) {
                detected.worldTime = p;
            }
            if (!detected.affectionRoot && PATH_PATTERNS.affectionRoot.test(k) && v && typeof v === 'object') {
                detected.affectionRoot = p;
            }
            if (!detected.statusRoot && PATH_PATTERNS.statusRoot.test(k) && v && typeof v === 'object') {
                detected.statusRoot = p;
            }
            if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, p, depth + 1);
        }
    };
    walk(root, '', 0);
    return detected;
}

export function getEffectiveMvuPaths() {
    const s = getSettings();
    const auto = s.mvuAutoDetect !== false ? detectMvuPaths() : { foundRoot: false };
    const ov = s.mvuPathOverrides || {};
    return {
        foundRoot: Boolean(auto.foundRoot),
        money: (ov.money || '').trim() || auto.money || '',
        backpack: (ov.backpack || '').trim() || auto.backpack || '',
        worldTime: (ov.worldTime || '').trim() || auto.worldTime || '',
        affectionRoot: (ov.affectionRoot || '').trim() || auto.affectionRoot || '',
        statusRoot: (ov.statusRoot || '').trim() || auto.statusRoot || '',
        detected: auto,
    };
}

/**
 * 从当前 MVU 变量只读同步至小手机（余额 / 背包 / 角色好感与关系 / 剧情时间）
 */
export function syncFromMvuToLifeLink(chatId = '') {
    const root = getMvuRootObject();
    if (!root) return { synced: false, changes: 0 };
    const paths = getEffectiveMvuPaths();
    const st = getChatState(chatId);
    let changes = 0;

    if (paths.money) {
        const raw = getByPath(root, paths.money);
        const num = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(/[^\d.-]/g, ''));
        if (Number.isFinite(num) && (num !== st.wallet.balance || !st.wallet.initialized)) {
            // 手动刚改过钱包：MVU 不覆盖，避免用户的手动记账被结构化变量冲掉
            if (!isManualLocked(st, 'wallet.balance')) {
            const before = Number(st.wallet.balance) || 0;
            st.wallet.balance = num;
            st.wallet.initialized = true;
            changes++;
            // 记入差异日志：重 roll 回退时能撤回 MVU 来源的余额覆盖
            try { pushJournalEntry(st, { path: 'wallet.balance', op: 'set', id: '', before, after: num, cat: 'wallet', label: 'MVU 余额 ' + before + '→' + num }); } catch { /* journal 不可用时静默 */ }
            }
        }
    }

    if (paths.backpack) {
        const rawBag = getByPath(root, paths.backpack);
        const existingNorms = new Set(st.backpack.map((x) => normalizeName(x.name)));
        if (Array.isArray(rawBag)) {
            for (const entry of rawBag) {
                const nm = typeof entry === 'string' ? entry : (entry?.name || entry?.title || '');
                const qty = typeof entry === 'object' ? (Number(entry?.qty ?? entry?.count ?? 1) || 1) : 1;
                if (nm && !existingNorms.has(normalizeName(nm))) {
                    upsertBackpackItem({ name: nm, qty, desc: entry?.desc || '', source: 'mvu' }, chatId);
                    changes++;
                }
            }
        } else if (rawBag && typeof rawBag === 'object') {
            for (const [k, v] of Object.entries(rawBag)) {
                if (k.startsWith('$') || existingNorms.has(normalizeName(k))) continue;
                const qty = typeof v === 'number' ? v : (Number(v?.count ?? v?.qty ?? 1) || 1);
                if (qty > 0) {
                    upsertBackpackItem({ name: k, qty, desc: typeof v === 'string' ? v : (v?.desc || ''), source: 'mvu' }, chatId);
                    changes++;
                }
            }
        }
    }

    if (paths.affectionRoot) {
        const affObj = getByPath(root, paths.affectionRoot);
        if (affObj && typeof affObj === 'object' && !Array.isArray(affObj)) {
            for (const [nameKey, val] of Object.entries(affObj)) {
                if (nameKey.startsWith('$') || !nameKey) continue;
                if (typeof val === 'number') {
                    upsertContact({ name: nameKey, affection: val }, chatId);
                    changes++;
                } else if (val && typeof val === 'object') {
                    const aff = val.affection ?? val.favor ?? val.好感度 ?? val.好感;
                    const rel = val.relation ?? val.关系 ?? '';
                    if (aff !== undefined || rel) {
                        upsertContact({ name: nameKey, affection: aff, relation: rel ? String(rel) : undefined }, chatId);
                        changes++;
                    }
                }
            }
        }
    }

    if (paths.worldTime) {
        const rawT = getByPath(root, paths.worldTime);
        const txt = Array.isArray(rawT) ? String(rawT[0] ?? '') : (rawT && typeof rawT === 'object' ? Object.values(rawT).filter((v) => typeof v !== 'object').join(' ') : String(rawT ?? ''));
        const p = parseWorldTimeText(txt);
        if (p && applyWorldTimePatch(st, p, 'mvu')) changes++;
    }

    if (changes > 0) saveChatState();
    return { synced: true, changes, paths };
}

/**
 * 可选安全直写：仅在用户明确启用 mvuAllowDirectWrite 且绑定了 money 路径时同步余额
 */
export function tryDirectWriteMvuBalance(newBalance) {
    const s = getSettings();
    if (!s.mvuAllowDirectWrite) return false;
    const paths = getEffectiveMvuPaths();
    if (!paths.money) return false;
    const root = getMvuRootObject();
    if (!root) return false;
    const cur = getByPath(root, paths.money);
    if (typeof cur !== 'number') return false;
    return setByPath(root, paths.money, Number(newBalance));
}
