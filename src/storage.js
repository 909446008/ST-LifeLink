/**
 * ST-LifeLink · 会话隔离状态仓（按 chatId 严格隔离，换对话即换一台手机）
 * 涵盖：剧情时钟、多币种钱包流水、背包与估价、通讯录与好友申请、微信聊天与撤回、
 * 朋友圈、日历、备忘录、跨角色来源追踪表情包、自维护人物记忆本、待同步正楼事件队列
 */

import { getActiveChatId, normalizeName, uid, getSTContext } from './utils.js';
import { getSettings, saveSettings } from './settings.js';
import { getBridgeCharacters } from './bridge-client.js';
import { resolveInitialWorldTime, ensureWorldTimeSource, refreshLiveWorldTime } from './world-clock.js';

const MAX_CHATS = 50;

export function createEmptyChatState() {
    const s = getSettings();
    const ctx = getSTContext();
    const curChar = String(ctx?.name2 || '').trim();
    const state = {
        updatedAt: Date.now(),
        worldTime: resolveInitialWorldTime(),
        wallet: {
            currency: s.defaultCurrency || '¥',
            balance: 0,
            initialized: false,
            originNote: '',
            ledger: [], // { id, delta, balanceAfter, reason, peer, time, source }
        },
        backpack: [], // { id, name, qty, desc, estimatedPrice, customPrice, source, acquiredAt, status }
        quests: [], // { id, title, desc, targetApp, rewardType, rewardMoney, rewardItem, rewardAffectionPeer, rewardAffectionDelta, status, createdAt }
        contacts: [], // { id, name, norm, alias, gender, relation, affection, status('friend'|'pending'|'blocked'|'discovered'), note, avatarRef, moodAvatars, updatedAt }
        chats: {}, // norm -> [{ id, sender('user'|'npc'|'system'), kind('text'|'sticker'|'transfer'|'recalled'), text, originalText, sticker, amount, transferStatus, time, unread }]
        moments: [], // { id, author, norm, text, mood, time, likes:[], comments:[{ author, text }] }
        qqGroups: [{ id: 'grp_main', name: '深夜摸鱼群', members: [], messages: [] }],
        qqPresence: { user: { mode: 'online', customText: '', source: 'manual', updatedWorldAt: '' } },
        qqTempChats: {}, // P5-L12：群临时会话，与 chats / peerChats 分存储
        qzone: [], // { id, author, norm, text, mood, time, likes:[], comments:[] }
        tieba: { bars: ['都市吃瓜吧', '日常树洞吧'], activeBar: '都市吃瓜吧', posts: [] },
        douyin: { videos: [], activeIdx: 0, liveRoom: { host: '', title: '深夜连麦直播间', danmaku: [], viewers: 128 } },
        calendar: [], // { id, date, time, title, note, relatedName, done, source('user'|'story'|'ai'), planId }
        dayMeta: {}, // date -> { tagline, mood, plannedAt }
        shop: null, // 淘宝 / 闲鱼状态，由 commerce-store.js 懒初始化
        notes: [], // { id, title, content, isTodo, done, updatedAt, source }
        stickers: [], // { id, ref, originCharacter, mood, caption, savedAt }
        memoryBook: {}, // norm -> { name, identity, appearance, outfit, personality, relationship, extra, updatedAt }
        pendingEvents: [], // { id, type, summary, mvuHint, createdAt, synced, floorKey?, idx?, suspect?, tombstone?, voidReason? }
        lastScannedFloor: -1,
        // D34 / D36 / D37：正文同步账本、差异日志、状态、派生动作闸门与对账清单
        rev: 0,
        scanLedger: {}, // floorKey -> { idx, msgId, swipeId, textHash, userHash?, changes?, updatedAt }
        syncJournal: [], // { id, floorKey, idx, hash, worldAt, changes: [{ path, op, id, before, after, cat?, label? }] }
        syncMeta: { lastSyncedIdx: -1, lastSyncedAt: 0, lastError: '' },
        pendingActions: [], // { id, type, payload, baseRev, createdAt, status, attempts, reruns, error, staleVersion, chatId }
        syncAnomalies: [], // { id, floorKey, type, field, current, proposed, status, createdAt }
        syncTombstones: [], // { id, floorKey, idx, kind, refId, reason, createdAt }
        // L10 世界观画像（D35）：画像本体与缓存键元信息；默认 null（未识别）
        worldProfile: null, // 规范化后的 worldProfile 对象；总开关关时保留不删
        worldProfileMeta: null, // { cacheKey, openingId, extractedAt, source('ai'|'manual'|'preset'), stale }
        // 时间线层（messageIndex + swipeId）：committedState 指向当前 active swipe；swipeStates 存轻量派生
        committedState: null, // { chatId, idx, swipeId, key, floorKey, textHash, msgId, hasSwipeRecord, at }
        swipeStates: {}, // 'idx:swipeId' -> { derived, textHash, status, at }
        // 统一生态事件日志（回退按 floorIdx + inverse 回滚）
        ecoTimeline: [], // { id, floorIdx, app, type, payload, inverse, status, at }
        // 分期自动记忆摘要（基于 committedState 有效时间线）
        memoryDigests: [], // { id, fromIdx, toIdx, swipeKey, text, at, source }
    };
    if (curChar) {
        state.contacts.push({
            id: uid('ct'),
            name: curChar,
            norm: normalizeName(curChar),
            alias: '',
            gender: 'unknown',
            relation: '当前对话角色',
            affection: 50,
            status: 'discovered',
            note: '',
            avatarRef: '',
            moodAvatars: {},
            updatedAt: Date.now(),
        });
    }
    return state;
}

