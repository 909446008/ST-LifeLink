/**
 * ST-LifeLink · 版本号与派生动作闸门（D37，2027-01-01 修订）
 * - chatState.rev 每次提交递增（storage.saveChatState 统一处理）
 * - AI 产出类动作进 st.pendingActions（持久化、按会话、串行、每次出队重读最新状态与 rev）
 * - 两档等待：
 *   · 回复类（waitGate: 'scan'）：用户在等，必须等本楼扫描完再读状态；超过 REPLY_WAIT_MS 自动放行并记 stale
 *   · 主动类（waitGate: 'skip'）：用户没在等，闸门关着就直接跳过本次，等下一次定时器；绝不无限期挂起
 * - 宿主生成期间一律不出队（避免抢模型）
 * - 生成期间 rev 变化：结果作废并按最新状态重跑最多 1 次，再变进对账清单
 */

import { getSTContext, getActiveChatId, uid, deepClone } from './utils.js';
import { getSettings } from './settings.js';
import { getChatState, saveChatState } from './storage.js';
import { addAnomaly } from './sync-reconcile.js';

export const MAX_ACTIONS = 60;
/** 回复类动作最多等扫描多久；超过后按当前状态回复并记 stale（用户在等，不能一直挂着） */
export const REPLY_WAIT_MS = 60 * 1000;

const handlers = new Map();
const workers = new Map(); // chatId -> { running: boolean }
let hostGenerating = false;
let hostGeneratingTimer = null;
let hostUnloading = false;
let gateBlocker = null;
let gateUiHooks = { refresh: null, notify: null };
let gateStateListener = null;

function resolveChatId(chatId = '') {
    return chatId ? String(chatId) : getActiveChatId();
}

export function setGateBlocker(fn) {
    gateBlocker = typeof fn === 'function' ? fn : null;
}

export function setGateUiHooks(hooks = {}) {
    if (hooks.refresh !== undefined) gateUiHooks.refresh = typeof hooks.refresh === 'function' ? hooks.refresh : null;
    if (hooks.notify !== undefined) gateUiHooks.notify = typeof hooks.notify === 'function' ? hooks.notify : null;
}

export function setGateStateListener(fn) {
    gateStateListener = typeof fn === 'function' ? fn : null;
}

function emitGate(chatId) {
    try { gateStateListener?.(chatId); } catch { /* ignore */ }
}

export function notifyUi(title, body = '', app = '') {
    if (gateUiHooks.notify) {
        try { gateUiHooks.notify(title, body, app); return; } catch { /* ignore */ }
    }
    try { globalThis.toastr?.info?.(body || title, title); } catch { /* ignore */ }
}

export function refreshUi() {
    try { gateUiHooks.refresh?.(); } catch { /* ignore */ }
}

export function setHostGenerating(value) {
    hostGenerating = Boolean(value);
    if (hostGeneratingTimer) { clearTimeout(hostGeneratingTimer); hostGeneratingTimer = null; }
    if (hostGenerating) {
        // 宿主漏发结束事件时的保险丝
        hostGeneratingTimer = setTimeout(() => {
            hostGeneratingTimer = null;
            if (!hostGenerating) return;
            try {
                const ctx = getSTContext();
                const c = ctx?.isGenerating;
                const ctxGen = typeof c === 'function' ? Boolean(c()) : (typeof c === 'boolean' ? c : Boolean(ctx?.generationInProgress));
                if (!ctxGen) hostGenerating = false;
            } catch { /* ignore */ }
        }, 10 * 60 * 1000);
    }
}

export function isHostGenerating() {
    if (hostGenerating) return true;
    try {
        const ctx = getSTContext();
        const c = ctx?.isGenerating;
        if (typeof c === 'function') return Boolean(c());
        if (typeof c === 'boolean') return c;
        if (ctx?.generationInProgress) return true;
        if (ctx?.streaming === true) return true;
    } catch { /* ignore */ }
    return false;
}

