/**
 * ST-LifeLink · 楼层指纹账本（D34 / D36）
 * - 主锚：当前激活 swipe 的正文 hash（不再用 lastScannedFloor 做唯一短路）
 * - 账本按楼记 { idx, msgId, swipeId, textHash, userHash, changes? }，存放在 chatState.scanLedger
 * - 队列不落盘：随时用 chat 与 ledger 对账推导待办（纯字符串比对，零 AI）
 */

export const MAX_LEDGER_FLOORS = 50;
export const MAX_LEDGER_BYTES = 256 * 1024;
export const MIN_SCAN_TEXT_LEN = 8;

/** 双 32 位混合 hash，输出稳定十六进制串 */
export function hashText(str) {
    const s = String(str ?? '');
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b1;
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        h1 ^= c;
        h1 = Math.imul(h1, 0x01000193);
        h2 = Math.imul(h2 ^ c, 0x85ebca6b);
        h2 ^= h2 >>> 13;
    }
    const a = (h1 >>> 0).toString(16).padStart(8, '0');
    const b = (h2 >>> 0).toString(16).padStart(8, '0');
    return `${a}${b}${s.length.toString(16)}`;
}

export function isUserMessage(msg) {
    if (!msg) return false;
    if (msg.is_user === true || msg.isUser === true) return true;
    if (msg.role === 'user') return true;
    return false;
}