function pruneOldChats(map) {
    const keys = Object.keys(map || {});
    if (keys.length <= MAX_CHATS) return;
    keys.sort((a, b) => (Number(map[a]?.updatedAt) || 0) - (Number(map[b]?.updatedAt) || 0));
    for (let i = 0; i < keys.length - MAX_CHATS; i++) delete map[keys[i]];
}

export function getChatState(chatId = '') {
    const id = chatId || getActiveChatId();
    const s = getSettings();
    if (!s.chatsByKey[id]) {
        s.chatsByKey[id] = createEmptyChatState();
        pruneOldChats(s.chatsByKey);
    }
    const st = s.chatsByKey[id];
    if (!st.wallet || typeof st.wallet !== 'object') st.wallet = { currency: s.defaultCurrency || '¥', balance: 0, initialized: false, originNote: '', ledger: [] };
    if (st.wallet.initialized === undefined) st.wallet.initialized = (Number(st.wallet.balance) > 0 || (st.wallet.ledger || []).length > 0);
    if (!Array.isArray(st.quests)) st.quests = [];
    if (!Array.isArray(st.qqGroups)) st.qqGroups = [{ id: 'grp_main', name: '深夜摸鱼群', members: [], messages: [] }];
    if (!st.qqPresence || typeof st.qqPresence !== 'object') st.qqPresence = { user: { mode: 'online', customText: '', source: 'manual', updatedWorldAt: '' } };
    if (!st.qqTempChats || typeof st.qqTempChats !== 'object' || Array.isArray(st.qqTempChats)) st.qqTempChats = {};
    if (!Array.isArray(st.qqFriendNotices)) st.qqFriendNotices = [];
    if (!Array.isArray(st.qzone)) st.qzone = [];
    if (!st.tieba || typeof st.tieba !== 'object') st.tieba = { bars: ['都市吃瓜吧', '日常树洞吧'], activeBar: '都市吃瓜吧', posts: [] };
    if (!st.douyin || typeof st.douyin !== 'object') st.douyin = { videos: [], activeIdx: 0, liveRoom: { host: '', title: '深夜连麦直播间', danmaku: [], viewers: 128 } };
    if (!st.dayMeta || typeof st.dayMeta !== 'object') st.dayMeta = {};
    if (!st.scanLedger || typeof st.scanLedger !== 'object' || Array.isArray(st.scanLedger)) st.scanLedger = {};
    if (!Array.isArray(st.syncJournal)) st.syncJournal = [];
    if (!st.syncMeta || typeof st.syncMeta !== 'object') st.syncMeta = { lastSyncedIdx: -1, lastSyncedAt: 0, lastError: '' };
    if (!Array.isArray(st.pendingActions)) st.pendingActions = [];
    if (!Array.isArray(st.syncAnomalies)) st.syncAnomalies = [];
    if (!Array.isArray(st.syncTombstones)) st.syncTombstones = [];
    if (st.worldProfile === undefined) st.worldProfile = null;
    if (st.worldProfileMeta === undefined || (st.worldProfileMeta !== null && typeof st.worldProfileMeta !== 'object')) st.worldProfileMeta = null;
    if (!st.committedState || typeof st.committedState !== 'object') st.committedState = null;
    if (!st.swipeStates || typeof st.swipeStates !== 'object' || Array.isArray(st.swipeStates)) st.swipeStates = {};
    if (!Array.isArray(st.ecoTimeline)) st.ecoTimeline = [];
    if (!Array.isArray(st.memoryDigests)) st.memoryDigests = [];
    st.rev = Number(st.rev) || 0;
    if (st.lastScannedFloor === undefined || st.lastScannedFloor === null) st.lastScannedFloor = -1;
    ensureWorldTimeSource(st);
    refreshLiveWorldTime(st);
    st.updatedAt = Date.now();
    return st;
}

