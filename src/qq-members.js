/**
 * ST-LifeLink · QQ 群成员池与群临时会话（P5-L12）
 * 群成员身份与好友关系解耦：独立 grp.members，不给联系人加 stranger 状态；
 * 临时会话独立 qqTempChats，与 st.chats（好友微信）/ st.peerChats（角色私下往来）分存储分注入。
 */

import { normalizeName, uid } from './utils.js';
import { getChatState, saveChatState, registerSessionResetHook } from './storage.js';

let activeGroupId = '';
registerSessionResetHook(() => { activeGroupId = ''; });

export function setActiveGroupId(id) {
    activeGroupId = String(id || '');
}

export function getActiveGroupId() {
    return activeGroupId;
}

/** 保证群数组存在且每个群具备完整字段；兼容旧存档只有 1 个群 */
export function ensureQqGroups(st) {
    if (!st) return [];
    if (!Array.isArray(st.qqGroups) || !st.qqGroups.length) {
        st.qqGroups = [{ id: 'grp_main', name: '深夜摸鱼群', members: [], messages: [] }];
    }
    for (const g of st.qqGroups) {
        if (!g || typeof g !== 'object') continue;
        if (!g.id) g.id = uid('grp');
        if (!Array.isArray(g.members)) g.members = [];
        if (!Array.isArray(g.messages)) g.messages = [];
    }
    return st.qqGroups;
}

/** 真实 QQ 多群：显式 id 优先，否则当前激活群，再退回默认群 */
export function findGroup(st, groupId = '') {
    const list = ensureQqGroups(st);
    return (groupId && list.find((g) => g.id === groupId)) || (activeGroupId && list.find((g) => g.id === activeGroupId)) || list[0] || null;
}

/** 从好友建群：真实 QQ「创建群聊 → 从好友中选择」，建群后不自动通知成员 */
export function createQqGroup(st, { name, memberNames = [] } = {}) {
    const clean = String(name || '').trim().slice(0, 30);
    if (!st || !clean) return null;
    const list = ensureQqGroups(st);
    if (list.some((g) => g.name === clean)) return null;
    const members = [];
    for (const raw of (Array.isArray(memberNames) ? memberNames : [])) {
        const cleanName = String(raw || '').trim().slice(0, 24);
        if (!cleanName) continue;
        const norm = normalizeName(cleanName);
        if (members.some((m) => normalizeName(m.name) === norm)) continue;
        const c = (st.contacts || []).find((x) => x && (x.norm === norm || normalizeName(x.name) === norm));
        members.push({ peerNorm: c?.norm || norm, name: c?.name || cleanName, role: 'member', joinedWorld: `${st.worldTime?.date || ''} ${st.worldTime?.time || ''}`.trim(), source: c ? 'friend' : 'user' });
    }
    const grp = { id: uid('grp'), name: clean, members, messages: [], relay: null, createdWorld: `${st.worldTime?.date || ''} ${st.worldTime?.time || ''}`.trim() };
    list.push(grp);
    activeGroupId = grp.id;
    saveChatState();
    return grp;
}

/** 首次从现有好友播种成员池；之后 grp.members 独立演化，删除好友不自动退群 */
export function ensureGroupMembers(st, grp = findGroup(st)) {
    if (!st || !grp) return [];
    if (!Array.isArray(grp.members)) grp.members = [];
    if (!grp.members.length) {
        const friends = (st.contacts || []).filter((c) => c && c.status === 'friend' && !c.social?.mine?.blocked && !c.social?.mine?.deleted);
        grp.members = friends.map((c) => ({
            peerNorm: c.norm || normalizeName(c.name),
            name: c.name,
            role: 'member',
            joinedWorld: `${st.worldTime?.date || ''} ${st.worldTime?.time || ''}`.trim(),
            source: 'friend',
        }));
    }
    return grp.members;
}