export function getSwipeId(msg) {
    const raw = msg?.swipe_id ?? msg?.swipeId;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

export function getMsgId(msg, idx) {
    if (msg && msg.id !== undefined && msg.id !== null && String(msg.id).trim() !== '') return String(msg.id);
    if (msg && msg.msgId !== undefined && msg.msgId !== null && String(msg.msgId).trim() !== '') return String(msg.msgId);
    if (msg && msg.send_date) return `sd:${String(msg.send_date)}`;
    return `idx:${idx}`;
}

/** 当前激活 swipe 的正文 */
export function getMessageText(msg) {
    if (!msg) return '';
    let text = String(msg.mes ?? msg.text ?? '');
    if (!text && Array.isArray(msg.swipes)) {
        const sid = getSwipeId(msg);
        if (typeof msg.swipes[sid] === 'string') text = msg.swipes[sid];
    }
    return text;
}

export function floorKeyOf(idx) {
    return String(idx);
}

/** 仅去掉空白 / 标点 / 符号后的可比文本（用于「只改标点不打扰」判定） */
export function normalizeComparable(text) {
    try { return String(text ?? '').replace(/[\s\p{P}\p{S}]/gu, ''); } catch { return String(text ?? '').replace(/[\s!-\/:-@\[-`{-~]/g, ''); }
}

export function normHashOf(text) {
    return hashText(normalizeComparable(text));
}

/** 从 chat 推导全部 turn（用户楼 + 紧随的 AI 楼；无用户楼时只含 AI 楼） */
export function deriveTurns(chat) {
    const list = Array.isArray(chat) ? chat : [];
    const turns = [];
    for (let i = 0; i < list.length; i++) {
        const msg = list[i];
        if (!msg || msg.is_system) continue;
        if (isUserMessage(msg)) continue;
        let userIdx = -1;
        let userText = '';
        for (let j = i - 1; j >= 0; j--) {
            const pm = list[j];
            if (!pm || pm.is_system) continue;
            if (isUserMessage(pm)) {
                userIdx = j;
                userText = getMessageText(pm);
            }
            break;
        }
        const text = getMessageText(msg);
        turns.push({
            idx: i,
            floorKey: floorKeyOf(i),
            msgId: getMsgId(msg, i),
            swipeId: getSwipeId(msg),
            text,
            textHash: hashText(text),
            userIdx,
            userText,
            userHash: userIdx >= 0 ? hashText(userText) : '',
            charLen: text.trim().length,
        });
    }
    return turns;
}

/** 最近一条用户楼还没有对应 AI 楼时，作为一个等待中的 turn（只入队、不调模型） */
export function deriveWaitingTurn(chat) {
    const list = Array.isArray(chat) ? chat : [];
    let last = -1;
    for (let i = list.length - 1; i >= 0; i--) {
        const m = list[i];
        if (!m || m.is_system) continue;
        last = i;
        break;
    }
    if (last < 0) return null;
    const msg = list[last];
    if (!isUserMessage(msg)) return null;
    const text = getMessageText(msg);
    if (!text.trim()) return null;
    return {
        idx: last,
        userIdx: last,
        waitingForAi: true,
        floorKey: `u${last}`,
        text,
        textHash: hashText(text),
        msgId: getMsgId(msg, last),
    };
}

export function ensureLedgerShape(st) {
    if (!st) return {};
    if (!st.scanLedger || typeof st.scanLedger !== 'object' || Array.isArray(st.scanLedger)) st.scanLedger = {};
    return st.scanLedger;
}

/**
 * 旧会话 / 首次启用时建立基线：
 * - 历史楼层静默登记指纹（不调模型），只把未扫描过的楼留给队列
 * - lastScannedFloor >= 0 时，登记 idx <= lastScannedFloor 的楼，其余（含旧版被 scanningFloor 跳过的楼）全部待扫
 * - lastScannedFloor < 0 时，仅保留最新一个 AI turn 待扫（与原「扫最新一楼」行为一致）
 */
export function bootstrapLedger(st, chat) {
    const ledger = ensureLedgerShape(st);
    const turns = deriveTurns(chat);
    const existingKeys = Object.keys(ledger);
    if (existingKeys.length > 0) {
        // 已有账本：不自动登记新楼（新楼应进入待扫）
        return { baselined: 0 };
    }
    if (turns.length === 0) return { baselined: 0 };
    const lastFloor = Number(st.lastScannedFloor);
    let baselineTurns = [];
    if (Number.isFinite(lastFloor) && lastFloor >= 0) {
        baselineTurns = turns.filter((t) => t.idx <= lastFloor);
    } else {
        baselineTurns = turns.slice(0, Math.max(0, turns.length - 1));
    }
    let count = 0;
    for (const t of baselineTurns) {
        ledger[t.floorKey] = {
            idx: t.idx,
            msgId: t.msgId,
            swipeId: t.swipeId,
            textHash: t.textHash,
            normHash: normHashOf(t.text),
            userHash: t.userHash,
            changes: [],
            baseline: true,
            updatedAt: Date.now(),
        };
        count++;
    }
    return { baselined: count };
}

/** 校验所有已登记楼层是否与当前 chat 相符（纯字符串比对） */
export function verifyLedgerAgainstChat(chat, ledger) {
    const list = Array.isArray(chat) ? chat : [];
    const changes = [];
    let benignUpdated = 0;
    const entries = ledger && typeof ledger === 'object' ? ledger : {};
    for (const key of Object.keys(entries)) {
        const entry = entries[key];
        if (!entry) continue;
        const idx = Number(entry.idx);
        const msg = list[idx];
        if (!msg || msg.is_system || isUserMessage(msg)) {
            changes.push({ floorKey: key, idx, kind: 'deleted', oldEntry: entry, newHash: '', newUserHash: '' });
            continue;
        }
        const text = getMessageText(msg);
        const hash = hashText(text);
        let userHash = '';
        for (let j = idx - 1; j >= 0; j--) {
            const pm = list[j];
            if (!pm || pm.is_system) continue;
            if (isUserMessage(pm)) userHash = hashText(getMessageText(pm));
            break;
        }
        const msgId = getMsgId(msg, idx);
        const hasStableId = entry.msgId && !String(entry.msgId).startsWith('idx:') && !String(msgId).startsWith('idx:');
        const replaced = hasStableId && entry.msgId !== msgId;
        const hashChanged = hash !== entry.textHash;
        const userChanged = Boolean(entry.userHash) && Boolean(userHash) && userHash !== entry.userHash;
        if (hashChanged && !replaced && !userChanged) {
            const nh = normHashOf(text);
            if (entry.normHash && entry.normHash === nh) {
                // 只是标点 / 空白变化：静默更新指纹，不打扰
                entry.textHash = hash;
                entry.swipeId = getSwipeId(msg);
                entry.updatedAt = Date.now();
                benignUpdated++;
                continue;
            }
        }
        if (hashChanged || replaced || userChanged) {
            changes.push({
                floorKey: key,
                idx,
                kind: replaced && hashChanged ? 'replaced' : (hashChanged ? 'modified' : (replaced ? 'replaced' : 'user-edited')),
                oldEntry: entry,
                newHash: hash,
                newUserHash: userHash,
                msgId,
                swipeId: getSwipeId(msg),
                text,
            });
        }
    }
    changes.sort((a, b) => a.idx - b.idx);
    return { changes, benignUpdated };
}

/**
 * 推导待办：账本里没有记录的 AI 楼 = 待扫描
 * 返回 { scannable, waiting }
 */
export function nextPendingTurns(chat, st) {
    const ledger = ensureLedgerShape(st);
    const turns = deriveTurns(chat);
    const scannable = [];
    for (const t of turns) {
        const entry = ledger[t.floorKey];
        if (!entry) scannable.push(t);
    }
    const waitingTurn = deriveWaitingTurn(chat);
    const waiting = waitingTurn ? [waitingTurn] : [];
    return { scannable, waiting };
}

export function registerLedgerEntry(st, turn, { changes = [], applied = 0, baseline = false } = {}) {
    const ledger = ensureLedgerShape(st);
    ledger[turn.floorKey] = {
        idx: turn.idx,
        msgId: turn.msgId,
        swipeId: turn.swipeId,
        textHash: turn.textHash,
        normHash: normHashOf(turn.text),
        userHash: turn.userHash,
        changes: Array.isArray(changes) ? changes : [],
        applied: Number(applied) || 0,
        baseline: Boolean(baseline),
        updatedAt: Date.now(),
    };
    st.lastScannedFloor = Math.max(Number(st.lastScannedFloor) || -1, turn.idx);
    return ledger[turn.floorKey];
}

/** 更新单楼指纹为当前内容（保留现状 / 作废后）；不写 journal */
export function refreshLedgerEntry(st, change) {
    const ledger = ensureLedgerShape(st);
    if (change.kind === 'deleted') {
        delete ledger[change.floorKey];
        return null;
    }
    const entry = ledger[change.floorKey] || { idx: change.idx, changes: [] };
    entry.idx = change.idx;
    entry.msgId = change.msgId || entry.msgId;
    entry.swipeId = change.swipeId ?? entry.swipeId ?? 0;
    entry.textHash = change.newHash;
    if (change.text) entry.normHash = normHashOf(change.text);
    entry.userHash = change.newUserHash || entry.userHash || '';
    entry.updatedAt = Date.now();
    ledger[change.floorKey] = entry;
    return entry;
}

/** 只保留最近约 50 楼 / 256KB */
export function pruneStores(st) {
    if (!st) return;
    const ledger = ensureLedgerShape(st);
    const keys = Object.keys(ledger).sort((a, b) => Number(a) - Number(b));
    while (keys.length > MAX_LEDGER_FLOORS) {
        const k = keys.shift();
        delete ledger[k];
    }
    const ledgerSize = () => {
        try { return JSON.stringify(ledger).length; } catch { return 0; }
    };
    while (keys.length > 5 && ledgerSize() > MAX_LEDGER_BYTES) {
        const k = keys.shift();
        delete ledger[k];
    }
    const maxIdx = keys.length ? Math.max(...keys.map((k) => Number(k) || 0)) : -1;
    const minKeep = maxIdx - MAX_LEDGER_FLOORS;
    if (Array.isArray(st.syncJournal)) {
        st.syncJournal = st.syncJournal.filter((j) => Number(j.idx) >= minKeep);
        let guard = 0;
        while (st.syncJournal.length > 10 && guard++ < 200) {
            let size = 0;
            try { size = JSON.stringify(st.syncJournal).length; } catch { size = 0; }
            if (size <= MAX_LEDGER_BYTES) break;
            st.syncJournal.shift();
        }
    }
    if (Array.isArray(st.syncAnomalies) && st.syncAnomalies.length > 200) {
        st.syncAnomalies = st.syncAnomalies.slice(-200);
    }
    if (Array.isArray(st.syncTombstones) && st.syncTombstones.length > 200) {
        st.syncTombstones = st.syncTombstones.slice(-200);
    }
}

/** 用于 UI 的历史变化摘要压缩 */
export function summarizeJournalEntries(entries) {
    const list = Array.isArray(entries) ? entries : [];
    const changes = [];
    for (const e of list) {
        for (const ch of (e?.changes || [])) changes.push(ch);
    }
    let walletDelta = 0;
    let hasWallet = false;
    let walletCurrency = '';
    let msgCount = 0;
    let contactAdded = 0;
    let contactField = 0;
    let noteCount = 0;
    let calendarCount = 0;
    let backpackCount = 0;
    let memoryCount = 0;
    let geoCount = 0;
    let timeLabel = '';
    const items = [];
    for (const ch of changes) {
        const cat = ch.cat || '';
        if (cat === 'time') { timeLabel = ch.label || '时间变化'; }
        else if (cat === 'wallet') {
            if (ch.op === 'delta' || ch.path === 'wallet.balance') {
                hasWallet = true;
                walletDelta += Number(ch.delta ?? ((Number(ch.after) || 0) - (Number(ch.before) || 0))) || 0;
            } else if (ch.path === 'wallet.currency') {
                hasWallet = true;
                walletCurrency = `${ch.before || ''}→${ch.after || ''}`;
            }
        } else if (cat === 'message') msgCount++;
        else if (cat === 'contact') {
            if (ch.op === 'push') contactAdded++;
            else contactField++;
        } else if (cat === 'note') noteCount++;
        else if (cat === 'calendar') calendarCount++;
        else if (cat === 'backpack') backpackCount++;
        else if (cat === 'memory') memoryCount++;
        else if (cat === 'geo') geoCount++;
    }
    if (timeLabel) items.push(timeLabel);
    if (hasWallet) {
        if (walletCurrency) items.push(`币种 ${walletCurrency}`);
        if (walletDelta) items.push(`钱包 ${walletDelta > 0 ? '+' : ''}${Math.round(walletDelta * 100) / 100}`);
    }
    if (msgCount > 0) items.push(`微信 ${msgCount} 条`);
    if (contactAdded > 0 || contactField > 0) {
        const parts = [];
        if (contactAdded > 0) parts.push(`新增联系人 ${contactAdded}`);
        if (contactField > 0) parts.push(`联系人变更 ${contactField} 项`);
        items.push(parts.join(' / '));
    }
    if (noteCount > 0) items.push(`备忘 ${noteCount} 条`);
    if (calendarCount > 0) items.push(`日程 ${calendarCount} 项`);
    if (backpackCount > 0) items.push(`背包 ${backpackCount} 项`);
    if (memoryCount > 0) items.push(`人物记忆 ${memoryCount} 项`);
    if (geoCount > 0) items.push(`位置 ${geoCount} 项`);
    return items;
}
