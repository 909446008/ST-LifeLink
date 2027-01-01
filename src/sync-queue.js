/**
 * ST-LifeLink · 正文同步串行队列（D34 / D36 / D37 的执行中枢）
 * - 事件只标脏；worker 用 chat + scanLedger 对账推导待办（纯字符串 hash，零 AI）
 * - 同步单元 = turn（用户楼 + 紧随 AI 楼）；只有用户楼先入队等待，不单独为它调模型
 * - 同一会话单 worker 串行；提交前复验楼层 hash；失败不重试风暴（记 lastError 与失败楼）
 * - 检测到重 roll / 改字 / 删楼 / 切 swipe：冻结事件、暂停派生动作、弹非阻断轻确认
 */

import { getSTContext, getActiveChatId, normalizeName, parseJsonLoose, uid, deepClone } from './utils.js';
import { getSettings } from './settings.js';
import { getChatState, saveChatState, isManualLocked } from './storage.js';
import {
    hashText, getMessageText, isUserMessage, getMsgId, getSwipeId, deriveTurns, deriveWaitingTurn,
    ensureLedgerShape, bootstrapLedger, verifyLedgerAgainstChat, nextPendingTurns, registerLedgerEntry,
    refreshLedgerEntry, pruneStores, summarizeJournalEntries, MIN_SCAN_TEXT_LEN,
} from './scan-ledger.js';
import {
    revertFloorJournal, freezeEventsFrom, unfreezeEventsFrom, tombstoneFloorArtifacts, contactPath, chatsPath,
} from './sync-journal.js';
import {
    addAnomaly, resolveAnomaly as resolveAnomalyRecord, detectTextReconciliation, makeTimeDraft,
    makeDuplicateMessageDraft, makeWalletDraft, makeContactDraft, makeBackpackDraft, makeCalendarDraft,
} from './sync-reconcile.js';
import {
    captureInjectionSnapshot, markInjectedEventsSynced, syncPromptInjectionToST,
} from './sync-inject.js';
import {
    setHostGenerating, setGateBlocker, isHostGenerating, scheduleActionWorker, markPendingActionsStale,
    normalizePendingActions, isGateOpen, refreshUi, notifyUi,
} from './sync-gate.js';
import { runLifeLinkAi } from './ai-router.js';
import { renderPromptMessages } from './prompts.js';
import { pushCharacterInfoToBubbleSkin } from './bridge-client.js';
import { syncFromMvuToLifeLink } from './mvu-sync.js';
import { parseWorldTimeText, applyWorldTimePatch } from './world-clock.js';
import { isContactFrozen } from './social-relations.js';
import { pushQqFriendNotice } from './qq-members.js';
import { rollbackEcoFrom } from './eco-event-bus.js';
import { rollbackDigestsFrom, scheduleMemoryDigest } from './memory-digest.js';
import { rebuildCommittedState } from './timeline-store.js';

const runtimes = new Map();
const listeners = new Set();
const uiHooks = { notify: null, refresh: null, onDrained: null };

function resolveChatId(chatId = '') {
    return chatId ? String(chatId) : getActiveChatId();
}

function getRuntime(chatId) {
    let rt = runtimes.get(chatId);
    if (!rt) {
        rt = {
            running: false, paused: false, failed: null, decision: null, pendingConfirm: null,
            forcedRequests: [], pumpWaiters: [], dirty: false, pumpTimer: null, lastResult: null,
            consecutiveFailures: 0, forceRun: false, forceRetry: false, autoRetried: false, reverting: false, dirtyTimer: null,
        };
        runtimes.set(chatId, rt);
    }
    return rt;
}

export function configureSyncHooks(hooks = {}) {
    if (hooks.notify !== undefined) uiHooks.notify = typeof hooks.notify === 'function' ? hooks.notify : null;
    if (hooks.refresh !== undefined) uiHooks.refresh = typeof hooks.refresh === 'function' ? hooks.refresh : null;
    if (hooks.onDrained !== undefined) uiHooks.onDrained = typeof hooks.onDrained === 'function' ? hooks.onDrained : null;
}

export function subscribeSyncState(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
}

function emit(chatId) {
    if (listeners.size === 0) return;
    let state;
    try { state = getSyncState(chatId); } catch { return; }
    for (const fn of listeners) {
        try { fn(state); } catch { /* ignore */ }
    }
}

function notifyUser(payload, chatId = '') {
    if (!payload) return;
    const id = resolveChatId(chatId);
    const rt = getRuntime(id);
    try {
        if (typeof rt.onNotify === 'function') { rt.onNotify(payload); return; }
        if (uiHooks.notify) { uiHooks.notify(payload); return; }
        notifyUi(payload.title || 'LifeLink', payload.body || '', payload.app || '');
    } catch { /* ignore */ }
}

/** 纯函数：推导待办数量（不写状态） */
function peekPending(chat, st) {
    const ledger = st.scanLedger && typeof st.scanLedger === 'object' ? st.scanLedger : {};
    const keys = Object.keys(ledger);
    const turns = deriveTurns(chat);
    let scannable;
    if (keys.length === 0) {
        const lastFloor = Number(st.lastScannedFloor);
        if (Number.isFinite(lastFloor) && lastFloor >= 0) scannable = turns.filter((t) => t.idx > lastFloor);
        else scannable = turns.length > 0 ? [turns[turns.length - 1]] : [];
    } else {
        scannable = turns.filter((t) => !ledger[t.floorKey]);
    }
    const w = deriveWaitingTurn(chat);
    return { scannable, waiting: w ? [w] : [] };
}

function sanitizeConfirm(pc) {
    if (!pc) return null;
    return {
        id: pc.id,
        chatId: pc.chatId,
        minIdx: pc.minIdx,
        at: pc.at,
        items: pc.items.map((it) => ({ floorKey: it.floorKey, idx: it.idx, kind: it.kind, title: it.title, diff: it.diff })),
        diffLines: pc.diffLines || [],
    };
}

export function getSyncState(chatId = '') {
    const id = resolveChatId(chatId);
    const rt = getRuntime(id);
    const st = getChatState(id);
    const ctx = getSTContext();
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    normalizePendingActions(st);
    const peek = peekPending(chat, st);
    let scannable = peek.scannable;
    if (rt.failed) scannable = scannable.filter((t) => t.floorKey !== rt.failed.floorKey);
    if (!getSettings().autoSyncFromStory) scannable = [];
    const actions = st.pendingActions || [];
    return {
        chatId: id,
        scanning: rt.running,
        paused: rt.paused,
        queueCount: scannable.length + peek.waiting.length,
        scannableCount: scannable.length,
        waitingCount: peek.waiting.length,
        lastSyncedIdx: Number(st.syncMeta?.lastSyncedIdx ?? st.lastScannedFloor ?? -1),
        lastSyncedAt: Number(st.syncMeta?.lastSyncedAt) || 0,
        lastError: String(st.syncMeta?.lastError || ''),
        failed: rt.failed ? { ...rt.failed } : null,
        decision: rt.decision ? { kind: rt.decision.kind, idx: rt.decision.idx, error: rt.decision.error } : null,
        pendingConfirm: sanitizeConfirm(rt.pendingConfirm),
        anomalies: (st.syncAnomalies || []).filter((a) => a && a.status === 'pending'),
        anomalyCount: (st.syncAnomalies || []).filter((a) => a && a.status === 'pending').length,
        actions: {
            queued: actions.filter((a) => a && a.status === 'queued').length,
            running: actions.filter((a) => a && a.status === 'running').length,
            failed: actions.filter((a) => a && a.status === 'failed').length,
        },
        rev: Number(st.rev) || 0,
        reverting: Boolean(rt.reverting),
        gateOpen: isGateOpen(id),
        autoSync: Boolean(getSettings().autoSyncFromStory),
    };
}