/** 是否好友：动态按联系人判定，不冗余存状态 */
export function isGroupMemberFriend(st, m) {
    const norm = normalizeName(m?.peerNorm || m?.name || '');
    const c = (st?.contacts || []).find((x) => x && (x.norm === norm || normalizeName(x.name) === norm));
    const s = c?.platforms?.qq || c?.social;
    return Boolean(c && c.status === 'friend' && !s?.mine?.blocked && !s?.mine?.deleted && !s?.theirs?.blocked && !s?.theirs?.deleted);
}

export function findGroupMember(st, nameOrNorm, grp = findGroup(st)) {
    const norm = normalizeName(nameOrNorm);
    const members = ensureGroupMembers(st, grp);
    return members.find((m) => m && (normalizeName(m.peerNorm) === norm || normalizeName(m.name) === norm)) || null;
}

/** 用户手动添加 / 角色邀请 / 正文识别入群（一期只接用户手动添加与好友播种） */
export function addGroupMember(st, { name, role = 'member', source = 'user' } = {}, grp = findGroup(st)) {
    if (!st || !grp || !String(name || '').trim()) return null;
    const clean = String(name).trim().slice(0, 24);
    const norm = normalizeName(clean);
    const members = ensureGroupMembers(st, grp);
    if (members.some((m) => normalizeName(m.peerNorm) === norm || normalizeName(m.name) === norm)) return null;
    const member = {
        peerNorm: norm,
        name: clean,
        role: ['owner', 'admin', 'member'].includes(role) ? role : 'member',
        joinedWorld: `${st.worldTime?.date || ''} ${st.worldTime?.time || ''}`.trim(),
        source: ['friend', 'user', 'story', 'invite'].includes(source) ? source : 'user',
    };
    members.push(member);
    saveChatState();
    return member;
}

export function removeGroupMember(st, nameOrNorm, grp = findGroup(st)) {
    const norm = normalizeName(nameOrNorm);
    const members = ensureGroupMembers(st, grp);
    const i = members.findIndex((m) => normalizeName(m.peerNorm) === norm || normalizeName(m.name) === norm);
    if (i < 0) return false;
    members.splice(i, 1);
    saveChatState();
    return true;
}

/* ---------------- 群临时会话 ---------------- */

export function ensureTempChats(st) {
    if (!st) return {};
    if (!st.qqTempChats || typeof st.qqTempChats !== 'object' || Array.isArray(st.qqTempChats)) st.qqTempChats = {};
    return st.qqTempChats;
}

export function getTempChat(st, nameOrNorm, groupId = '') {
    const norm = normalizeName(nameOrNorm);
    const map = ensureTempChats(st);
    const hit = Object.values(map).find((c) => c && (normalizeName(c.peerNorm) === norm || normalizeName(c.name) === norm));
    return hit || null;
}

export function ensureTempChat(st, nameOrNorm, groupId = '', source = '') {
    const norm = normalizeName(nameOrNorm);
    if (!norm) return null;
    const map = ensureTempChats(st);
    let chat = getTempChat(st, norm);
    if (!chat) {
        const mem = findGroupMember(st, norm, findGroup(st, groupId));
        const c = (st.contacts || []).find((x) => x && (x.norm === norm || normalizeName(x.name) === norm));
        chat = {
            peerNorm: norm,
            name: c?.name || mem?.name || String(nameOrNorm).trim(),
            groupId: groupId || findGroup(st)?.id || 'grp_main',
            source: source || (c ? 'friend' : 'group'),
            messages: [],
            unread: 0,
            lastWorldAt: '',
        };
        map[norm] = chat;
    } else if (source && !chat.source) {
        chat.source = source;
    }
    return chat;
}