export function setHostUnloading(value) {
    hostUnloading = Boolean(value);
}

export function isHostUnloading() {
    return hostUnloading;
}

/** 宿主是否允许出队（不看扫描队列）：卸载中 / 已停用 / 正在生成 都不放行 */
export function isHostReady(chatId = '') {
    if (hostUnloading) return false;
    if (!getSettings().enabled) return false;
    if (isHostGenerating()) return false;
    return true;
}

/** 扫描队列是否还在忙（由 sync-queue 通过 setGateBlocker 注入） */
function isScanBusy(chatId) {
    if (!gateBlocker) return false;
    try { return Boolean(gateBlocker(chatId)); } catch { return false; }
}

export function isGateOpen(chatId = '') {
    const id = resolveChatId(chatId);
    return isHostReady(id) && !isScanBusy(id);
}

export function registerActionHandler(type, handler) {
    if (!type || !handler) return;
    handlers.set(String(type), handler);
}

function clonePayload(payload) {
    try { return JSON.parse(JSON.stringify(payload ?? {})); } catch { return { ...(payload || {}) }; }
}

function trimActions(st) {
    if (!Array.isArray(st.pendingActions)) st.pendingActions = [];
    const list = st.pendingActions;
    if (list.length <= MAX_ACTIONS) return;
    const removable = list.filter((a) => a && (a.status === 'done' || a.status === 'cancelled'));
    while (list.length > MAX_ACTIONS && removable.length > 0) {
        const victim = removable.shift();
        const idx = list.indexOf(victim);
        if (idx >= 0) list.splice(idx, 1);
    }
    while (list.length > MAX_ACTIONS) {
        const idx = list.findIndex((a) => a && a.status !== 'running');
        if (idx < 0) break;
        list.splice(idx, 1);
    }
}

/** 刷新 / 重开后把卡在 running 的动作恢复为 queued（不重复回复：已 done 的不动） */
export function normalizePendingActions(st) {
    if (!st || !Array.isArray(st.pendingActions)) return 0;
    let n = 0;
    for (const a of st.pendingActions) {
        if (!a) continue;
        if (a.status === 'running' || a.status === 'retrying') { a.status = 'queued'; n++; }
    }
    return n;
}

/**
 * @param {string} type
 * @param {object} payload
 * @param {object} [opts]
 * @param {string} [opts.chatId]
 * @param {number} [opts.maxReruns=1]
 * @param {'scan'|'skip'} [opts.waitGate='scan']  scan=等扫描（有上限）；skip=闸门关着就跳过
 */
export function enqueuePendingAction(type, payload, { chatId = '', maxReruns = 1, waitGate = 'scan' } = {}) {
    const id = resolveChatId(chatId);
    const st = getChatState(id);
    if (!Array.isArray(st.pendingActions)) st.pendingActions = [];
    const action = {
        id: uid('act'),
        chatId: id,
        type: String(type),
        payload: clonePayload(payload),
        baseRev: Number(st.rev) || 0,
        createdAt: Date.now(),
        status: 'queued',
        attempts: 0,
        reruns: 0,
        maxReruns,
        waitGate: waitGate === 'skip' ? 'skip' : 'scan',
        error: '',
        staleVersion: null,
        retryable: false,
    };
    st.pendingActions.push(action);
    trimActions(st);
    saveChatState(id);
    emitGate(id);
    scheduleActionWorker(id);
    return action;
}

function getWorker(chatId) {
    let w = workers.get(chatId);
    if (!w) { w = { running: false, dirty: false }; workers.set(chatId, w); }
    return w;
}

export function scheduleActionWorker(chatId = '') {
    const id = resolveChatId(chatId);
    const w = getWorker(id);
    if (w.running) { w.dirty = true; return; }
    w.running = true;
    Promise.resolve()
        .then(() => drainActions(id))
        .catch(() => {})
        .finally(() => {
            w.running = false;
            if (w.dirty) {
                w.dirty = false;
                if (hasQueuedAction(id)) scheduleActionWorker(id);
            }
        });
}