export function isQueueBlocked(chatId = '') {
    const id = resolveChatId(chatId);
    const rt = getRuntime(id);
    if (rt.running || rt.pendingConfirm || rt.decision || rt.forcedRequests.length > 0 || rt.pumpWaiters.length > 0) return true;
    if (isHostGenerating()) return true;
    const s = getSettings();
    if (!s.enabled) return false;
    if (!s.autoSyncFromStory) return false;
    const ctx = getSTContext();
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    const st = getChatState(id);
    const peek = peekPending(chat, st);
    let list = peek.scannable;
    if (rt.failed) list = list.filter((t) => t.floorKey !== rt.failed.floorKey);
    return list.length > 0;
}

export function isSyncDrained(chatId = '') {
    return !isQueueBlocked(chatId);
}

export function pauseSync(chatId = '') {
    const rt = getRuntime(resolveChatId(chatId));
    rt.paused = true;
    emit(resolveChatId(chatId));
}

export function resumeSync(chatId = '') {
    const id = resolveChatId(chatId);
    const rt = getRuntime(id);
    rt.paused = false;
    emit(id);
    schedulePump(id, { force: true });
}

export function isSyncPaused(chatId = '') {
    return getRuntime(resolveChatId(chatId)).paused;
}

/**
 * 纯 hash 校验所有已登记楼。发现变化 → 冻结事件、暂停派生动作、生成待确认项。
 * 策略：ask（默认）/ auto-revert / notify
 */
export function verifyLedger(chatId = '') {
    const id = resolveChatId(chatId);
    const rt = getRuntime(id);
    const ctx = getSTContext();
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    const st = getChatState(id);
    ensureLedgerShape(st);
    const bs = bootstrapLedger(st, chat);
    if (bs.baselined > 0) saveChatState(id);
    if (rt.pendingConfirm) return rt.pendingConfirm;
    const vr = verifyLedgerAgainstChat(chat, st.scanLedger);
    if (vr.benignUpdated > 0) saveChatState(id);
    if (vr.changes.length === 0) return null;

    const minIdx = Math.min(...vr.changes.map((c) => c.idx));
    const items = vr.changes.map((ch) => {
        const journals = (st.syncJournal || []).filter((j) => j && (Number(j.idx) === ch.idx || j.floorKey === ch.floorKey));
        const diff = summarizeJournalEntries(journals);
        let title = `第 ${ch.idx} 楼已重新生成 / 修改`;
        if (ch.kind === 'deleted') title = `第 ${ch.idx} 楼已删除`;
        else if (ch.kind === 'user-edited') title = `第 ${ch.idx} 楼的用户消息已修改`;
        return { floorKey: ch.floorKey, idx: ch.idx, kind: ch.kind, title, diff };
    });
    const diffLines = [];
    const seen = new Set();
    for (const it of items) {
        for (const line of it.diff) {
            if (!seen.has(line)) { seen.add(line); diffLines.push(line); }
        }
    }
    freezeEventsFrom(st, minIdx);
    rt.pendingConfirm = {
        id: uid('roll'),
        chatId: id,
        at: Date.now(),
        minIdx,
        changes: vr.changes.map((c) => ({ floorKey: c.floorKey, idx: c.idx, kind: c.kind, oldHash: c.oldEntry?.textHash || '', newHash: c.newHash || '', newUserHash: c.newUserHash || '', msgId: c.msgId || '', swipeId: c.swipeId || 0 })),
        items,
        diffLines,
    };
    saveChatState(id);
    emit(id);
    const policy = getSettings().syncRollPolicy || 'ask';
    if (policy === 'auto-revert') {
        Promise.resolve().then(() => { try { resolveFloorChange('revert', { chatId: id, auto: true }); } catch { /* ignore */ } });
    } else if (policy === 'notify') {
        Promise.resolve().then(() => { try { resolveFloorChange('keep', { chatId: id, auto: true, notifyOnly: true }); } catch { /* ignore */ } });
    }
    return rt.pendingConfirm;
}

function collectProducedMessageIds(st, cutoffTs = 0) {
    const ids = [];
    for (const a of (st.pendingActions || [])) {
        if (!a || !Array.isArray(a.producedMessageIds)) continue;
        if (cutoffTs > 0 && Number(a.createdAt) < cutoffTs) continue;
        for (const mid of a.producedMessageIds) if (mid) ids.push(mid);
    }
    return ids;
}

/**
 * 重 roll 决策：'revert' 回退并重扫 / 'keep' 保留现状（更新指纹并重扫新楼）
 */
