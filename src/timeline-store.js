/**
 * ST-LifeLink · 时间线层（messageIndex + swipeId 隔离）
 * - committedState 始终指向当前有效时间线（最近一条 assistant 消息的 active swipe）
 * - swipeStates 按 floorIdx:swipeId 存轻量状态指纹与关键派生值，不做整份 chatState 全量拷贝
 * - 切 swipe / 删除 / 分支 / 换会话后按当前有效时间线重建 committedState，供注入层与生态层对账
 */

import { getSTContext } from './utils.js';
import { getSettings } from './settings.js';
import { getChatState, saveChatState } from './storage.js';
import { getSwipeId, getMessageText, hashText } from './scan-ledger.js';

const MAX_SWIPE_STATES = 80;

/** 当前会话最后一条 assistant（非 user / 非 system）楼层与 active swipe */
export function activeAssistantFloor(chatId = '') {
    const ctx = getSTContext();
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    for (let i = chat.length - 1; i >= 0; i--) {
        const m = chat[i];
        if (!m || m.is_system) continue;
        if (m.is_user === true || m.isUser === true || m.role === 'user') continue;
        return {
            idx: i,
            swipeId: getSwipeId(m),
            floorKey: String(i),
            key: `${i}:${getSwipeId(m)}`,
            textHash: hashText(getMessageText(m)),
            msgId: String(m.id ?? m.msgId ?? `idx:${i}`),
        };
    }
    return { idx: -1, swipeId: 0, floorKey: '-1', key: '-1:0', textHash: '', msgId: '' };
}

/** 轻量状态派生值（只取对账必需字段，避免每 swipe 存全量） */
export function deriveStateFingerprint(st) {
    return {
        walletBalance: Number(st?.wallet?.balance) || 0,
        walletCurrency: String(st?.wallet?.currency || ''),
        worldTime: `${st?.worldTime?.date || ''} ${st?.worldTime?.time || ''}`.trim(),
        contacts: (st?.contacts || []).map((c) => ({
            norm: c.norm,
            affection: Number(c.affection ?? 50),
            status: c.status || '',
            wechat: Boolean(c.platforms?.wechat?.mine?.blocked),
            qq: Boolean(c.platforms?.qq?.mine?.blocked),
        })),
        backpackCount: (st?.backpack || []).length,
        questIds: (st?.quests || []).map((q) => q.id),
        calendarIds: (st?.calendar || []).map((e) => e.id),
        rideId: st?.ride?.active?.id || '',
        foodId: st?.food?.active?.id || '',
        shopOrders: (st?.shop?.tbOrders || []).length + (st?.shop?.xyOrders || []).length,
    };
}

export function ensureTimelineShape(st) {
    if (!st) return st;
    if (!st.committedState || typeof st.committedState !== 'object') st.committedState = null;
    if (!st.swipeStates || typeof st.swipeStates !== 'object' || Array.isArray(st.swipeStates)) st.swipeStates = {};
    return st;
}

/** 记录某条 swipe 生效时的派生状态；同 key 幂等覆盖 */
export function recordSwipeState(chatId, floor, { st = null, status = 'committed' } = {}) {
    const state = st || getChatState(chatId);
    ensureTimelineShape(state);
    if (!floor || floor.idx < 0) return null;
    const entry = {
        key: floor.key,
        idx: floor.idx,
        swipeId: floor.swipeId,
        floorKey: floor.floorKey,
        textHash: floor.textHash || '',
        at: Date.now(),
        status,
        derived: deriveStateFingerprint(state),
    };
    state.swipeStates[floor.key] = entry;
    const keys = Object.keys(state.swipeStates);
    if (keys.length > MAX_SWIPE_STATES) {
        keys.sort((a, b) => (Number(state.swipeStates[b]?.idx) || 0) - (Number(state.swipeStates[a]?.idx) || 0));
        for (const k of keys.slice(MAX_SWIPE_STATES)) delete state.swipeStates[k];
    }
    return entry;
}

/**
 * 按当前 active swipe 重建 committedState。
 * 若存在对应 swipe 的增量记录则以它为对账依据，否则用当前 chatState 派生并登记。
 */
export function rebuildCommittedState(chatId = '', { save = true } = {}) {
    const st = getChatState(chatId);
    ensureTimelineShape(st);
    const floor = activeAssistantFloor(chatId);
    const hit = st.swipeStates[floor.key] || null;
    st.committedState = {
        chatId,
        floorKey: floor.floorKey,
        idx: floor.idx,
        swipeId: floor.swipeId,
        key: floor.key,
        textHash: floor.textHash,
        msgId: floor.msgId,
        hasSwipeRecord: Boolean(hit),
        at: Date.now(),
    };
    if (floor.idx >= 0 && !hit) recordSwipeState(chatId, floor, { st, status: 'committed' });
    if (save) saveChatState(chatId);
    return st.committedState;
}

export function getCommittedState(chatId = '') {
    const st = getChatState(chatId);
    ensureTimelineShape(st);
    const cur = st.committedState;
    const floor = activeAssistantFloor(chatId);
    if (!cur || cur.key !== floor.key || cur.textHash !== floor.textHash) return rebuildCommittedState(chatId);
    return cur;
}

/** 清理已删除会话的时间线层数据 */
export function clearTimelineState(chatId) {
    const s = getSettings();
    if (!chatId || !s.chatsByKey?.[chatId]) return false;
    delete s.chatsByKey[chatId];
    saveChatState(chatId);
    return true;
}

/** 监听宿主时间线变化后的统一入口（在事件 settled 后调用） */
export function onTimelineSettled(chatId = '') {
    return rebuildCommittedState(chatId);
}
