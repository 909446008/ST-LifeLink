/**
 * ST-LifeLink · QQ 群临时会话 UI 与动作（P5-L12）
 * 与 peerChat（角色私下往来、用户不可见）严格分存储分注入；
 * 输入复用 mountChatComposer，附件全支持不设例外；转账 / 位置卡等非好友不开放。
 */

import { escapeHtml, normalizeName } from './utils.js';
import { getChatState, saveChatState, registerSessionResetHook } from './storage.js';
import { enqueuePendingAction, registerActionHandler, refreshUi } from './sync-gate.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { generateTempChatReply } from './community-engine.js';
import { appendTempMessage, ensureTempChat, getTempChat, isGroupMemberFriend, findGroupMember, findGroup } from './qq-members.js';
import { isContactFrozen, markUserAwareFromSendFailure, sendFriendRequest, getSocialState } from './social-relations.js';
import { mountChatComposer } from './ui-chat-composer.js';
import { attachmentToChatPayload, attachmentSummary } from './attachment-bridge.js';
import { formatFileSize } from './media-attach.js';
import { svgIcon } from './ui-icons.js';
import { pushJournalEntry } from './sync-journal.js';

const pendingTempVision = new Map();
const intentToday = new Map(); // peerNorm -> date，每剧情日每非好友主动私聊 ≤1

registerSessionResetHook(() => { pendingTempVision.clear(); intentToday.clear(); });

function consumeVision(actionId) {
    const v = pendingTempVision.get(actionId) || {};
    pendingTempVision.delete(actionId);
    return v;
}

async function prepareTempChat(action, ctx) {
    const st = getChatState(ctx.chatId);
    const p = action.payload || {};
    if (p.kind === 'intent') {
        const name = String(p.name || '');
        const day = String(st.worldTime?.date || '');
        if (!name || !day || intentToday.get(normalizeName(name)) === day) return { skip: true };
        intentToday.set(normalizeName(name), day);
        return { intent: { name, opening: String(p.opening || '').slice(0, 140) } };
    }
    const chat = getTempChat(st, p.peerNorm);
    if (!chat) return { skip: true };
    const media = consumeVision(action.id);
    const reply = await generateTempChatReply(chat, String(p.text || ''), media);
    return { reply, media };
}

function applyTempChat(action, prepared, ctx) {
    const st = getChatState(ctx.chatId);
    if (prepared?.skip) return {};
    if (prepared?.intent) {
        const item = appendTempMessage(st, prepared.intent.name, {
            sender: 'npc', kind: 'text', text: prepared.intent.opening, unread: true, source: 'qq-temp-intent',
        });
        if (item) {
            pushJournalEntry(st, { path: `qqTempChats.${item ? normalizeName(prepared.intent.name) : ''}`, op: 'push', id: item.id, before: null, after: { text: item.text }, cat: 'qq', label: `群临时会话：${prepared.intent.name}` });
            syncPromptInjectionToST(ctx.chatId);
            refreshUi();
        }
        return { intent: true };
    }
    const chat = getTempChat(st, action.payload?.peerNorm);
    if (!chat || !Array.isArray(prepared?.reply)) return {};
    for (const r of prepared.reply) {
        const item = appendTempMessage(st, chat.peerNorm, {
            sender: 'npc', kind: r.kind === 'location' ? 'location' : 'text',
            text: r.text || '', loc: r.loc || null, unread: !isTempActive(chat.peerNorm), source: 'qq-temp-ai',
        });
        if (item) pushJournalEntry(st, { path: `qqTempChats.${chat.peerNorm}`, op: 'push', id: item.id, before: null, after: { text: item.text }, cat: 'qq', label: `群临时会话回复：${chat.name}` });
    }
    syncPromptInjectionToST(ctx.chatId);
    refreshUi();
    return { count: prepared.reply.length };
}

registerActionHandler('qqTempChat', { prepare: prepareTempChat, apply: applyTempChat });