export function resolveFloorChange(choice, { chatId = '', notifyOnly = false } = {}) {
    const id = resolveChatId(chatId || '');
    let rt = getRuntime(id);
    if (!rt.pendingConfirm) {
        // 从调用方 chatId 找
        for (const [cid, r] of runtimes.entries()) {
            if (r.pendingConfirm) { rt = r; break; }
        }
    }
    const pc = rt.pendingConfirm;
    if (!pc) return null;
    const cid = pc.chatId || id;
    const st = getChatState(cid);
    if (!Array.isArray(st.scanLedger)) ensureLedgerShape(st);

    if (choice === 'revert') {
        rt.reverting = true;
        const revRes = revertFloorJournal(st, pc.minIdx);
        for (const sk of (revRes.skipped || [])) {
            addAnomaly(st, {
                floorKey: sk.floorKey, idx: sk.idx, type: 'manual-lock', field: sk.change?.path || '',
                current: '用户手动值', proposed: sk.change?.after ?? sk.change?.before ?? null,
                label: `回退跳过：${sk.reason}`,
            });
        }
        const affectedJournal = (st.syncJournal || []).filter((j) => Number(j.idx) >= pc.minIdx);
        const earliestAffected = affectedJournal.length > 0
            ? Math.min(...affectedJournal.map((j) => Number(j.worldAt) || 0).filter((n) => n > 0))
            : 0;
        const produced = collectProducedMessageIds(st, Number.isFinite(earliestAffected) && earliestAffected > 0 ? earliestAffected : pc.at);
        const tombstoned = tombstoneFloorArtifacts(st, pc.minIdx, { producedMessageIds: produced, floorKey: String(pc.minIdx) });
        const ecoReverted = rollbackEcoFrom(cid, pc.minIdx);
        const digestsReverted = rollbackDigestsFrom(st, pc.minIdx);
        rebuildCommittedState(cid, { save: false });
        for (const key of Object.keys(st.scanLedger)) {
            if (Number(key) >= pc.minIdx) delete st.scanLedger[key];
        }
        st.lastScannedFloor = Math.min(Number(st.lastScannedFloor) >= 0 ? Number(st.lastScannedFloor) : pc.minIdx - 1, pc.minIdx - 1);
        const prevSynced = Number(st.syncMeta?.lastSyncedIdx);
        const nextSynced = Math.min(Number.isFinite(prevSynced) && prevSynced >= 0 ? prevSynced : pc.minIdx - 1, pc.minIdx - 1);
        st.syncMeta = { ...(st.syncMeta || {}), lastSyncedIdx: nextSynced, lastError: '' };
        rt.pendingConfirm = null;
        rt.reverting = false;
        rt.failed = null;
        saveChatState(cid);
        emit(cid);
        notifyUser({
            title: '已回退并重扫',
            body: `第 ${pc.minIdx} 楼及之后的旧剧情写入已回退${tombstoned ? `，作废 ${tombstoned} 项旧副作用` : ''}，正在用最新正文重扫`,
            app: 'sync',
        }, cid);
        schedulePump(cid, { force: true });
        return { choice: 'revert', revertedEntries: revRes.revertedEntries, skipped: revRes.skipped, tombstoned, ecoReverted, digestsReverted };
    }

    // keep：更新指纹为新内容、清冻结、重扫新楼；受影响楼的旧账不再保留（避免日后二次回退误删已认可的写入）
    for (const ch of pc.changes) refreshLedgerEntry(st, ch);
    unfreezeEventsFrom(st, pc.minIdx);
    const changedKeys = new Set(pc.changes.map((c) => String(c.floorKey)));
    if (Array.isArray(st.syncJournal)) {
        st.syncJournal = st.syncJournal.filter((j) => !changedKeys.has(String(j.floorKey)));
    }
    const ledgerKeys = Object.keys(st.scanLedger).map((k) => Number(k)).filter((n) => Number.isFinite(n));
    const maxIdx = ledgerKeys.length ? Math.max(...ledgerKeys) : -1;
    st.lastScannedFloor = Math.max(st.lastScannedFloor, maxIdx);
    st.syncMeta = { ...(st.syncMeta || {}), lastSyncedIdx: Math.max(Number(st.syncMeta?.lastSyncedIdx) || -1, maxIdx), lastError: '' };
    rt.pendingConfirm = null;
    rt.failed = null;
    saveChatState(cid);
    emit(cid);
    notifyUser({
        title: notifyOnly ? '正文已变更' : '已保留现状',
        body: `第 ${pc.minIdx} 楼起的正文变化已记录，旧同步保留，继续扫描新楼`,
        app: 'sync',
    }, cid);
    schedulePump(cid, { force: true });
    return { choice: 'keep', notifiedOnly: Boolean(notifyOnly) };
}

/**
 * 扫描超时 / 连续失败三选：continue（按当前状态继续，记 staleVersion）/ retry / cancel
 */
export function resolveScanDecision(choice, { chatId = '' } = {}) {
    const id = resolveChatId(chatId);
    const rt = getRuntime(id);
    const d = rt.decision;
    if (!d) return false;
    if (choice === 'retry') {
        rt.decision = null;
        rt.failed = null;
        rt.forceRetry = true;
        rt.consecutiveFailures = 0;
        emit(id);
        schedulePump(id, { force: true });
        return true;
    }
    if (choice === 'cancel') {
        const st = getChatState(id);
        const ctx = getSTContext();
        const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
        const peek = peekPending(chat, st);
        for (const t of peek.scannable) registerLedgerEntry(st, t, { changes: [], applied: 0, baseline: true });
        if (peek.scannable.length > 0) {
            const maxIdx = Math.max(...peek.scannable.map((t) => t.idx));
            st.syncMeta = { ...(st.syncMeta || {}), lastSyncedIdx: Math.max(Number(st.syncMeta?.lastSyncedIdx) || -1, maxIdx) };
        }
        rt.decision = null;
        rt.failed = null;
        rt.consecutiveFailures = 0;
        markPendingActionsStale(id, Number(getChatState(id).rev) || 0, '扫描已取消，派生动作按当前状态继续');
        saveChatState(id);
        emit(id);
        scheduleActionWorker(id);
        return true;
    }
    // 默认 / continue：按当前状态继续
    const rev = Number(getChatState(id).rev) || 0;
    rt.decision = null;
    markPendingActionsStale(id, rev, d.kind === 'timeout' ? '扫描超时，派生动作按当前状态继续' : '扫描连续失败，派生动作按当前状态继续');
    saveChatState(id);
    emit(id);
    scheduleActionWorker(id);
    schedulePump(id);
    return true;
}

export function schedulePump(chatId, { force = false } = {}) {
    const id = resolveChatId(chatId);
    const rt = getRuntime(id);
    if (force) rt.forceRun = true;
    if (rt.pumpTimer) return;
    rt.pumpTimer = setTimeout(() => {
        rt.pumpTimer = null;
        pumpQueue(id).catch(() => {});
    }, 0);
}

export function markDirty(chatId = '') {
    const id = resolveChatId(chatId);
    emit(id);
    schedulePump(id);
}

function resolveIdleWaiters(chatId, result) {
    const rt = getRuntime(chatId);
    if (rt.pumpWaiters.length > 0) {
        const list = rt.pumpWaiters.splice(0);
        for (const resolve of list) { try { resolve(result || { skipped: true }); } catch { /* ignore */ } }
    }
}

function buildTurnForIndex(chat, idx) {
    const msg = chat[idx];
    if (!msg || msg.is_system || isUserMessage(msg)) return null;
    const text = getMessageText(msg);
    let userIdx = -1;
    let userText = '';
    for (let j = idx - 1; j >= 0; j--) {
        const pm = chat[j];
        if (!pm || pm.is_system) continue;
        if (isUserMessage(pm)) { userIdx = j; userText = getMessageText(pm); }
        break;
    }
    return {
        idx, floorKey: String(idx), msgId: getMsgId(msg, idx), swipeId: getSwipeId(msg),
        text, textHash: hashText(text), userIdx, userText,
        userHash: userIdx >= 0 ? hashText(userText) : '', charLen: text.trim().length,
    };
}

function withTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
        let done = false;
        const timer = setTimeout(() => {
            if (done) return;
            done = true;
            const err = new Error(`扫描超时（超过 ${Math.round(ms / 1000)} 秒）`);
            err.code = 'SYNC_TIMEOUT';
            reject(err);
        }, ms);
        Promise.resolve(promise).then((v) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve(v);
        }, (e) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            reject(e);
        });
    });
}

