/**
 * ST-LifeLink · 全局应用角标中心（按会话隔离 + 看过即消，绝不死缠烂打）
 */

import { getChatState, saveChatState } from './storage.js';

function ensureBadgeState(st) {
    if (!st.appBadges || typeof st.appBadges !== 'object') {
        st.appBadges = { taobao: 0, xianyu: 0, calendarSeenDate: '', contactsSeenCount: 0 };
    }
    return st.appBadges;
}

export function bumpAppBadge(appId, delta = 1, chatId = '') {
    const st = getChatState(chatId);
    const b = ensureBadgeState(st);
    if (appId === 'taobao' || appId === 'xianyu') {
        b[appId] = Math.max(0, (Number(b[appId]) || 0) + delta);
        saveChatState();
    } else if (appId === 'calendar') {
        b.calendarSeenDate = '';
        saveChatState();
    }
}

export function clearAppBadge(appId, chatId = '') {
    const st = getChatState(chatId);
    const b = ensureBadgeState(st);
    let changed = false;
    if (appId === 'taobao' || appId === 'xianyu') {
        if (b[appId]) { b[appId] = 0; changed = true; }
    } else if (appId === 'calendar') {
        const today = String(st.worldTime?.date || '');
        if (today && b.calendarSeenDate !== today) { b.calendarSeenDate = today; changed = true; }
    } else if (appId === 'contacts') {
        const pend = (st.contacts || []).filter((c) => c.status === 'pending').length;
        if (b.contactsSeenCount !== pend) { b.contactsSeenCount = pend; changed = true; }
    }
    if (changed) saveChatState();
    return changed;
}

export function getAppBadgeCount(appId, chatId = '') {
    const st = getChatState(chatId);
    const b = ensureBadgeState(st);
    if (appId === 'wechat') {
        let total = 0;
        for (const msgs of Object.values(st.chats || {})) {
            for (const m of (msgs || [])) if (m.unread) total++;
        }
        return total;
    }
    if (appId === 'contacts') {
        const pend = (st.contacts || []).filter((c) => c.status === 'pending').length;
        return Math.max(0, pend - (Number(b.contactsSeenCount) || 0));
    }
    if (appId === 'taobao') return Number(b.taobao) || 0;
    if (appId === 'xianyu') return Number(b.xianyu) || 0;
    if (appId === 'calendar') {
        const today = String(st.worldTime?.date || '');
        if (!today || b.calendarSeenDate === today) return 0;
        return (st.calendar || []).filter((e) => e.date === today && !e.done).length;
    }
    return 0;
}

export function getTotalBadgeCount(chatId = '') {
    return getAppBadgeCount('wechat', chatId)
        + getAppBadgeCount('contacts', chatId)
        + getAppBadgeCount('taobao', chatId)
        + getAppBadgeCount('xianyu', chatId)
        + getAppBadgeCount('calendar', chatId);
}