function hasQueuedAction(chatId) {
    const st = getChatState(chatId);
    return (st.pendingActions || []).some((a) => a && a.status === 'queued');
}

/** 回复类动作是否已等太久（按入队时间算，刷新后也成立） */
function isReplyWaitExpired(action) {
    if (action.waitGate !== 'scan') return false;
    return Date.now() - (Number(action.createdAt) || Date.now()) > REPLY_WAIT_MS;
}

async function drainActions(chatId) {
    for (let guard = 0; guard < 100; guard++) {
        if (!isHostReady(chatId)) break;
        const scanBusy = isScanBusy(chatId);
        const st = getChatState(chatId);
        const action = (st.pendingActions || []).find((a) => a && a.status === 'queued');
        if (!action) break;
        const handler = handlers.get(action.type);
        if (!handler || typeof handler.prepare !== 'function') {
            action.status = 'failed';
            action.error = `未注册的动作处理器：${action.type}`;
            saveChatState(chatId);
            emitGate(chatId);
            continue;
        }
        if (scanBusy) {
            if (action.waitGate === 'skip') {
                // 主动类：用户没在等，闸门关着就跳过这一次，等下次定时器；不占队列
                action.status = 'skipped';
                action.error = '扫描进行中，本次跳过';
                saveChatState(chatId);
                emitGate(chatId);
                continue;
            }
            if (!isReplyWaitExpired(action)) break; // 回复类继续等
            // 回复类等太久：按当前状态放行，记 stale 并进对账清单
            action.staleVersion = Number(st.rev) || 0;
            addAnomaly(st, {
                floorKey: '', idx: null, type: 'stale-version', field: `action:${action.type}`,
                current: Number(st.rev) || 0, proposed: 0,
                label: '剧情同步超时，这条回复基于同步前的状态生成',
            });
            saveChatState(chatId);
        }
        const isInline = handler.mode === 'inline';
        const baseRev = Number(st.rev) || 0;
        action.baseRev = baseRev;
        action.status = 'running';
        action.attempts = (Number(action.attempts) || 0) + 1;
        action.error = '';
        emitGate(chatId);
        try {
            const prepared = await handler.prepare(action, { chatId, baseRev, action });
            // 被用户取消
            const cur = (getChatState(chatId).pendingActions || []).find((a) => a.id === action.id);
            if (cur && cur.status === 'cancelled') continue;

            if (!isInline) {
                // 生成期间扫描又开始了 / 又有待确认重 roll：主动类跳过；回复类若没超时则继续等
                if (!isGateOpen(chatId)) {
                    if (action.waitGate === 'skip') {
                        action.status = 'skipped';
                        action.error = '生成期间剧情开始同步，本次跳过';
                        saveChatState(chatId);
                        emitGate(chatId);
                        continue;
                    }
                    if (!isReplyWaitExpired(action)) {
                        action.status = 'queued';
                        action.attempts = Math.max(0, (Number(action.attempts) || 1) - 1);
                        emitGate(chatId);
                        break;
                    }
                    action.staleVersion = Number(getChatState(chatId).rev) || 0;
                }
                const stNow = getChatState(chatId);
                if (Number(stNow.rev) !== Number(baseRev)) {
                    action.reruns = (Number(action.reruns) || 0) + 1;
                    if (action.reruns <= Number(action.maxReruns ?? 1)) {
                        action.status = 'queued';
                        emitGate(chatId);
                        continue; // 重新出队，读最新状态
                    }
                    action.status = 'failed';
                    action.error = '状态已变化，结果作废';
                    action.staleVersion = Number(stNow.rev) || 0;
                    addAnomaly(stNow, {
                        floorKey: '', idx: null, type: 'version-conflict',
                        field: `action:${action.type}`, current: Number(stNow.rev) || 0, proposed: baseRev,
                        label: '动作生成期间状态变化，重跑后仍被修改，结果已作废',
                    });
                    saveChatState(chatId);
                    emitGate(chatId);
                    continue;
                }
            } else if (!isGateOpen(chatId) && handler.waitWhenGateClosed) {
                // inline 且动作尚未真正执行（极少见）：保持排队
                action.status = 'queued';
                break;
            }

            const applied = handler.apply ? await handler.apply(action, prepared, { chatId, baseRev, action }) : prepared;
            // apply 内可能写状态；统一收尾标 done
            const stDone = getChatState(chatId);
            const act = (stDone.pendingActions || []).find((a) => a.id === action.id);
            if (act) {
                act.status = 'done';
                act.completedAt = Date.now();
            }
            if (applied && applied.producedMessageIds && Array.isArray(applied.producedMessageIds)) {
                if (act) act.producedMessageIds = applied.producedMessageIds;
            }
            saveChatState(chatId);
            emitGate(chatId);
            refreshUi();
        } catch (err) {
            const stErr = getChatState(chatId);
            const act = (stErr.pendingActions || []).find((a) => a.id === action.id);
            if (act) {
                act.status = 'failed';
                act.error = String(err?.message || err || '未知错误').slice(0, 200);
                act.retryable = true;
                act.failedAt = Date.now();
            }
            saveChatState(chatId);
            emitGate(chatId);
            refreshUi();
        }
    }
}