export function saveChatState(chatId = '') {
    const s = getSettings();
    const id = chatId || getActiveChatId();
    const st = s.chatsByKey?.[id];
    if (st) st.rev = (Number(st.rev) || 0) + 1;
    saveSettings();
}

export function upsertContact(partial = {}, chatId = '') {
    const st = getChatState(chatId);
    const name = String(partial.name || '').trim();
    const norm = normalizeName(name);
    if (!norm) return null;
    let c = st.contacts.find((x) => x.norm === norm);
    if (!c) {
        c = {
            id: uid('ct'),
            name,
            norm,
            alias: '',
            gender: 'unknown',
            relation: '',
            affection: 50,
            status: partial.status || 'discovered',
            note: '',
            avatarRef: '',
            moodAvatars: {},
            updatedAt: Date.now(),
        };
        st.contacts.push(c);
    }
    for (const k of ['name', 'alias', 'gender', 'relation', 'note', 'avatarRef', 'status']) {
        if (partial[k] !== undefined && partial[k] !== '') c[k] = partial[k];
    }
    if (Number.isFinite(Number(partial.affection))) {
        c.affection = Math.max(0, Math.min(100, Number(partial.affection)));
        if (partial.manual) markManualField(st, 'contact:' + c.norm + ':affection');
    }
    if (partial.moodAvatars && typeof partial.moodAvatars === 'object') {
        c.moodAvatars = { ...(c.moodAvatars || {}), ...partial.moodAvatars };
    }
    c.updatedAt = Date.now();
    saveChatState(chatId);
    return c;
}

export function syncContactsFromBubbleBridge(chatId = '') {
    const chars = getBridgeCharacters();
    let count = 0;
    for (const ch of chars) {
        if (!ch?.name || !ch.enabled) continue;
        const exist = getChatState(chatId).contacts.find((x) => x.norm === normalizeName(ch.name));
        upsertContact({
            name: ch.name,
            gender: ch.gender || undefined,
            avatarRef: ch.avatarUrl || undefined,
            moodAvatars: ch.moodAvatars || undefined,
            note: exist?.note || ch.manualNote || ch.syncedText || undefined,
            status: exist ? exist.status : 'discovered',
        }, chatId);
        count++;
    }
    return count;
}

export function appendChatMessage(norm, msg, chatId = '') {
    const st = getChatState(chatId);
    const key = normalizeName(norm);
    if (!key) return null;
    if (!Array.isArray(st.chats[key])) st.chats[key] = [];
    const item = {
        id: uid('msg'),
        sender: msg.sender || 'user',
        kind: msg.kind || 'text',
        text: String(msg.text || ''),
        originalText: msg.originalText ? String(msg.originalText) : '',
        sticker: msg.sticker || null,
        imageThumb: msg.imageThumb || '',
        file: msg.file || null,
        audioId: msg.audioId || '',
        durationSec: Number(msg.durationSec) || 0,
        amount: Number(msg.amount) || 0,
        transferStatus: msg.transferStatus || '', // pending | accepted | rejected
        card: msg.card || null, // share_card | pay_request 分享/代付卡片载荷
        loc: msg.loc || null, // location 位置卡载荷：{ placeId, name, note }，不存坐标
        date: msg.date || st.worldTime?.date || '', // 剧情日，供 QQ 火花按连续剧情日派生
        time: msg.time || st.worldTime.time || '12:00',
        unread: Boolean(msg.unread),
        source: msg.source || '',
        floorKey: msg.floorKey || '',
        tombstone: Boolean(msg.tombstone),
        voidReason: msg.voidReason || '',
    };
    st.chats[key].push(item);
    if (st.chats[key].length > 160) st.chats[key] = st.chats[key].slice(-160);
    saveChatState(chatId);
    return item;
}

/**
 * 手动字段保护：用户手动改过的字段在 10 分钟内不被正文扫描 / MVU 覆盖，AI 的建议进对账清单
 * 记录在 chatState.manualLocks = { 'wallet.balance': ts, 'contact:<norm>:affection': ts }
 */