export let activeTempNorm = '';
export function isTempActive(norm) {
    return activeTempNorm === normalizeName(norm);
}
export function setActiveTemp(norm) { activeTempNorm = normalizeName(norm) || ''; }

/** 角色主动私聊意向：D37 skip 档，每剧情日每非好友 ≤1 */
export function enqueueTempChatIntent(name, opening, chatId = '') {
    if (!name || !opening) return null;
    const st = getChatState(chatId);
    const day = String(st.worldTime?.date || '');
    const norm = normalizeName(name);
    if (!day || intentToday.get(norm) === day) return null;
    intentToday.set(norm, day);
    return enqueuePendingAction('qqTempChat', { kind: 'intent', name: String(name).slice(0, 24), opening: String(opening).slice(0, 140) }, { chatId, waitGate: 'skip' });
}

/** 用户发送临时会话消息（可见、受限关系但附件不设例外） */
export function sendTempUserMessage(nameOrNorm, payload = {}, chatId = '') {
    const st = getChatState(chatId);
    const norm = normalizeName(nameOrNorm);
    const contact = (st.contacts || []).find((c) => c && (c.norm === norm || normalizeName(c.name) === norm));
    const isFriend = isGroupMemberFriend(st, { peerNorm: norm, name: nameOrNorm });
    const s = contact ? getSocialState(contact.name, chatId, 'qq')?.social : null;
    if (contact && (isContactFrozen(contact, 'qq') || s?.theirs?.blocked) && !isFriend) {
        appendTempMessage(st, norm, { sender: 'system', kind: 'text', text: '消息已发出，但被对方拒收' });
        // userAware 只记「我方察觉对方拉黑/删除」，我方主动拉黑不写
        if (s?.theirs?.blocked || s?.theirs?.deleted) markUserAwareFromSendFailure(contact.name, { reason: 'rejected', chatId, platform: 'qq' });
        return { blocked: true };
    }
    const item = appendTempMessage(st, norm, {
        sender: 'user', kind: payload.kind || 'text', text: payload.text || '',
        imageThumb: payload.imageThumb || '', file: payload.file || null,
        audioId: payload.audioId || '', durationSec: payload.durationSec || 0, sticker: payload.sticker || null,
    });
    if (item) pushJournalEntry(st, { path: `qqTempChats.${norm}`, op: 'push', id: item.id, before: null, after: { text: item.text }, cat: 'qq', label: `群临时会话发送：${nameOrNorm}` });
    const action = enqueuePendingAction('qqTempChat', {
        kind: 'reply', peerNorm: norm,
        text: payload.text || (payload.kind === 'image' ? '发了图片' : ''),
        fileText: payload.file?.readable ? payload.file.textContent : '',
    }, { chatId, waitGate: 'scan' });
    if (action?.id && payload.modelDataUrl) pendingTempVision.set(action.id, { imageDataUrl: payload.modelDataUrl, fileText: payload.file?.readable ? payload.file.textContent : '' });
    return { item, action };
}