function recordFailure(chatId, rt, turn, err, { forcedRetry = false } = {}) {
    const st = getChatState(chatId);
    const msg = String(err?.message || err || '扫描失败').slice(0, 160);
    st.syncMeta = { ...(st.syncMeta || {}), lastError: msg };
    rt.failed = { floorKey: String(turn.idx), idx: turn.idx, textHash: turn.textHash, error: msg, at: Date.now() };
    rt.consecutiveFailures = (Number(rt.consecutiveFailures) || 0) + 1;
    const isTimeout = err?.code === 'SYNC_TIMEOUT';
    // 自动降级：超时或连续失败先自动重试一次；再失败不弹窗，按当前状态继续并记入诊断
    const needFallback = isTimeout || rt.consecutiveFailures >= 2;
    if (needFallback && !rt.autoRetried && !forcedRetry) {
        rt.autoRetried = true;
        rt.forceRetry = true;
        // 主循环看到 forceRetry 会直接重试同一楼，无需另起调度
        saveChatState(chatId);
        emit(chatId);
        return;
    } else if (needFallback) {
        rt.autoRetried = false;
        rt.forceRetry = false;
        rt.failed = null;
        rt.consecutiveFailures = 0;
        st.syncMeta = { ...(st.syncMeta || {}), lastError: msg + '（已自动重试，按当前状态继续）' };
        // 跳过该楼：登记为已处理（无变更），否则闸门会认为它仍待扫而一直阻塞派生动作
        try { registerLedgerEntry(st, turn, { changes: [], applied: 0, skipped: true }); } catch { /* ignore */ }
        st.syncMeta = { ...(st.syncMeta || {}), lastSyncedIdx: Math.max(Number(st.syncMeta?.lastSyncedIdx) || -1, Number(turn.idx) || -1) };
        try { markPendingActionsStale(chatId, Number(st.rev) || 0, isTimeout ? '剧情同步超时，回复基于同步前的状态生成' : '剧情同步失败，回复基于同步前的状态生成'); } catch { /* ignore */ }
        saveChatState(chatId);
        emit(chatId);
        scheduleActionWorker(chatId);
        return;
    }
    saveChatState(chatId);
    emit(chatId);
}

export async function pumpQueue(chatId = '') {
    const id = resolveChatId(chatId);
    const rt = getRuntime(id);
    if (rt.running) { rt.dirty = true; return; }
    const settings = getSettings();
    if (!settings.enabled) { emit(id); resolveIdleWaiters(id, { skipped: true }); return; }
    if (!rt.pendingConfirm && !rt.decision) {
        try { verifyLedger(id); } catch { /* ignore */ }
    }
    if (rt.pendingConfirm || rt.decision) { emit(id); resolveIdleWaiters(id, { skipped: true }); return; }
    if (isHostGenerating()) { emit(id); return; }
    const allowBypass = rt.forceRun || rt.forcedRequests.length > 0;
    if (rt.paused && !allowBypass) { emit(id); resolveIdleWaiters(id, { skipped: true }); return; }
    if (!settings.autoSyncFromStory && !allowBypass) {
        emit(id);
        scheduleActionWorker(id);
        resolveIdleWaiters(id, { skipped: true });
        return;
    }
    rt.forceRun = false;
    rt.running = true;
    rt.lastResult = null;
    emit(id);
    try {
        for (let guard = 0; guard < 200; guard++) {
            if (isHostGenerating()) break;
            if (rt.decision || rt.pendingConfirm) break;
            if (!rt.forcedRequests.length && rt.paused && !allowBypass) break;
            if (!rt.forcedRequests.length && !getSettings().autoSyncFromStory && !allowBypass) break;
            const ctx = getSTContext();
            const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
            const st = getChatState(id);
            ensureLedgerShape(st);
            if (rt.forcedRequests.length === 0) {
                const bs = bootstrapLedger(st, chat);
                if (bs.baselined > 0) saveChatState(id);
                if (!rt.pendingConfirm) verifyLedger(id);
                if (rt.pendingConfirm) break;
            } else {
                bootstrapLedger(st, chat);
            }
            let turn = null;
            let forcedReq = null;
            if (rt.forcedRequests.length > 0) {
                forcedReq = rt.forcedRequests[0];
                turn = buildTurnForIndex(chat, forcedReq.floorIndex);
            } else {
                const pend = nextPendingTurns(chat, st);
                let list = pend.scannable;
                if (rt.failed && !rt.forceRetry) {
                    const fmsg = chat[Number(rt.failed.idx)];
                    if (!fmsg || fmsg.is_system || isUserMessage(fmsg) || hashText(getMessageText(fmsg)) !== rt.failed.textHash) rt.failed = null;
                    else list = list.filter((t) => t.floorKey !== rt.failed.floorKey);
                }
                turn = list[0] || null;
            }
            if (!turn) break;
            if (turn.charLen < MIN_SCAN_TEXT_LEN) {
                const stNow = getChatState(id);
                registerLedgerEntry(stNow, turn, { changes: [], applied: 0 });
                stNow.syncMeta = {
                    ...(stNow.syncMeta || {}),
                    lastSyncedIdx: Math.max(Number(stNow.syncMeta?.lastSyncedIdx) || -1, turn.idx),
                    lastSyncedAt: Date.now(),
                };
                saveChatState(id);
                emit(id);
                if (forcedReq) {
                    rt.forcedRequests.shift();
                    try { forcedReq.resolve({ skipped: true, parsed: false, applied: 0, short: true }); } catch { /* ignore */ }
                }
                continue;
            }
            const res = await scanTurn(id, turn, { forced: Boolean(forcedReq) });
            if (forcedReq) {
                rt.forcedRequests.shift();
                try {
                    forcedReq.resolve(res?.dropped ? { skipped: true, dropped: true, parsed: false, applied: 0 } : (res || { skipped: true }));
                } catch { /* ignore */ }
            }
            if (res?.dropped) continue;
            if (res?.failed) {
                // 自动重试同一楼：保留 forceRetry 让下一轮跳过失败楼过滤；第二次失败由 recordFailure 的 autoRetried 分支静默降级
                if (rt.forceRetry && !rt.decision) continue;
                break;
            }
            rt.lastResult = res;
            rt.consecutiveFailures = 0;
            rt.forceRetry = false;
        }
    } finally {
        rt.running = false;
        emit(id);
        scheduleActionWorker(id);
        if (rt.dirty) {
            rt.dirty = false;
            schedulePump(id);
        } else {
            const drained = isSyncDrained(id);
            resolveIdleWaiters(id, rt.lastResult || { skipped: true });
            if (drained) {
                try { uiHooks.onDrained?.(id); } catch { /* ignore */ }
            }
        }
    }
}

/** 兼容旧导出：手动立即同步 / 指定楼层重扫 */
export function requestScanNow({ chatId = '', floorIndex = null, onNotify = null } = {}) {
    const id = resolveChatId(chatId);
    const rt = getRuntime(id);
    if (onNotify) rt.onNotify = onNotify;
    if (floorIndex !== null && floorIndex !== undefined) {
        return new Promise((resolve) => {
            rt.forcedRequests.push({ floorIndex: Number(floorIndex), resolve });
            schedulePump(id, { force: true });
        });
    }
    return new Promise((resolve) => {
        rt.pumpWaiters.push(resolve);
        rt.forceRun = true;
        schedulePump(id, { force: true });
    });
}