export function appendTempMessage(st, nameOrNorm, msg = {}, groupId = '') {
    const chat = ensureTempChat(st, nameOrNorm, groupId);
    if (!chat) return null;
    const item = {
        id: uid('tc'),
        sender: msg.sender || 'user',
        kind: msg.kind || 'text',
        text: String(msg.text || '').slice(0, 4000),
        originalText: msg.originalText ? String(msg.originalText) : '',
        sticker: msg.sticker || null,
        imageThumb: msg.imageThumb || '',
        file: msg.file || null,
        audioId: msg.audioId || '',
        durationSec: Number(msg.durationSec) || 0,
        time: msg.time || st.worldTime?.time || '12:00',
        date: msg.date || st.worldTime?.date || '',
        unread: Boolean(msg.unread),
        source: msg.source || '',
    };
    chat.messages.push(item);
    if (chat.messages.length > 200) chat.messages = chat.messages.slice(-200);
    chat.lastWorldAt = `${item.date} ${item.time}`.trim();
    if (item.unread) chat.unread = (Number(chat.unread) || 0) + 1;
    saveChatState();
    return item;
}

/** 正文注入一行摘要（仅用户可见、其他角色不知情，不进全文） */
export function tempChatPromptSnippet(st) {
    const list = Object.values(ensureTempChats(st)).filter((c) => c && c.messages?.length).slice(-3);
    if (!list.length) return '';
    const lines = list.map((c) => {
        const last = c.messages[c.messages.length - 1];
        const body = last.kind === 'image' ? '[图片]' : (last.kind === 'file' ? `[文件:${last.file?.name || '附件'}]` : String(last.text || '').slice(0, 60));
        return `- 群成员 ${c.name} 通过 QQ 群临时会话发来：${body}（仅用户可见，其他角色不知情）`;
    });
    return `【QQ 群临时会话（仅用户可见，其他角色不知情）】\n${lines.join('\n')}`;
}

/* ---------------- 真实 QQ 好友分组与好友通知 ---------------- */

export function getQqFriendGroup(c) {
    return String(c?.platforms?.qq?.group || '我的好友').trim() || '我的好友';
}

export function setQqFriendGroup(c, name) {
    const clean = String(name || '').trim().slice(0, 16) || '我的好友';
    if (!c || typeof c !== 'object') return clean;
    if (!c.platforms || typeof c.platforms !== 'object') c.platforms = {};
    if (!c.platforms.qq || typeof c.platforms.qq !== 'object') c.platforms.qq = {};
    c.platforms.qq.group = clean;
    saveChatState();
    return clean;
}

export function listQqFriendGroups(st) {
    const set = new Set(['我的好友']);
    for (const c of (st?.contacts || [])) {
        if (c && c.status === 'friend' && !c.social?.mine?.deleted) set.add(getQqFriendGroup(c));
    }
    return [...set];
}

export function ensureQqFriendNotices(st) {
    if (!st) return [];
    if (!Array.isArray(st.qqFriendNotices)) st.qqFriendNotices = [];
    return st.qqFriendNotices;
}

export function pushQqFriendNotice(st, { name, norm = '', dir = 'out', status = 'pending', note = '', atWorld = '' } = {}) {
    if (!st || !String(name || '').trim()) return null;
    const list = ensureQqFriendNotices(st);
    const cleanNorm = normalizeName(norm || name);
    const hit = list.find((x) => x && normalizeName(x.norm || x.name) === cleanNorm && x.dir === dir && x.status === 'pending');
    if (hit) {
        if (note) hit.note = String(note).slice(0, 120);
        return hit;
    }
    const item = {
        id: uid('qn'), name: String(name).trim().slice(0, 24), norm: cleanNorm,
        dir, status, note: String(note || '').slice(0, 120),
        atWorld: atWorld || `${st.worldTime?.date || ''} ${st.worldTime?.time || ''}`.trim(),
        createdAt: Date.now(),
    };
    list.unshift(item);
    if (list.length > 60) list.length = 60;
    return item;
}

export function updateQqFriendNotice(st, nameOrNorm, { status = 'accepted', dir = '' } = {}) {
    const norm = normalizeName(nameOrNorm);
    const list = ensureQqFriendNotices(st);
    const hit = list.find((x) => x && normalizeName(x.norm || x.name) === norm && (!dir || x.dir === dir) && x.status === 'pending');
    if (hit) { hit.status = status; saveChatState(); return hit; }
    return null;
}