/** 临时会话主面板 */
export function renderTempChatPane(hostEl, { nameOrNorm, groupId = '', rerender, notify, onBack = null }) {
    const st = getChatState();
    const norm = normalizeName(nameOrNorm);
    const chat = ensureTempChat(st, norm, groupId);
    if (!chat) return;
    setActiveTemp(norm);
    const friend = isGroupMemberFriend(st, { peerNorm: norm, name: chat.name });
    const userName = String(window.SillyTavern?.getContext?.()?.name1 || '我');
    const grp = findGroup(st);
    const isFriendChat = chat.source === 'friend';
    const banner = isFriendChat
        ? ''
        : (friend
            ? `<div class="ll-qq-temp-banner is-friend">来自「${escapeHtml(grp?.name || 'QQ 群')}」· 已为好友，会话保留</div>`
            : `<div class="ll-qq-temp-banner">来自「${escapeHtml(grp?.name || 'QQ 群')}」· 你们还不是好友<button type="button" class="ll-btn-xs ll-btn-pri" id="ll-temp-add">添加好友</button></div>`);
    hostEl.innerHTML = `<div class="ll-qq-temp-head"><button type="button" class="ll-btn-xs" id="ll-temp-back">‹ ${isFriendChat ? '联系人' : '群成员'}</button><b>${escapeHtml(chat.name)}</b>${friend ? '<span class="ll-chip">好友</span>' : '<span class="ll-chip">非好友</span>'}</div>
        ${banner}
        <div class="ll-chat-feed" id="ll-temp-feed"></div>
        <div id="ll-temp-composer"></div>`;
    hostEl.querySelector('#ll-temp-back').onclick = () => { setActiveTemp(''); if (onBack) onBack(); else rerender(); };
    const addBtn = hostEl.querySelector('#ll-temp-add');
    if (addBtn) addBtn.onclick = async () => {
        const r = sendFriendRequest(chat.name, { note: '', chatId: window.SillyTavern?.getContext?.()?.chatId || '', platform: 'qq' });
        if (r?.ok) {
            const m = await import('./gate-wiring.js');
            await m.enqueueFriendRequestJudge({ nameOrNorm: chat.name, affection: 50 }, '');
            notify?.(`已向 ${chat.name} 发送好友申请`);
        } else notify?.(r?.reason || '发送申请失败', 'error');
    };
    const feed = hostEl.querySelector('#ll-temp-feed');
    chat.messages.forEach((m) => {
        if (m.sender === 'system') { feed.appendChild(Object.assign(document.createElement('div'), { className: 'll-msg-sys', textContent: m.text })); return; }
        const row = document.createElement('div');
        row.className = `ll-msg-row ${m.sender === 'user' ? 'is-me' : 'is-peer'}`;
        row.innerHTML = `<span class="ll-av ll-av-sm"></span><div style="display:flex; flex-direction:column; gap:2px;"><small class="ll-muted" style="${m.sender === 'user' ? 'text-align:right;' : ''}">${escapeHtml(m.sender === 'user' ? userName : chat.name)}</small><div class="ll-msg-box"></div></div>`;
        const box = row.querySelector('.ll-msg-box');
        if (m.imageThumb && m.kind === 'image') {
            box.className = 'll-msg-imgwrap';
            box.innerHTML = `<img class="ll-msg-img" src="${escapeHtml(m.imageThumb)}" alt="" />${m.text ? `<div class="ll-msg-imgcap">${escapeHtml(m.text)}</div>` : ''}`;
        } else if (m.kind === 'file') {
            box.className = 'll-msg-file';
            box.innerHTML = `<div class="ll-file-name">${svgIcon('file', 14)} ${escapeHtml(m.file?.name || '文件')}</div><div class="ll-file-meta">${escapeHtml(formatFileSize(m.file?.size || 0))}${m.file?.readable ? ' · 已直读内容' : ''}</div>`;
        } else {
            box.className = 'll-msg-bbl'; box.textContent = m.text;
        }
        feed.appendChild(row);
    });
    feed.scrollTop = feed.scrollHeight;

    if (friend) {
        chat.unread = 0; saveChatState();
    }
    mountChatComposer(hostEl.querySelector('#ll-temp-composer'), {
        placeholder: `给 ${chat.name} 发消息…`, userName, allowTransfer: false, notify,
        onSendText: (txt) => { chat.unread = 0; sendTempUserMessage(norm, { kind: 'text', text: txt }); rerender(); },
        onSendSticker: (stk) => { sendTempUserMessage(norm, { kind: 'sticker', text: `[表情包:${stk.originCharacter}·${stk.caption}]` }); rerender(); },
        onSendVoice: (v) => { sendTempUserMessage(norm, { kind: 'voice', text: v.text, audioId: v.audioId, durationSec: v.durationSec }); rerender(); },
        onSendAttachment: (att, txt) => {
            const payload = attachmentToChatPayload(att, txt);
            if (!payload) return;
            sendTempUserMessage(norm, { ...payload, text: payload.text || attachmentSummary(att) });
            rerender();
        },
    });
}
