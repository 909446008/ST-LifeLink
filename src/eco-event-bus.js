/**
 * ST-LifeLink · 统一生态事件总线与可回退事件日志
 * - 所有 APP 状态迁移写一条 { id, chatId, floorIdx, app, type, payload, inverse, status, at }
 * - inverse 为可序列化规格，回退时按楼层倒序逆向执行，避免幽灵行程 / 订单 / 扣费 / 卡片
 * - UI 订阅按 rAF 合并刷新，不整页重建
 */

import { uid } from './utils.js';
import { getSettings, saveSettings } from './settings.js';
import { getChatState, saveChatState, adjustWallet } from './storage.js';
import { getCommittedState } from './timeline-store.js';

const MAX_ENTRIES = 300;
const listeners = new Set();
const pending = new Map(); // chatId -> { raf }

export function subscribeEcoEvents(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
}

function flushListeners(chatId, entry) {
    if (typeof window === 'undefined') return;
    try { window.dispatchEvent(new CustomEvent('stll:eco-event', { detail: { chatId, entry } })); } catch { /* ignore */ }
    if (!pending.has(chatId)) {
        pending.set(chatId, {});
        requestAnimationFrame(() => {
            pending.delete(chatId);
            for (const fn of listeners) { try { fn(chatId); } catch { /* ignore */ } }
        });
    }
}

export function recordEcoEvent(chatId, { app = '', type = '', payload = {}, inverse = null, floorIdx = null } = {}) {
    const st = getChatState(chatId);
    const idx = floorIdx === null ? (getCommittedState(chatId).idx ?? -1) : Number(floorIdx);
    const entry = {
        id: uid('eco'), chatId, floorIdx: idx, app: String(app), type: String(type),
        payload, inverse: inverse || null, status: 'active', at: Date.now(),
    };
    if (!Array.isArray(st.ecoTimeline)) st.ecoTimeline = [];
    st.ecoTimeline.push(entry);
    if (st.ecoTimeline.length > MAX_ENTRIES) st.ecoTimeline.splice(0, st.ecoTimeline.length - MAX_ENTRIES);
    saveChatState(chatId);
    flushListeners(chatId, entry);
    return entry;
}

export function getEcoTimeline(chatId = '', { activeOnly = false } = {}) {
    const st = getChatState(chatId);
    const list = Array.isArray(st.ecoTimeline) ? st.ecoTimeline : [];
    return activeOnly ? list.filter((e) => e.status === 'active') : list;
}

/** 单条逆向规格执行；返回是否成功 */
export function applyEcoInverse(st, inverse) {
    if (!st || !inverse || typeof inverse !== 'object') return false;
    switch (inverse.kind) {
        case 'wallet_delta': {
            adjustWallet(-Number(inverse.delta || 0), String(inverse.reason || '回退撤销'), { source: inverse.source || 'eco_rollback', chatId: inverse.chatId || '' });
            return true;
        }
        case 'calendar_remove': {
            const before = (st.calendar || []).length;
            st.calendar = (st.calendar || []).filter((e) => e && e.id !== inverse.id);
            return st.calendar.length !== before;
        }
        case 'chats_message_remove': {
            const list = st.chats?.[inverse.norm];
            if (!Array.isArray(list)) return false;
            const before = list.length;
            st.chats[inverse.norm] = list.filter((m) => m && m.id !== inverse.id);
            return st.chats[inverse.norm].length !== before;
        }
        case 'qqgroup_message_remove': {
            const grp = (st.qqGroups || []).find((g) => g && g.id === inverse.groupId) || st.qqGroups?.[0];
            if (!grp || !Array.isArray(grp.messages)) return false;
            const before = grp.messages.length;
            grp.messages = grp.messages.filter((m) => m && m.id !== inverse.id);
            return grp.messages.length !== before;
        }
        case 'geo_timeline_remove': {
            if (!st.geo?.timelines) return false;
            const existed = Boolean(st.geo.timelines[inverse.key]);
            delete st.geo.timelines[inverse.key];
            return existed;
        }
        case 'geo_current_restore': {
            if (!st.geo) return false;
            st.geo.current = inverse.before || null;
            return true;
        }
        case 'shop_order_remove': {
            const bagKey = inverse.bag || 'tbOrders';
            if (!st.shop?.[bagKey]) return false;
            const before = st.shop[bagKey].length;
            st.shop[bagKey] = st.shop[bagKey].filter((o) => o && o.id !== inverse.id);
            return st.shop[bagKey].length !== before;
        }
        case 'backpack_remove': {
            const before = (st.backpack || []).length;
            st.backpack = (st.backpack || []).filter((x) => x && x.id !== inverse.id);
            return st.backpack.length !== before;
        }
        default: return false;
    }
}

/** 按楼层倒序回滚生态副作用，供 sync-queue.resolveFloorChange('revert') 调用 */
export function rollbackEcoFrom(chatId, fromIdx) {
    const st = getChatState(chatId);
    const threshold = Number(fromIdx) || 0;
    const affected = (st.ecoTimeline || []).filter((e) => e && e.status === 'active' && Number(e.floorIdx) >= threshold);
    let reverted = 0;
    for (let i = affected.length - 1; i >= 0; i--) {
        const e = affected[i];
        let ok = true;
        if (Array.isArray(e.inverse)) {
            for (const inv of [...e.inverse].reverse()) {
                try { if (!applyEcoInverse(st, inv)) ok = false; } catch { ok = false; }
            }
        } else if (e.inverse) {
            try { ok = applyEcoInverse(st, e.inverse); } catch { ok = false; }
        }
        e.status = ok ? 'reverted' : 'partial';
        e.revertedAt = Date.now();
        reverted++;
    }
    if (reverted > 0) saveChatState(chatId);
    return reverted;
}

export function clearEcoRuntime(chatId = '') {
    if (chatId) pending.delete(chatId);
}