export function retryAction(actionId, chatId = '') {
    const st = getChatState(chatId);
    const act = (st.pendingActions || []).find((a) => a && a.id === actionId);
    if (!act) return false;
    if (act.status !== 'failed' && act.status !== 'cancelled') return false;
    act.status = 'queued';
    act.error = '';
    act.reruns = 0;
    act.retryable = false;
    act.createdAt = Date.now();
    saveChatState(chatId);
    emitGate(chatId);
    scheduleActionWorker(chatId);
    return true;
}

export function cancelAction(actionId, chatId = '') {
    const st = getChatState(chatId);
    const act = (st.pendingActions || []).find((a) => a && a.id === actionId);
    if (!act) return false;
    if (act.status === 'done' || act.status === 'cancelled') return false;
    act.status = 'cancelled';
    saveChatState(chatId);
    emitGate(chatId);
    return true;
}

/** 扫描超时 / 失败自动降级：挂起的回复类动作记 stale 后按当前状态放行 */
export function markPendingActionsStale(chatId = '', revOverride = null, reason = '剧情同步超时，按当前状态继续') {
    const id = resolveChatId(chatId);
    const st = getChatState(id);
    const rev = revOverride === null || revOverride === undefined ? (Number(st.rev) || 0) : Number(revOverride);
    let count = 0;
    for (const a of (st.pendingActions || [])) {
        if (!a) continue;
        if (a.status === 'queued' || a.status === 'running') {
            a.staleVersion = rev;
            count++;
        }
    }
    if (count > 0) {
        addAnomaly(st, {
            floorKey: '', idx: null, type: 'stale-version', field: 'pendingActions',
            current: rev, proposed: count,
            label: reason,
        });
        saveChatState(id);
    }
    emitGate(id);
    return count;
}

export function getGateState(chatId = '') {
    const id = resolveChatId(chatId);
    const st = getChatState(id);
    const actions = st.pendingActions || [];
    return {
        chatId: id,
        rev: Number(st.rev) || 0,
        open: isGateOpen(id),
        hostGenerating: isHostGenerating(),
        queued: actions.filter((a) => a && a.status === 'queued').length,
        running: actions.filter((a) => a && a.status === 'running').length,
        failed: actions.filter((a) => a && a.status === 'failed').length,
        skipped: actions.filter((a) => a && a.status === 'skipped').length,
        handlers: Array.from(handlers.keys()),
    };
}

export function resetGateRuntime() {
    workers.clear();
    hostGenerating = false;
}

export { deepClone };
export const notifyUser = notifyUi;