export function retryFailed(chatId = '') {
    const id = resolveChatId(chatId);
    const rt = getRuntime(id);
    if (rt.decision) return resolveScanDecision('retry', { chatId: id });
    rt.failed = null;
    rt.forceRetry = true;
    emit(id);
    schedulePump(id, { force: true });
    return true;
}

export function resolveSyncAnomaly(id, status, chatId = '') {
    const cid = resolveChatId(chatId);
    const st = getChatState(cid);
    const res = resolveAnomalyRecord(st, id, status);
    if (!res) return null;
    saveChatState(cid);
    emit(cid);
    refreshUi();
    return res;
}

export function resetSyncRuntime() {
    for (const rt of runtimes.values()) {
        if (rt.pumpTimer) clearTimeout(rt.pumpTimer);
    }
    runtimes.clear();
}

/* ============================ 宿主事件（只标脏） ============================ */

export function onHostGenerationStarted(chatId = '') {
    const id = resolveChatId(chatId);
    setHostGenerating(true);
    try { captureInjectionSnapshot(id); } catch { /* ignore */ }
    emit(id);
}

export function onHostGenerationEnded(chatId = '') {
    const id = resolveChatId(chatId);
    setHostGenerating(false);
    markDirty(id);
}

export function onHostMessageReceived(chatId = '') {
    const id = resolveChatId(chatId);
    markDirty(id);
    rebuildCommittedState(id);
    scheduleMemoryDigest(id);
}

export function onHostMessageSent(chatId = '') {
    markDirty(resolveChatId(chatId));
}

export function onHostFloorMutation(chatId = '') {
    const id = resolveChatId(chatId);
    try { verifyLedger(id); } catch { /* ignore */ }
    rebuildCommittedState(id);
    markDirty(id);
}

export function onHostChatChanged(chatId = '') {
    markDirty(resolveChatId(chatId));
}

export function onVisibilityChange(chatId = '') {
    const id = resolveChatId(chatId);
    try { verifyLedger(id); } catch { /* ignore */ }
    markDirty(id);
}

/* ============================ 扫描核心 ============================ */

async function scanTurn(chatId, turn, { forced = false } = {}) {
    const rt = getRuntime(chatId);
    const ctx = getSTContext();
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    const liveMsg = chat[turn.idx];
    if (!liveMsg || liveMsg.is_system || isUserMessage(liveMsg)) return { dropped: true };
    const liveText = getMessageText(liveMsg);
    if (!forced && hashText(liveText) !== turn.textHash) return { dropped: true };

    // 顺手同步一次 MVU 结构化变量（零模型成本，与原逻辑一致）
    try { syncFromMvuToLifeLink(chatId); } catch { /* ignore */ }

    const st0 = getChatState(chatId);
    const snap = {
        worldTime: deepClone(st0.worldTime),
        wallet: {
            balance: Number(st0.wallet?.balance) || 0,
            currency: st0.wallet?.currency || '¥',
            initialized: Boolean(st0.wallet?.initialized),
        },
        contacts: Object.fromEntries((st0.contacts || []).map((c) => [c.norm, {
            status: c.status, relation: c.relation || '', gender: c.gender || '',
            affection: Number(c.affection ?? 50), blocked: Boolean(c.social?.mine?.blocked),
        }])),
        memory: deepClone(st0.memoryBook || {}),
    };

    const s = getSettings();
    const userName = ctx?.name1 || '用户';
    const messages = renderPromptMessages('storyScan', {
        user: userName,
        time: `${snap.worldTime.date} ${snap.worldTime.time}`,
        currency: snap.wallet.currency,
        floorText: liveText.slice(0, 35000),
    });
    const timeoutMs = Math.max(500, Number(s.syncScanTimeoutMs) || 60000);
    let raw;
    try {
        raw = await withTimeout(
            runLifeLinkAi({ task: 'storyScan', messages, temperature: 0.15, timeoutMs: Math.max(45000, timeoutMs) }),
            timeoutMs,
        );
    } catch (err) {
        const m2 = chat[turn.idx];
        if (!forced && (!m2 || m2.is_system || isUserMessage(m2) || hashText(getMessageText(m2)) !== turn.textHash)) {
            return { dropped: true };
        }
        recordFailure(chatId, rt, turn, err, { forcedRetry: forced });
        return { ok: false, failed: true };
    }
    // 提交前复验楼层 hash：变了 / 被删就丢弃结果，把最新内容重新入队
    const msgNow = chat[turn.idx];
    if (!msgNow || msgNow.is_system || isUserMessage(msgNow)) return { dropped: true };
    if (hashText(getMessageText(msgNow)) !== turn.textHash) return { dropped: true };

    const data = parseJsonLoose(raw);
    if (!data || typeof data !== 'object') {
        recordFailure(chatId, rt, turn, new Error('扫描结果解析失败'), { forcedRetry: forced });
        return { ok: false, failed: true };
    }
    return applyScanData(chatId, turn, data, { snap, text: liveText, forced });
}