const MANUAL_LOCK_MS = 10 * 60 * 1000;
export function markManualField(st, key) {
    if (!st || !key) return;
    if (!st.manualLocks || typeof st.manualLocks !== 'object') st.manualLocks = {};
    st.manualLocks[key] = Date.now();
}
export function isManualLocked(st, key) {
    const ts = Number(st?.manualLocks?.[key] || 0);
    if (!ts) return false;
    if (Date.now() - ts > MANUAL_LOCK_MS) {
        try { delete st.manualLocks[key]; } catch { /* ignore */ }
        return false;
    }
    return true;
}
export function adjustWallet(delta, reason, { peer = '', source = 'wechat', chatId = '' } = {}) {
    const st = getChatState(chatId);
    const d = Number(delta) || 0;
    const next = Math.round((Number(st.wallet.balance || 0) + d) * 100) / 100;
    if (d < 0 && next < 0) return { ok: false, error: '零钱余额不足' };
    st.wallet.balance = next;
    st.wallet.initialized = true;
    if (source === 'manual') markManualField(st, 'wallet.balance');
    st.wallet.ledger.unshift({
        id: uid('tx'),
        delta: d,
        balanceAfter: next,
        reason: String(reason || (d >= 0 ? '收入' : '支出')),
        peer,
        time: `${st.worldTime.date} ${st.worldTime.time}`,
        source,
    });
    if (st.wallet.ledger.length > 120) st.wallet.ledger = st.wallet.ledger.slice(0, 120);
    saveChatState(chatId);
    return { ok: true, balance: next };
}

export function upsertBackpackItem(item = {}, chatId = '') {
    const st = getChatState(chatId);
    const name = String(item.name || '').trim();
    if (!name) return null;
    const norm = normalizeName(name);
    let found = st.backpack.find((x) => normalizeName(x.name) === norm && x.status !== 'sold');
    const qtyDelta = Number(item.qtyDelta ?? item.qty ?? 1) || 1;
    if (found) {
        found.qty = Math.max(0, (Number(found.qty) || 1) + qtyDelta);
        if (item.desc) found.desc = item.desc;
        if (Number.isFinite(Number(item.estimatedPrice)) && Number(item.estimatedPrice) > 0) {
            found.estimatedPrice = Number(item.estimatedPrice);
        }
        if (found.qty === 0) found.status = 'used';
    } else if (qtyDelta > 0) {
        found = {
            id: uid('item'),
            name,
            qty: qtyDelta,
            desc: String(item.desc || ''),
            estimatedPrice: Math.max(0, Number(item.estimatedPrice) || 0),
            customPrice: null,
            source: item.source || 'story',
            acquiredAt: `${st.worldTime.date} ${st.worldTime.time}`,
            status: 'owned',
        };
        st.backpack.unshift(found);
    }
    saveChatState(chatId);
    return found;
}

export function saveStickerToCollection(sticker = {}, chatId = '') {
    const st = getChatState(chatId);
    if (!sticker.ref && !sticker.caption) return null;
    const exist = st.stickers.find((x) =>
        x.ref === (sticker.ref || '') &&
        normalizeName(x.originCharacter) === normalizeName(sticker.originCharacter) &&
        x.mood === (sticker.mood || ''),
    );
    if (exist) return exist;
    const entry = {
        id: uid('stk'),
        ref: String(sticker.ref || ''),
        originCharacter: String(sticker.originCharacter || '未知'),
        mood: String(sticker.mood || ''),
        caption: String(sticker.caption || sticker.mood || '表情'),
        savedAt: Date.now(),
    };
    st.stickers.unshift(entry);
    if (st.stickers.length > 80) st.stickers = st.stickers.slice(0, 80);
    saveChatState(chatId);
    return entry;
}

export function recordPendingStoryEvent(summary, { type = 'general', tier = 'core', mvuHint = '', chatId = '', floorKey = '', idx = null } = {}) {
    const st = getChatState(chatId);
    const clean = String(summary || '').trim();
    if (!clean) return null;
    const ev = {
        id: uid('ev'),
        type,
        tier: tier === 'ambient' ? 'ambient' : 'core',
        summary: clean,
        mvuHint: String(mvuHint || '').trim(),
        createdAt: Date.now(),
        synced: false,
        floorKey: floorKey ? String(floorKey) : '',
        idx: Number.isFinite(Number(idx)) && idx !== null ? Number(idx) : null,
        suspect: false,
        tombstone: false,
        voidReason: '',
    };
    if (!Array.isArray(st.pendingEvents)) st.pendingEvents = [];
    st.pendingEvents.push(ev);
    if (st.pendingEvents.length > 60) st.pendingEvents = st.pendingEvents.slice(-60);
    saveChatState(chatId);
    return ev;
}

const sessionResetHooks = new Set();
export function registerSessionResetHook(fn) {
    if (typeof fn === 'function') sessionResetHooks.add(fn);
}
export function triggerSessionResetHooks() {
    sessionResetHooks.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
}