async function applyScanData(chatId, turn, data, { snap, text, forced = false }) {
    const st = getChatState(chatId);
    const s = getSettings();
    const floorKey = String(turn.idx);
    const idx = turn.idx;
    const changes = [];
    const notices = [];
    const drafts = [];
    const charPushes = [];
    let applied = 0;
    const push = (ch) => { changes.push(ch); };
    const hasAny = (v) => Boolean(v && typeof v === 'object' && Object.keys(v).length > 0);

    /* ---------- 1) 世界时间 ---------- */
    if (data.worldTime && (data.worldTime.date || data.worldTime.time)) {
        const p = parseWorldTimeText(`${data.worldTime.date || ''} ${data.worldTime.time || ''}`) || {};
        const pDate = p.date || (/^\d{4}-\d{2}-\d{2}$/.test(String(data.worldTime.date || '')) ? String(data.worldTime.date) : '');
        const pTime = p.time || '';
        const curWt = st.worldTime || {};
        const dirtyTime = (pDate && pDate !== curWt.date) || (pTime && pTime !== curWt.time);
        if (dirtyTime) {
            if (curWt.source === 'manual') {
                drafts.push({
                    floorKey, idx, type: 'manual-lock', field: 'worldTime',
                    current: `${curWt.date} ${curWt.time}`, proposed: `${pDate || curWt.date} ${pTime || curWt.time}`,
                    label: `手动时钟已锁定（${curWt.date} ${curWt.time}），未覆盖为 ${pDate || ''} ${pTime || ''}`,
                });
            } else if (snap.worldTime && (curWt.date !== snap.worldTime.date || curWt.time !== snap.worldTime.time)) {
                drafts.push({
                    floorKey, idx, type: 'version-conflict', field: 'worldTime',
                    current: `${curWt.date} ${curWt.time}`, proposed: `${pDate || curWt.date} ${pTime || curWt.time}`,
                    label: '扫描请求期间时间被其他来源修改，未自动覆盖',
                });
            } else {
                const td = makeTimeDraft({ st, proposedDate: pDate, proposedTime: pTime, floorKey, idx });
                if (td) drafts.push(td);
                else {
                    const before = deepClone(st.worldTime);
                    const patch = { date: pDate || '', time: pTime || '', weekday: p.date ? '' : String(data.worldTime.weekday || '') };
                    if (applyWorldTimePatch(st, patch, 'story')) {
                        push({
                            path: 'worldTime', op: 'set', id: '', before, after: deepClone(st.worldTime), cat: 'time',
                            label: `时间 ${before?.time || before?.date || ''}→${st.worldTime.time || st.worldTime.date || ''}`,
                        });
                        applied++;
                    }
                }
            }
        }
    }

    /* ---------- 2) 钱包（加法增量可合并；负数 / 币种不符进对账） ---------- */
    if (data.wallet && typeof data.wallet === 'object') {
        const delta = Number(data.wallet.delta ?? data.wallet.amount ?? 0) || 0;
        const curCode = String(data.wallet.currency || '').trim();
        if (curCode && curCode !== (st.wallet?.currency || '¥')) {
            drafts.push({
                floorKey, idx, type: 'currency', field: 'wallet.currency',
                current: st.wallet?.currency || '¥', proposed: curCode,
                label: `正文出现新币种「${curCode}」，当前钱包币种为 ${st.wallet?.currency || '¥'}`,
            });
        }
        if (delta && isManualLocked(st, 'wallet.balance')) {
            drafts.push({ floorKey, idx, type: 'wallet', field: 'wallet.balance', current: Number(st.wallet.balance) || 0, proposed: Math.round(((Number(st.wallet.balance) || 0) + delta) * 100) / 100, label: '钱包刚被手动修改，正文的 ' + delta + ' 未自动入账' });
        } else if (delta) {
            const wd = makeWalletDraft({ st, delta, proposedCurrency: '', floorKey, idx });
            if (wd.length > 0) drafts.push(...wd);
            else {
                const before = Number(st.wallet.balance) || 0;
                const after = Math.round((before + delta) * 100) / 100;
                const wasInit = Boolean(st.wallet.initialized);
                st.wallet.balance = after;
                st.wallet.initialized = true;
                const txId = uid('tx');
                if (!Array.isArray(st.wallet.ledger)) st.wallet.ledger = [];
                st.wallet.ledger.unshift({
                    id: txId, delta, balanceAfter: after, reason: String(data.wallet.reason || '剧情收支').slice(0, 40),
                    peer: '', time: `${st.worldTime?.date || ''} ${st.worldTime?.time || ''}`, source: 'story',
                });
                if (st.wallet.ledger.length > 120) st.wallet.ledger = st.wallet.ledger.slice(0, 120);
                if (!wasInit) push({ path: 'wallet.initialized', op: 'set', id: '', before: false, after: true, cat: 'wallet', label: '钱包启用' });
                push({
                    path: 'wallet.balance', op: 'delta', id: txId, before, after, delta, cat: 'wallet',
                    label: `钱包 ${delta > 0 ? '+' : ''}${delta}${st.wallet.currency || ''}`,
                });
                applied++;
            }
        }
    }

    /* ---------- 3) 联系人 ---------- */
    for (const c of (Array.isArray(data.contacts) ? data.contacts : [])) {
        if (!c?.name) continue;
        const norm = normalizeName(c.name);
        const exist = (st.contacts || []).find((x) => x && x.norm === norm);
        const nextStatus = c.action === 'friend_request' ? 'pending' : (c.action === 'friend' ? 'friend' : (exist?.status || 'discovered'));
        const deltaAff = Number(c.affectionDelta) || 0;
        if (exist) {
            const curStatus = exist.status;
            const snapC = snap.contacts[norm];
            let blockedContact = false;
            const frozenContact = isContactFrozen(exist) || isContactFrozen(exist, 'qq');
            if (frozenContact && nextStatus !== curStatus) {
                drafts.push(makeContactDraft({ floorKey, idx, name: c.name, norm, field: 'status', current: curStatus, proposed: nextStatus, label: `${c.name} 已被${exist.social?.mine?.deleted ? '删除' : '拉黑'}，正文提到的状态变动进对账，不直接写入（好感跟随正文）` }));
            }
            const manualBlocked = curStatus === 'blocked' || Boolean(exist.social?.mine?.blocked);
            if (c.action && nextStatus !== curStatus) {
                if (manualBlocked) {
                    drafts.push(makeContactDraft({ floorKey, idx, name: c.name, norm, field: 'status', current: curStatus, proposed: nextStatus, label: `${c.name} 已被手动拉黑 / 改关系，未覆盖状态` }));
                    blockedContact = true;
                } else if (snapC && curStatus !== snapC.status) {
                    drafts.push(makeContactDraft({ floorKey, idx, name: c.name, norm, field: 'status', current: curStatus, proposed: nextStatus, label: `扫描期间 ${c.name} 的关系被手动修改，未自动覆盖` }));
                    blockedContact = true;
                }
            }
            if (!frozenContact && !blockedContact && nextStatus !== curStatus) {
                exist.status = nextStatus;
                exist.updatedAt = Date.now();
                push({ path: contactPath(norm, 'status'), op: 'set', id: norm, before: curStatus, after: nextStatus, cat: 'contact', label: `联系人 ${c.name} 状态 ${curStatus}→${nextStatus}` });
                applied++;
            }
            for (const field of ['relation', 'gender']) {
                if (c[field] !== undefined && c[field] !== '' && c[field] !== exist[field]) {
                    if (snapC && snapC[field] && snapC[field] !== exist[field]) {
                        drafts.push(makeContactDraft({ floorKey, idx, name: c.name, norm, field, current: exist[field] || '', proposed: c[field], label: `${c.name} 的 ${field} 在扫描期间被手动修改，未覆盖` }));
                        continue;
                    }
                    const beforeVal = exist[field] || '';
                    exist[field] = c[field];
                    exist.updatedAt = Date.now();
                    push({ path: contactPath(norm, field), op: 'set', id: norm, before: beforeVal, after: c[field], cat: 'contact', label: `${c.name} ${field} ${beforeVal || '空'}→${c[field]}` });
                    applied++;
                }
            }
            if (deltaAff && isManualLocked(st, 'contact:' + norm + ':affection')) {
                drafts.push(makeContactDraft({ floorKey, idx, name: c.name, norm, field: 'affection', current: Number(exist.affection ?? 50), proposed: Math.max(0, Math.min(100, (Number(exist.affection ?? 50)) + deltaAff)), label: c.name + ' 的好感刚被手动修改，正文的 ' + deltaAff + ' 未自动应用' }));
            } else if (deltaAff && snapC && Number(snapC.affection) !== Number(exist.affection ?? 50)) {
                drafts.push(makeContactDraft({ floorKey, idx, name: c.name, norm, field: 'affection', current: Number(exist.affection ?? 50), proposed: Math.max(0, Math.min(100, (Number(exist.affection ?? 50)) + deltaAff)), label: `${c.name} 的好感在扫描期间被手动修改，未覆盖` }));
            } else if (deltaAff) {
                const beforeAff = Number(exist.affection ?? 50);
                const afterAff = Math.max(0, Math.min(100, beforeAff + deltaAff));
                if (afterAff !== beforeAff) {
                    exist.affection = afterAff;
                    exist.updatedAt = Date.now();
                    push({ path: contactPath(norm, 'affection'), op: 'delta', id: norm, before: beforeAff, after: afterAff, delta: afterAff - beforeAff, cat: 'contact', label: `${c.name} 好感 ${deltaAff > 0 ? '+' : ''}${deltaAff}` });
                    applied++;
                }
            }
            if (c.action === 'friend_request') notices.push({ title: '新的好友申请', body: `${c.name} 请求添加你为微信好友`, app: 'contacts' });
            if (c.action === 'friend_request') pushQqFriendNotice(st, { name: c.name, norm: contact.norm, dir: 'in', status: 'pending', note: '来自剧情正文', atWorld: `${st.worldTime?.date || ''} ${st.worldTime?.time || ''}`.trim() });
        } else {
            const contact = {
                id: uid('ct'), name: String(c.name).trim(), norm, alias: '', gender: c.gender || 'unknown',
                relation: c.relation || '', affection: Math.max(0, Math.min(100, 50 + deltaAff)),
                status: nextStatus, note: '', avatarRef: '', moodAvatars: {}, updatedAt: Date.now(),
            };
            if (!Array.isArray(st.contacts)) st.contacts = [];
            st.contacts.push(contact);
            push({ path: 'contacts', op: 'push', id: norm, before: null, after: deepClone(contact), cat: 'contact', label: `新增联系人 ${contact.name}` });
            applied++;
            if (c.action === 'friend_request') notices.push({ title: '新的好友申请', body: `${c.name} 请求添加你为微信好友`, app: 'contacts' });
        }
    }

    /* ---------- 4) 微信消息 ---------- */
    for (const m of (Array.isArray(data.messages) ? data.messages : [])) {
        if (!m?.peer || !m?.text) continue;
        const peerNorm = normalizeName(m.peer);
        let peer = (st.contacts || []).find((x) => x && x.norm === peerNorm);
        if (!peer) {
            peer = { id: uid('ct'), name: String(m.peer).trim(), norm: peerNorm, alias: '', gender: 'unknown', relation: '', affection: 50, status: 'discovered', note: '', avatarRef: '', moodAvatars: {}, updatedAt: Date.now() };
            if (!Array.isArray(st.contacts)) st.contacts = [];
            st.contacts.push(peer);
            push({ path: 'contacts', op: 'push', id: peerNorm, before: null, after: deepClone(peer), cat: 'contact', label: `新增联系人 ${peer.name}` });
            applied++;
        } else if (isContactFrozen(peer) || isContactFrozen(peer, 'qq')) {
            drafts.push(makeContactDraft({ floorKey, idx, name: peer.name, norm: peerNorm, field: 'status', current: peer.status, proposed: '消息送达', label: `${peer.name} 已被${peer.social?.mine?.deleted ? '删除' : '拉黑'}，忽略正文中的消息与状态恢复` }));
            continue;
        } else if (peer.status === 'discovered') {
            // 真实微信：正文出现的人不是自动好友，须经通讯录「加好友」判定链才升 friend
        }
        if (peer.status === 'blocked' || peer.social?.mine?.blocked) {
            drafts.push(makeContactDraft({ floorKey, idx, name: peer.name, norm: peerNorm, field: 'status', current: 'blocked', proposed: '消息送达', label: `${peer.name} 已拉黑，忽略正文中的消息` }));
            continue;
        }
        const sender = m.sender === 'user' ? 'user' : 'npc';
        const dup = makeDuplicateMessageDraft({ st, peerNorm, sender, text: m.text, floorKey, idx, peerName: peer.name });
        if (dup) { drafts.push(dup); continue; }
        const amount = Number(m.amount) || 0;
        const kind = amount > 0 ? 'transfer' : 'text';
        const msg = {
            id: uid('msg'), sender, kind, text: String(m.text), originalText: '', sticker: null, imageThumb: '',
            file: null, audioId: '', durationSec: 0, amount, transferStatus: amount > 0 ? 'accepted' : '',
            card: null, time: st.worldTime?.time || '12:00', unread: sender !== 'user', source: 'story', floorKey,
            tombstone: false, voidReason: '',
        };
        if (!st.chats || typeof st.chats !== 'object') st.chats = {};
        if (!Array.isArray(st.chats[peerNorm])) st.chats[peerNorm] = [];
        st.chats[peerNorm].push(msg);
        if (st.chats[peerNorm].length > 160) st.chats[peerNorm] = st.chats[peerNorm].slice(-160);
        push({
            path: chatsPath(peerNorm), op: 'push', id: msg.id, before: null,
            after: { sender: msg.sender, kind: msg.kind, text: msg.text.slice(0, 80) }, cat: 'message',
            label: `微信 ${peer.name}：${msg.text.slice(0, 16)}`,
        });
        if (sender !== 'user') notices.push({ title: peer.name, body: msg.text.slice(0, 42), app: 'wechat', peerNorm });
        applied++;
    }

    /* ---------- 5) 备忘录 ---------- */
    for (const n of (Array.isArray(data.notes) ? data.notes : [])) {
        if (!n?.title && !n?.content) continue;
        const note = { id: uid('nt'), title: String(n.title || '剧情备忘'), content: String(n.content || ''), isTodo: Boolean(n.isTodo), done: false, updatedAt: Date.now(), source: 'story' };
        if (!Array.isArray(st.notes)) st.notes = [];
        st.notes.unshift(note);
        push({ path: 'notes', op: 'unshift', id: note.id, before: null, after: { title: note.title, content: note.content.slice(0, 80) }, cat: 'note', label: `备忘：${note.title.slice(0, 16)}` });
        applied++;
    }

    /* ---------- 6) 日程 ---------- */
    for (const ev of (Array.isArray(data.calendar) ? data.calendar : [])) {
        if (!ev?.title) continue;
        const noteId = String(ev.noteId || '').trim();
        if (noteId && !(st.notes || []).some((x) => x && x.id === noteId)) {
            drafts.push(makeCalendarDraft({ floorKey, idx, title: ev.title, reason: `日程「${ev.title}」关联的备忘不存在`, field: `calendar.noteId:${noteId}` }));
            continue;
        }
        if (ev.date && !/^\d{4}-\d{1,2}-\d{1,2}$/.test(String(ev.date))) {
            drafts.push(makeCalendarDraft({ floorKey, idx, title: ev.title, reason: `日程「${ev.title}」日期无效（${ev.date}）` }));
            continue;
        }
        const item = {
            id: uid('cal'), date: String(ev.date || st.worldTime?.date || ''), time: String(ev.time || ''),
            title: String(ev.title), note: '', relatedName: String(ev.relatedName || ''), done: false, source: 'story',
        };
        if (!Array.isArray(st.calendar)) st.calendar = [];
        st.calendar.unshift(item);
        push({ path: 'calendar', op: 'unshift', id: item.id, before: null, after: { date: item.date, time: item.time, title: item.title }, cat: 'calendar', label: `日程：${item.date} ${item.title.slice(0, 14)}` });
        applied++;
    }

    /* ---------- 7) 背包 ---------- */
    for (const it of (Array.isArray(data.backpack) ? data.backpack : [])) {
        if (!it?.name) continue;
        const norm = normalizeName(it.name);
        const found = (st.backpack || []).find((x) => x && normalizeName(x.name) === norm && x.status !== 'sold');
        const qtyDelta = Number(it.qtyDelta ?? it.qty ?? 1) || 1;
        if (!found && qtyDelta < 0) {
            drafts.push(makeBackpackDraft({ floorKey, idx, name: it.name, qtyDelta, qtyNow: 0, label: `背包里找不到「${it.name}」，无法扣减 ${qtyDelta}` }));
            continue;
        }
        if (found) {
            const beforeQty = Number(found.qty) || 1;
            if (qtyDelta < 0 && beforeQty < -qtyDelta) {
                drafts.push(makeBackpackDraft({ floorKey, idx, name: it.name, qtyDelta, qtyNow: beforeQty, label: `背包「${it.name}」数量不足（现有 ${beforeQty}，正文扣减 ${qtyDelta}）` }));
                continue;
            }
            const afterQty = Math.max(0, beforeQty + qtyDelta);
            found.qty = afterQty;
            if (it.desc) found.desc = String(it.desc);
            if (Number(it.estimatedPrice) > 0) found.estimatedPrice = Number(it.estimatedPrice);
            if (afterQty === 0) found.status = 'used';
            push({ path: `backpack.${found.id}.qty`, op: 'delta', id: found.id, before: beforeQty, after: afterQty, delta: afterQty - beforeQty, cat: 'backpack', label: `背包 ${it.name} ${qtyDelta > 0 ? '+' : ''}${qtyDelta}` });
            applied++;
        } else if (qtyDelta > 0) {
            const item = {
                id: uid('item'), name: String(it.name).trim(), qty: qtyDelta, desc: String(it.desc || ''),
                estimatedPrice: Math.max(0, Number(it.estimatedPrice) || 0), customPrice: null, source: 'story',
                acquiredAt: `${st.worldTime?.date || ''} ${st.worldTime?.time || ''}`, status: 'owned',
            };
            if (!Array.isArray(st.backpack)) st.backpack = [];
            st.backpack.unshift(item);
            push({ path: 'backpack', op: 'unshift', id: item.id, before: null, after: deepClone(item), cat: 'backpack', label: `背包新增 ${item.name}` });
            applied++;
        }
    }

    /* ---------- 8) 人物记忆（charUpdates） ---------- */
    const allowPush = s.autoSyncToBubbleSkin !== false;
    for (const u of (Array.isArray(data.charUpdates) ? data.charUpdates : [])) {
        if (!u?.name) continue;
        const norm = normalizeName(u.name);
        const prev = st.memoryBook?.[norm] || null;
        if (prev && snap.memory[norm] && JSON.stringify(prev) !== JSON.stringify(snap.memory[norm])) {
            drafts.push({
                floorKey, idx, type: 'manual-lock', field: `memoryBook.${norm}`,
                current: prev.updatedAt || null, proposed: u.name,
                label: `${u.name} 的人物记忆在扫描期间被手动修改，未覆盖`,
            });
            continue;
        }
        const merged = {
            ...(prev || {}),
            name: u.name,
            identity: u.identity || prev?.identity || '',
            appearance: u.appearance || prev?.appearance || '',
            outfit: u.outfit || prev?.outfit || '',
            personality: u.personality || prev?.personality || '',
            relationship: u.relationship || prev?.relationship || '',
            gender: (u.gender === 'male' || u.gender === 'female') ? u.gender : (prev?.gender || ''),
            updatedAt: Date.now(),
        };
        if (!st.memoryBook || typeof st.memoryBook !== 'object') st.memoryBook = {};
        st.memoryBook[norm] = merged;
        push({
            path: `memoryBook.${encodeURIComponent(norm)}`, op: 'merge', id: norm,
            before: prev ? deepClone(prev) : null, after: deepClone(merged), cat: 'memory',
            label: `人物记忆 ${u.name}`,
        });
        if (allowPush) charPushes.push({ name: u.name, merged });
        applied++;
    }

    /* ---------- 9) 位置（L6 底座兼容，走同一 journal 接口） ---------- */
    const geoPlace = data.geo?.placeId || data.geo?.place || data.location || '';
    if (geoPlace) {
        const placeId = String(geoPlace);
        if (st.geo?.user?.locked && st.geo.user.placeId && st.geo.user.placeId !== placeId) {
            drafts.push({
                floorKey, idx, type: 'location', field: 'geo.user.placeId',
                current: st.geo.user.placeId, proposed: placeId,
                label: `位置冲突：手动定位在 ${st.geo.user.placeId}，正文在 ${placeId}`,
            });
        } else if (st.geo?.user && st.geo.user.placeId !== placeId) {
            const beforePlace = st.geo.user.placeId || '';
            st.geo.user.placeId = placeId;
            st.geo.user.source = 'story';
            push({ path: 'geo.user.placeId', op: 'set', id: '', before: beforePlace, after: placeId, cat: 'geo', label: `位置 ${beforePlace || '未知'}→${placeId}` });
            applied++;
        }
    }

    /* ---------- 10) 正文文本对账（新币种 / 隐藏 App） ---------- */
    drafts.push(...detectTextReconciliation({ st, text, settings: s, floorKey, idx }));

    for (const d of drafts) addAnomaly(st, d);

    /* ---------- 提交：账本 + journal + syncMeta ---------- */
    const summaryLines = summarizeJournalEntries([{ changes }]);
    const entry = registerLedgerEntry(st, turn, { changes: summaryLines, applied });
    entry.hash = turn.textHash;
    if (changes.length > 0) {
        if (!Array.isArray(st.syncJournal)) st.syncJournal = [];
        st.syncJournal.push({
            id: uid('jnl'), floorKey, idx, hash: turn.textHash, worldAt: Date.now(), changes,
        });
    }
    st.syncMeta = {
        ...(st.syncMeta || {}),
        lastSyncedIdx: Math.max(Number(st.syncMeta?.lastSyncedIdx) || -1, idx),
        lastSyncedAt: Date.now(),
        lastError: '',
    };
    pruneStores(st);

    // 扫描 / 动作提交顺序：写 chatState → save → 标记本楼已注入事件 → syncPromptInjectionToST → 局部刷新 → 放行 pendingActions
    saveChatState(chatId);
    markInjectedEventsSynced(chatId);
    syncPromptInjectionToST(chatId);
    if (allowPush) {
        for (const cp of charPushes) {
            try { pushCharacterInfoToBubbleSkin(cp.name, cp.merged); } catch { /* ignore */ }
        }
    }
    emit(chatId);
    try { uiHooks.refresh?.(); } catch { /* ignore */ }
    for (const n of notices) notifyUser(n, chatId);
    return { parsed: true, applied, dropped: false, changes: changes.length, anomalies: drafts.length, floorKey, idx, forced };
}

// 闸门阻塞判断：扫描队列排空且无未确认重 roll 才放行动作
setGateBlocker((chatId) => isQueueBlocked(chatId));
