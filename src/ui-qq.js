/**
 * ST-LifeLink · QQ APP v3（Apple HIG 三端原生布局：macOS 三栏 / iPadOS 双栏 / iOS 标签页压栈）
 * 保留群聊、临时会话、联系人、空间、文件、拼团接龙与多模态输入全部业务。
 */

import { escapeHtml, getSTContext, getActiveChatId, uid } from './utils.js';
import { getSettings } from './settings.js';
import { getChatState, saveChatState, recordPendingStoryEvent, registerSessionResetHook } from './storage.js';
import { registerActionHandler, enqueuePendingAction } from './sync-gate.js';
import { getBridgeCharacterAvatars, speakViaTts, enqueueViaTts, hasBubbleBridge } from './bridge-client.js';
import { pickGalleryImage } from './ui-gallery-picker.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { generateQqGroupReplies } from './community-engine.js';
import { generateMomentPost } from './wechat-engine.js';
import { mountAvatarEl, applyBubbleSkinToMessage } from './ui-wechat-parts.js';
import { mountChatComposer } from './ui-chat-composer.js';
import { attachmentToChatPayload, attachmentSummary } from './attachment-bridge.js';
import { formatFileSize } from './media-attach.js';
import { openFormDialog, openImageLightbox } from './ui-dialog.js';
import { svgIcon } from './ui-icons.js';
import { focusGeoPlace } from './ui-geo.js';
import { upsertPlace } from './geo-engine.js';
import { openAppByName } from './app-registry.js';
import { enqueueSceneImage, resolveMediaRef } from './media-store.js';
import { QQ_PRESENCE_MODES, userPresenceOf, setQqUserPresence, visibleCharPresence } from './qq-presence.js';
import { computeQqSpark, QQ_SPARK_LABEL } from './qq-spark.js';
import { setQqCharPresenceFromAi } from './qq-presence.js';
import { enqueuePeerChat } from './peer-chat.js';
import { placeFoodOrder, ensureMerchants } from './food-engine.js';
import { formatWorldMoney } from './world-profile-session.js';
import { ensureGroupMembers, isGroupMemberFriend, addGroupMember, removeGroupMember, getTempChat, ensureTempChat, findGroupMember, ensureQqGroups, findGroup, createQqGroup, setActiveGroupId } from './qq-members.js';
import { renderTempChatPane, setActiveTemp, enqueueTempChatIntent, activeTempNorm } from './ui-qq-temp.js';
import { sendFriendRequest, acceptFriendRequest, dismissFriendRequest } from './social-relations.js';
import { listQqFriendGroups, getQqFriendGroup, ensureQqFriendNotices, updateQqFriendNotice } from './qq-members.js';
import { openQqProfileCard } from './ui-qq-profile.js';
import { isQqFriendHidden } from './ui-qq-social.js';
import {
    installHigStyles, higTier, higIcon, higToolbar, higSearch, higBtn, higRailBtn,
    higSegmented, higNavBar, higEmpty, openHigMenu, attachHigContextMenu,
    attachHigDividers, setHigPhoneTabs,
} from './ui-hig-kit.js';
import { installOsStyles } from './ui-os-kit.js';
import { openOsPanel, closeOsPanel } from './ui-os-session.js';

/** 群附件的视觉数据只走内存态到模型请求，不落 chatState / pendingActions */
const pendingGroupVision = new Map();

async function prepareQqReply(action, ctx) {
    const st = getChatState(ctx.chatId);
    const grp = findGroup(st, action.payload?.groupId) || { id: 'grp_main', name: '深夜摸鱼群', members: [], messages: [] };
    const media = pendingGroupVision.get(action.id) || {};
    pendingGroupVision.delete(action.id);
    const reps = await generateQqGroupReplies(grp, String(action.payload?.summaryText || ''), media);
    return { reps: Array.isArray(reps) ? reps : [] };
}

async function applyQqReply(action, prepared, ctx) {
    const chatId = ctx.chatId;
    const st = getChatState(chatId);
    const grp = findGroup(st, action.payload?.groupId);
    if (!grp) return {};
    const reps = Array.isArray(prepared?.reps) ? prepared.reps : [];
    for (const r of reps) {
        const item = { id: uid('qm'), author: r.author, text: r.text, time: st.worldTime.time, date: st.worldTime?.date || '' };
        if (r.loc && r.loc.name) { item.loc = { placeId: '', name: String(r.loc.name).trim().slice(0, 40), note: String(r.loc.note || '').trim().slice(0, 80) }; item.kind = 'location'; }
        grp.messages.push(item);
        if (r.presence && r.presence.mode) setQqCharPresenceFromAi(st, r.author, r.presence);
        if (r.privateChatIntent?.opening) {
            const mem = findGroupMember(st, r.author, grp);
            if (mem && !isGroupMemberFriend(st, mem)) enqueueTempChatIntent(mem.name, r.privateChatIntent.opening, chatId);
        }
        if (r.relayAction && grp.relay && grp.relay.status !== 'closed') {
            const ra = r.relayAction;
            if (!Array.isArray(grp.relay.entries)) grp.relay.entries = [];
            const name = String(ra.name || r.author || '').slice(0, 20);
            const idx = grp.relay.entries.findIndex((e) => e.name === name);
            if (ra.op === 'join' && name && ra.dish && idx < 0) {
                grp.relay.entries.push({ name, dish: String(ra.dish).slice(0, 20), qty: Math.max(1, Math.min(9, Number(ra.qty) || 1)) });
            } else if (ra.op === 'update' && idx >= 0) {
                if (ra.dish) grp.relay.entries[idx].dish = String(ra.dish).slice(0, 20);
                if (ra.qty) grp.relay.entries[idx].qty = Math.max(1, Math.min(9, Number(ra.qty) || 1));
            } else if (ra.op === 'withdraw' && idx >= 0) {
                grp.relay.entries.splice(idx, 1);
            }
        }
        if (getSettings().chatAutoTts && r.text) {
            enqueueViaTts({ name: r.author, gender: 'unknown', text: r.text }, { maxQueue: 4 });
        }
    }
    if (reps.length > 0) {
        recordPendingStoryEvent(`QQ群(${grp.name})：你「${String(action.payload?.summaryText || '').slice(0, 35)}」，${reps.map((r) => `${r.author}回「${r.text.slice(0, 26)}」`).join('；')}`, { type: 'qq', chatId });
        syncPromptInjectionToST(chatId);
    }
    if (!st.qqPresence || typeof st.qqPresence !== 'object') st.qqPresence = {};
    st.qqPresence.groupRounds = (Number(st.qqPresence.groupRounds) || 0) + 1;
    if (st.qqPresence.groupRounds % 4 === 0) enqueuePeerChat(st, chatId);
    saveChatState(chatId);
    return { count: reps.length };
}

registerActionHandler('qq.reply', { prepare: prepareQqReply, apply: applyQqReply });

function openQqNoticeLayer(st, { rerender, notify }) {
    installOsStyles();
    const list = ensureQqFriendNotices(st);
    const statusLabel = { pending: '等待处理', accepted: '已通过', rejected: '已拒绝', ignored: '已忽略' };
    const card = document.createElement('div');
    card.className = 'll-qn-card ll-os-notice-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', '好友通知');
    card.innerHTML = `<div class="ll-qn-head"><span>好友通知</span><button type="button" class="ll-btn-xs" data-a="close">关闭</button></div>
        <div class="ll-qn-list">${list.length ? list.map((n) => {
            const sub = n.dir === 'in' ? '请求添加你为 QQ 好友' : (n.status === 'pending' ? '你发出的好友申请 · 等待对方处理' : '你发出的好友申请');
            const acts = (n.dir === 'in' && n.status === 'pending')
                ? '<button type="button" class="ll-btn-xs ll-btn-pri" data-act="accept">同意</button><button type="button" class="ll-btn-xs" data-act="ignore">忽略</button>'
                : `<span class="ll-chip">${statusLabel[n.status] || n.status}</span>`;
            return `<div class="ll-qn-row" data-id="${escapeHtml(n.id)}"><div class="ll-qn-main"><b>${escapeHtml(n.name)}</b><div class="ll-muted">${escapeHtml(sub)}${n.note ? ' · ' + escapeHtml(n.note) : ''} · ${escapeHtml(n.atWorld || '')}</div></div>${acts}</div>`;
        }).join('') : '<div class="ll-empty-sm">暂无好友通知</div>'}</div>`;
    const ov = document.getElementById('ll-overlay');
    const mode = ov?.classList.contains('ll-mode-phone') ? 'phone' : ov?.classList.contains('ll-mode-tablet') ? 'tablet' : 'desktop';
    let cleanup;
    if (mode === 'desktop') {
        const id = `qq_notice_${Date.now()}`;
        openOsPanel({
            id, title: '好友通知', html: '', width: 400, height: 420, stageEl: document.getElementById('ll-stage'),
            onMount: (body) => { body.style.padding = '10px'; body.appendChild(card); },
        });
        cleanup = () => closeOsPanel(id);
    } else {
        const host = document.createElement('div');
        host.className = `ll-os-sheet-host is-${mode}`;
        const sheet = document.createElement('div');
        sheet.className = 'll-os-sheet';
        sheet.appendChild(card);
        host.appendChild(sheet);
        (ov || document.body).appendChild(host);
        host.addEventListener('click', (e) => { if (e.target === host) close(); });
        cleanup = () => host.remove();
    }
    const close = () => { document.removeEventListener('keydown', onKey, true); cleanup(); rerender(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    document.addEventListener('keydown', onKey, true);
    card.querySelector('[data-a="close"]').onclick = close;
    card.querySelectorAll('.ll-qn-row').forEach((row) => {
        const n = list.find((x) => x.id === row.dataset.id);
        row.querySelector('[data-act="accept"]')?.addEventListener('click', () => {
            acceptFriendRequest(n.name, getActiveChatId(), 'qq');
            updateQqFriendNotice(st, n.name, { status: 'accepted', dir: 'in' });
            notify?.(`已同意 ${n.name} 的 QQ 好友申请`);
            close();
        });
        row.querySelector('[data-act="ignore"]')?.addEventListener('click', () => {
            dismissFriendRequest(n.name, getActiveChatId(), 'qq');
            updateQqFriendNotice(st, n.name, { status: 'ignored', dir: 'in' });
            notify?.(`已忽略 ${n.name} 的申请`);
            close();
        });
    });
}

// ===== HIG 三端导航状态 =====
let qqTab = 'message';          // message | friends | qzone | files
let qqListScope = 'all';        // all | group | dm
let qqQuery = '';
let qqInspectorOpen = false;
let qqRailCollapsed = false;
let qqMobileTab = 'messages';   // messages | contacts | qzone | me
let qqMobileChatOpen = false;
let qqMobileFriendNorm = '';
let qqActiveKey = '';
const qqPinned = new Set();
const qqMarkedUnread = new Set();
registerSessionResetHook(() => {
    qqTab = 'message'; qqListScope = 'all'; qqQuery = '';
    qqInspectorOpen = false; qqMobileChatOpen = false; qqMobileFriendNorm = '';
});

const QQ_RAIL = [
    ['message', 'bubble', '消息'],
    ['friends', 'person2', '联系人'],
    ['qzone', 'photo', '空间'],
    ['files', 'file', '文件'],
];

function qqPreview(m) {
    if (!m) return '暂无消息';
    if (m.isSys) return m.text || '';
    if (m.kind === 'image') return '[图片]';
    if (m.kind === 'file') return `[文件] ${m.file?.name || ''}`;
    if (m.kind === 'voice') return `[语音] ${m.text || ''}`;
    if (m.kind === 'location') return `[位置] ${m.loc?.name || ''}`;
    return String(m.text || '');
}

function qqSessionsOf(st, groups, userName) {
    const rows = groups.map((g) => {
        const last = g.messages[g.messages.length - 1];
        const key = `g:${g.id}`;
        return {
            key, type: 'group', id: g.id, name: g.name,
            sub: last ? `${last.isSys ? '' : (last.author === userName ? '' : last.author + '：')}${qqPreview(last)}` : '暂无消息',
            time: last?.time || '', unread: (Number(g.unread) || 0) + (qqMarkedUnread.has(key) ? 1 : 0),
            avatarName: g.name, pinned: qqPinned.has(key), count: (g.messages || []).length,
            meta: `${(g.messages || []).length} 条消息`,
        };
    });
    Object.values(st.qqTempChats || {}).filter(Boolean).forEach((c) => {
        if (!c.messages?.length && c.source !== 'friend') return;
        const last = c.messages[c.messages.length - 1];
        const key = `dm:${c.peerNorm}`;
        rows.push({
            key, type: 'dm', id: c.peerNorm, groupId: c.groupId || '', name: c.name,
            sub: `${last?.sender === 'user' ? '' : ''}${qqPreview(last)}`,
            time: last?.time || '', unread: (Number(c.unread) || 0) + (qqMarkedUnread.has(key) ? 1 : 0),
            avatarName: c.name, pinned: qqPinned.has(key),
            meta: c.source === 'friend' ? '好友私聊' : '临时会话',
        });
    });
    return rows.sort((a, b) => Number(b.pinned) - Number(a.pinned));
}

function qqSessionRowEl(row, activeKey, onClick, { onContext = true } = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `ll-hig-row${row.key === activeKey ? ' is-on' : ''}`;
    btn.dataset.key = row.key;
    btn.title = row.name;
    btn.innerHTML = `<span class="ll-hig-row-av"></span>
        <span class="ll-hig-row-main"><span class="ll-hig-row-title">${escapeHtml(row.name)}</span><span class="ll-hig-row-sub">${escapeHtml(row.sub)}</span></span>
        <span class="ll-hig-row-meta">${row.pinned ? higIcon('star', 11) : ''}<span>${escapeHtml(row.time || '')}</span>${row.unread > 0 ? `<i class="ll-hig-badge">${row.unread > 99 ? '99+' : row.unread}</i>` : ''}</span>`;
    mountAvatarEl(btn.querySelector('.ll-hig-row-av'), getBridgeCharacterAvatars(row.avatarName).mainRef, row.avatarName);
    btn.onclick = onClick;
    if (onContext) {
        attachHigContextMenu(btn, [
            { id: 'pin', label: qqPinned.has(row.key) ? '取消置顶' : '置顶会话', icon: 'star' },
            { id: 'unread', label: '标为未读', icon: 'bubble' },
            { id: 'delete', label: '删除会话', icon: 'trash', danger: true },
        ], (id) => {
            if (id === 'pin') { qqPinned.has(row.key) ? qqPinned.delete(row.key) : qqPinned.add(row.key); }
            else if (id === 'unread') { qqMarkedUnread.add(row.key); }
            else if (id === 'delete') {
                if (row.type === 'group') {
                    const st = getChatState(); const g = findGroup(st, row.id);
                    if (g) { g.messages = []; saveChatState(); }
                } else {
                    const st = getChatState(); if (st.qqTempChats?.[row.id]) { delete st.qqTempChats[row.id]; saveChatState(); }
                }
            }
            qqActiveKey = qqActiveKey === row.key ? '' : qqActiveKey;
            onClick?.({ justMenu: true });
        });
    }
    return btn;
}

function renderQqGroupChat(host, {
    grp, st, userName, rerender, notify, openCreateGroup, showRelay = true,
}) {
    const relayElWrap = document.createElement('div');
    relayElWrap.className = 'll-hig-chat-scroll';
    relayElWrap.style.display = 'flex';
    relayElWrap.style.flexDirection = 'column';
    relayElWrap.innerHTML = `<div id="ll-qq-relay"></div><div class="ll-chat-feed" id="ll-qq-feed"></div>`;
    const composerSlot = document.createElement('div');
    composerSlot.id = 'll-qq-composer';
    host.innerHTML = '';
    host.appendChild(relayElWrap);
    host.appendChild(composerSlot);
    const relayEl = host.querySelector('#ll-qq-relay');
    const renderRelayBar = () => {
        const r = grp.relay;
        if (!showRelay || !r || r.status === 'closed') {
            relayEl.innerHTML = `<div style="padding:8px 10px; border-bottom:1px solid var(--ll-border-soft);"><button type="button" class="ll-btn-xs" data-a="start-relay">${higIcon('plusBubble', 12)} 发起拼团</button></div>`;
            relayEl.querySelector('[data-a="start-relay"]')?.addEventListener('click', async () => {
                const res = await openFormDialog({
                    title: '发起拼团接龙',
                    fields: [{ name: 'title', label: '接龙主题', value: '周末聚餐拼单', required: true }, { name: 'deadline', label: '截止剧情时间' }],
                    submitText: '发起',
                });
                if (!res?.title) return;
                grp.relay = { title: String(res.title).slice(0, 40), entries: [], deadlineWorld: res.deadline || '', status: 'open' };
                grp.messages.push({ id: uid('qm'), author: '系统', text: `群接龙「${grp.relay.title}」已发起，报菜名即可接龙`, time: st.worldTime.time, date: st.worldTime?.date || '', isSys: true });
                saveChatState(); syncPromptInjectionToST(); rerender();
                notify?.(`已发起「${grp.relay.title}」`);
            });
            return;
        }
        const entries = (r.entries || []).map((e) => `${escapeHtml(e.name)} ${escapeHtml(e.dish)}×${e.qty || 1}`).join('、') || '暂无人报名';
        relayEl.innerHTML = `<div class="ll-qq-relay"><div class="ll-qq-relay-main"><b>${escapeHtml(r.title || '拼团接龙')}</b><span>${entries}</span></div>
            <div class="ll-qq-relay-acts"><button type="button" class="ll-btn-xs" data-a="join">接龙</button><button type="button" class="ll-btn-xs" data-a="order">成团下单</button><button type="button" class="ll-btn-xs" data-a="close">结束</button></div></div>`;
        relayEl.querySelector('[data-a="join"]').onclick = async () => {
            const res = await openFormDialog({
                title: `接龙 · ${r.title}`,
                fields: [{ name: 'dish', label: '菜品', value: '珍珠奶茶', required: true }, { name: 'qty', label: '份数', type: 'number', value: '1' }],
                submitText: '接龙',
            });
            if (!res?.dish) return;
            if (!Array.isArray(r.entries)) r.entries = [];
            const found = r.entries.find((e) => e.name === userName);
            if (found) { found.dish = String(res.dish).slice(0, 20); found.qty = Math.max(1, Math.min(9, Number(res.qty) || 1)); }
            else r.entries.push({ name: userName, dish: String(res.dish).slice(0, 20), qty: Math.max(1, Math.min(9, Number(res.qty) || 1)) });
            recordPendingStoryEvent(`你在 QQ 群接龙「${r.title}」报了 ${res.dish}`, { type: 'qq', chatId: getActiveChatId() });
            saveChatState(); syncPromptInjectionToST(); rerender();
        };
        relayEl.querySelector('[data-a="order"]').onclick = async () => {
            let mers = st.food?.merchants || [];
            if (!mers.length) mers = (await ensureMerchants(st)).merchants || [];
            if (!mers.length) { notify?.('暂无可用商家', 'error'); return; }
            const names = (r.entries || []).map((e) => String(e.dish || ''));
            const mer = mers.find((m) => (m.dishes || []).some((d) => names.some((n) => n.includes(d.name) || d.name.includes(n)))) || mers[0];
            const fallbackPrice = Number(mer.dishes?.[0]?.price) || 0;
            const items = (r.entries || []).map((e) => {
                const dish = (mer.dishes || []).find((d) => String(e.dish || '').includes(d.name) || d.name.includes(String(e.dish || '')));
                return { dishId: '', name: dish?.name || String(e.dish || '餐品').slice(0, 20), price: dish?.price ?? fallbackPrice, qty: Number(e.qty) || 1 };
            });
            try {
                const order = placeFoodOrder(st, { merchantId: mer.id, items });
                r.status = 'closed';
                grp.messages.push({ id: uid('qm'), author: '系统', text: `拼团已下单：${mer.name}（${items.length} 份）`, time: st.worldTime.time, date: st.worldTime?.date || '', isSys: true });
                saveChatState(); syncPromptInjectionToST(); rerender();
                notify?.(`拼团已下单：${mer.name} · ${formatWorldMoney(order.total, st.wallet?.currency || '¥')}`);
            } catch (err) { notify?.(err.message || '下单失败', 'error'); }
        };
        relayEl.querySelector('[data-a="close"]').onclick = () => { r.status = 'closed'; saveChatState(); rerender(); };
    };
    renderRelayBar();
    const feed = host.querySelector('#ll-qq-feed');
    feed.classList.add('ll-chat-feed');
    feed.style.flex = '1 1 auto';
    if (!grp.messages.length) feed.innerHTML = higEmpty('暂无消息');
    else {
        grp.messages.forEach((m) => {
            if (m.isSys) { feed.appendChild(Object.assign(document.createElement('div'), { className: 'll-msg-sys', textContent: m.text })); return; }
            const isMe = m.author === userName;
            const row = document.createElement('div'); row.className = `ll-msg-row ${isMe ? 'is-me' : 'is-peer'}`;
            row.innerHTML = `<span class="ll-av ll-av-sm"></span><div style="display:flex; flex-direction:column; gap:2px;"><small class="ll-muted" style="${isMe ? 'text-align:right;' : ''}">${escapeHtml(m.author)}</small><div class="ll-msg-box"></div></div>`;
            mountAvatarEl(row.querySelector('.ll-av'), getBridgeCharacterAvatars(m.author, isMe ? 'user' : 'character').mainRef, m.author);
            const box = row.querySelector('.ll-msg-box');
            if (m.imageThumb) {
                box.className = 'll-msg-imgwrap'; box.innerHTML = `<img class="ll-msg-img" src="${escapeHtml(m.imageThumb)}" alt="" />${m.text ? `<div class="ll-msg-imgcap">${escapeHtml(m.text)}</div>` : ''}`;
                box.querySelector('img').onclick = () => openImageLightbox(m.imageThumb, '群聊图片');
            } else if (m.kind === 'file') {
                box.className = 'll-msg-file';
                box.innerHTML = `<div class="ll-file-name">${svgIcon('file', 14)} ${escapeHtml(m.file?.name || '文件')}</div><div class="ll-file-meta">${escapeHtml(formatFileSize(m.file?.size || 0))}${m.file?.readable ? ' · 已直读内容' : ''}${m.text ? ` · ${escapeHtml(m.text)}` : ''}</div>`;
            } else if (m.kind === 'voice') {
                box.innerHTML = `<button type="button" class="ll-msg-voice">${svgIcon('speaker', 14)} ${m.durationSec || 3}" <span>${escapeHtml((m.text || '').slice(0, 14))}</span></button>`;
                box.querySelector('button').onclick = () => speakViaTts({ name: m.author, text: m.text, audioId: m.audioId || '' });
            } else if (m.kind === 'location' && m.loc) {
                box.innerHTML = `<button type="button" class="ll-loc-card"><span class="ll-loc-pin">${svgIcon('pin', 15)}</span><span class="ll-loc-body"><b>${escapeHtml(m.loc.name || '位置')}</b>${m.loc.note ? `<small>${escapeHtml(m.loc.note)}</small>` : ''}</span></button><button type="button" class="ll-link-btn ll-loc-save">存为地点</button>`;
                box.querySelector('.ll-loc-card').onclick = () => {
                    const found = focusGeoPlace(m.loc.placeId || '', m.loc.name || '');
                    notify(found ? `已在地图中定位「${m.loc.name}」` : `「${m.loc.name}」不在地点表中，可点「存为地点」收进地图`, found ? 'map' : 'info');
                    if (found) openAppByName('map');
                };
                const sv = box.querySelector('.ll-loc-save');
                if (sv) sv.onclick = () => {
                    const st2 = getChatState();
                    const p = upsertPlace(st2, { name: m.loc.name || '', kind: 'poi', note: m.loc.note || '' });
                    if (p) { sv.textContent = '已存入'; sv.disabled = true; notify(`已存入地点表：「${p.name}」`); }
                    else notify('存入失败：地点名为空', 'error');
                };
            } else {
                const bbl = document.createElement('div'); bbl.className = 'll-msg-bbl'; bbl.textContent = m.text;
                applyBubbleSkinToMessage(bbl, m.author, isMe); box.appendChild(bbl);
            }
            feed.appendChild(row);
        });
        const lastQ = grp.messages[grp.messages.length - 1];
        if (lastQ && !lastQ.isSys && lastQ.author !== userName) {
            const rr = document.createElement('div');
            rr.className = 'll-reroll-row';
            rr.innerHTML = '<button type="button" class="ll-link-btn" id="ll-qq-reroll">重生成这轮群聊</button>';
            feed.appendChild(rr);
        }
        feed.scrollTop = feed.scrollHeight;
    }
    const runGroupReply = (summaryText, media = null) => {
        const action = enqueuePendingAction('qq.reply', { summaryText: String(summaryText || ''), groupId: grp.id }, { chatId: getActiveChatId() });
        if (action?.id && media && (media.imageDataUrl || media.fileText)) pendingGroupVision.set(action.id, media);
    };
    const qqRr = feed.querySelector('#ll-qq-reroll');
    if (qqRr) qqRr.onclick = () => {
        while (grp.messages.length > 0) {
            const tail = grp.messages[grp.messages.length - 1];
            if (tail.isSys || tail.author === userName) break;
            grp.messages.pop();
        }
        const prevMe = [...grp.messages].reverse().find((x) => !x.isSys && x.author === userName);
        saveChatState(); rerender();
        runGroupReply(prevMe?.text || '继续聊聊');
    };
    const pushAndReply = async (msgObj, summaryText, media = null) => {
        grp.messages.push({ id: uid('qm'), author: userName, time: st.worldTime.time, ...msgObj });
        saveChatState(); rerender();
        await runGroupReply(summaryText, media);
    };
    mountChatComposer(host.querySelector('#ll-qq-composer'), {
        placeholder: '发消息…', userName, allowTransfer: false, notify,
        onSendText: (txt) => pushAndReply({ text: txt }, txt),
        onSendSticker: (stk) => pushAndReply({ text: `[表情包:${stk.originCharacter}·${stk.caption}]` }, `发了${stk.originCharacter}的表情包(${stk.caption})`),
        onSendVoice: (v) => pushAndReply({ kind: 'voice', text: v.text, audioId: v.audioId, durationSec: v.durationSec }, `发了语音：「${v.text}」`),
        onSendAttachment: (att, txt) => {
            const payload = attachmentToChatPayload(att, txt);
            if (!payload) return;
            const media = { imageDataUrl: payload.modelDataUrl || '', fileText: payload.file?.readable ? payload.file.textContent : '' };
            pushAndReply({
                kind: payload.kind, imageThumb: payload.imageThumb || '', file: payload.file || null,
                text: payload.text || (payload.kind === 'image' ? `[图片:${att.name}]` : `[文件:${att.name}]`),
            }, attachmentSummary(att), media);
        },
    });
}

function renderQqMembers(host, { st, grp, rerender, notify }) {
    const members = ensureGroupMembers(st, grp);
    host.innerHTML = `<div class="ll-hig-insp-head">群成员（${members.length}）</div><div id="ll-mm-list" style="padding:0 8px 12px;"></div>`;
    const box = host.querySelector('#ll-mm-list');
    if (!members.length) { box.innerHTML = higEmpty('暂无群成员'); return; }
    members.forEach((m) => {
        const friend = isGroupMemberFriend(st, m);
        const row = document.createElement('div');
        row.className = 'll-hig-row';
        row.innerHTML = `<span class="ll-hig-row-av"></span><span class="ll-hig-row-main"><span class="ll-hig-row-title">${escapeHtml(m.name)}${friend ? '' : ' · 非好友'}</span><span class="ll-hig-row-sub">${m.role === 'owner' ? '群主' : (m.role === 'admin' ? '管理员' : '成员')}</span></span><span class="ll-hig-row-meta">${higIcon('chevRight', 13)}</span>`;
        mountAvatarEl(row.querySelector('.ll-hig-row-av'), getBridgeCharacterAvatars(m.name).mainRef, m.name);
        row.onclick = () => {
            setActiveTemp(m.peerNorm); qqTab = 'message'; qqActiveKey = `dm:${m.peerNorm}`; rerender();
        };
        attachHigContextMenu(row, [
            { id: 'dm', label: '发消息', icon: 'bubble' },
            ...(friend ? [] : [{ id: 'add', label: '加好友', icon: 'person2' }]),
            { id: 'rm', label: '移出群聊', icon: 'trash', danger: true },
        ], async (id) => {
            if (id === 'dm') row.onclick();
            else if (id === 'add') {
                const r = sendFriendRequest(m.name, { note: '', chatId: getActiveChatId(), platform: 'qq' });
                if (r?.ok) {
                    const m2 = await import('./gate-wiring.js');
                    await m2.enqueueFriendRequestJudge({ nameOrNorm: m.name, affection: 50 }, '');
                    notify?.(`已向 ${m.name} 发送好友申请`);
                } else notify?.(r?.reason || '发送申请失败', 'error');
            } else if (id === 'rm') { removeGroupMember(st, m.peerNorm, grp); notify?.(`已移出 ${m.name}`); rerender(); }
        });
        box.appendChild(row);
    });
}

function renderQqQzone(host, { st, friends, userName, rerender, notify, toolbar = false }) {
    const inner = document.createElement('div');
    inner.className = 'll-hig-chat-scroll';
    inner.innerHTML = `<div id="ll-qz-list" style="padding:10px 12px; display:flex; flex-direction:column; gap:10px;"></div>`;
    host.innerHTML = '';
    host.appendChild(inner);
    const box = inner.querySelector('#ll-qz-list');
    if (!st.qzone.length) { box.innerHTML = higEmpty('空间暂无动态'); return; }
    st.qzone.forEach((q) => {
        const c = document.createElement('div'); c.className = 'll-mom-card';
        c.innerHTML = `<div class="ll-mom-top"><b>${escapeHtml(q.author)}</b><span>${escapeHtml(q.time || '')}</span></div><div class="ll-mom-txt" data-dynamic-text>${escapeHtml(q.text)}</div><div data-media></div><div class="ll-mom-acts"><button type="button" class="ll-btn-xs" data-a="lk">${svgIcon('heart', 12)} ${(q.likes || []).length}</button></div>`;
        const med = c.querySelector('[data-media]');
        if (q.imageRef) {
            const show = (u) => { med.innerHTML = `<img class="ll-mom-photo" src="${escapeHtml(u)}" alt="" />`; med.querySelector('img').onclick = () => openImageLightbox(u, `${q.author} 的空间配图`); };
            const imm = resolveMediaRef(q.imageRef, show); if (imm) show(imm);
        } else {
            med.innerHTML = `<div class="ll-img-placeholder"><span>${escapeHtml((q.imagePrompt || '未配图').slice(0, 48))}</span>${q.imagePrompt ? `<button type="button" class="ll-btn-xs ll-btn-pri" data-gen>${svgIcon('sparkle', 12)} 生成配图</button>` : ''}${hasBubbleBridge() ? '<button type="button" class="ll-btn-xs" data-pick>从图库选</button>' : ''}</div>`;
            med.querySelector('[data-gen]')?.addEventListener('click', (e) => {
                const b = e.currentTarget; b.disabled = true; b.textContent = '生成中…';
                enqueueSceneImage({ scene: 'moments', prompt: q.imagePrompt, onDone: (ref) => { q.imageRef = ref; saveChatState(); rerender(); }, onError: (err) => { notify(`生图失败：${err.message}`, 'error'); b.disabled = false; b.textContent = '生成配图'; } });
            });
            med.querySelector('[data-pick]')?.addEventListener('click', async () => {
                const ref = await pickGalleryImage();
                if (ref) { q.imageRef = ref; saveChatState(); rerender(); notify('已选用图库配图'); }
            });
        }
        c.querySelector('[data-a="lk"]').onclick = () => { q.likes = q.likes || []; if (!q.likes.includes(userName)) q.likes.push(userName); saveChatState(); rerender(); };
        box.appendChild(c);
    });
}

function renderQqFiles(host, { st, rerender }) {
    const files = [];
    const pushFrom = (source, list) => (list || []).forEach((m) => { if (m.kind === 'file') files.push({ source, name: m.file?.name || '文件', size: m.file?.size || 0, time: m.time || '', text: m.text || '' }); });
    ensureQqGroups(st).forEach((g) => pushFrom(g.name, g.messages));
    Object.values(st.qqTempChats || {}).filter(Boolean).forEach((c) => pushFrom(c.name, c.messages));
    const box = document.createElement('div');
    box.className = 'll-hig-chat-scroll';
    box.innerHTML = `<div class="ll-hig-group-title">群聊与私聊文件</div><div id="ll-qq-files" style="padding:0 8px 16px;"></div>`;
    host.innerHTML = '';
    host.appendChild(box);
    const list = box.querySelector('#ll-qq-files');
    if (!files.length) { list.innerHTML = higEmpty('暂无文件', '聊天中发送的文件会显示在这里'); return; }
    files.forEach((f) => {
        const row = document.createElement('div');
        row.className = 'll-hig-row';
        row.innerHTML = `<span class="ll-hig-row-av">${higIcon('file', 16)}</span><span class="ll-hig-row-main"><span class="ll-hig-row-title">${escapeHtml(f.name)}</span><span class="ll-hig-row-sub">${escapeHtml(f.source)} · ${escapeHtml(formatFileSize(f.size))}</span></span><span class="ll-hig-row-meta">${escapeHtml(f.time || '')}</span>`;
        list.appendChild(row);
    });
}

export function renderQqApp(root, { rerender, openWeChatWith, notify, openApp, setPhoneTabs = null, wechatInstanceKey = 'phone' }) {
    installHigStyles();
    const st = getChatState();
    const userName = getSTContext()?.name1 || '我';
    const friends = st.contacts.filter((c) => c.status === 'friend' && !isQqFriendHidden(c));
    const blacklist = st.contacts.filter((c) => c.platforms?.qq?.mine?.blocked || (!c.platforms && c.social?.mine?.blocked));
    const groups = ensureQqGroups(st);
    const grp = findGroup(st) || groups[0];
    const sessions = qqSessionsOf(st, groups, userName);
    const tier = higTier(root);
    const inPhoneShell = Boolean(root.closest?.('#ll-overlay')?.classList.contains('ll-mode-phone'));
    if (!qqActiveKey) qqActiveKey = `g:${grp?.id || 'grp_main'}`;
    const active = sessions.find((s) => s.key === qqActiveKey) || sessions[0] || null;
    if (active && active.key !== qqActiveKey) qqActiveKey = active.key;
    const activeGroup = active?.type === 'group' ? findGroup(st, active.id) || grp : grp;
    const notices = ensureQqFriendNotices(st);
    const pendingNotices = notices.filter((n) => n && n.status === 'pending').length;

    const openCreateGroup = async () => {
        const res = await openFormDialog({
            title: '创建群聊',
            fields: [
                { name: 'name', label: '群名称', required: true, placeholder: '如：周末聚餐群' },
                { name: 'members', label: '邀请好友（可选）', type: 'textarea', rows: 2, placeholder: friends.length ? `逗号或换行分隔，可选：${friends.slice(0, 6).map((c) => c.name).join('、')}` : '暂无好友，可建空群后添加成员' },
            ],
            submitText: '创建',
        });
        if (!res?.name) return;
        const names = String(res.members || '').split(/[,，、\s\n]+/).map((s) => s.trim()).filter(Boolean);
        const created = createQqGroup(st, { name: res.name, memberNames: names });
        if (!created) { notify?.('群创建失败：名称为空或已存在同名群', 'error'); return; }
        qqTab = 'message'; qqActiveKey = `g:${created.id}`; qqMobileTab = 'messages';
        notify?.(`已创建群聊「${created.name}」`);
        rerender();
    };
    const openQqFriendChat = (c) => {
        if (!c) return;
        const chat = ensureTempChat(st, c.norm || c.name, '', 'friend');
        if (!chat) return;
        setActiveTemp(chat.peerNorm); qqTab = 'message'; qqActiveKey = `dm:${chat.peerNorm}`;
        qqMobileChatOpen = true; rerender();
    };
    const pokeFriend = (c) => {
        grp.messages.push({ id: uid('qm'), author: '系统', text: `你拍了拍 ${c.name}`, time: st.worldTime.time, isSys: true });
        recordPendingStoryEvent(`你在 QQ 上戳了戳 ${c.name}`, { type: 'qq' });
        saveChatState(); syncPromptInjectionToST(); notify(`已戳一戳 ${c.name}`);
        rerender();
    };

    // ===== iOS：底部 Tab Bar + Navigation Bar 压栈 =====
    if (tier === 'phone') {
        root.innerHTML = `<div class="ll-hig-app ll-qq-hig" data-hig="phone">
            <div class="ll-hig-detail" id="ll-qq-panes"></div>
        </div>`;
        const panes = root.querySelector('#ll-qq-panes');
        const showPane = (name) => {
            panes.querySelectorAll('.ll-hig-pane').forEach((p) => p.classList.toggle('is-current', p.dataset.pane === name));
        };
        const wrap = (name, html) => `<div class="ll-hig-pane" data-pane="${name}">${html}</div>`;

        const chatPane = document.createElement('div');
        chatPane.className = 'll-hig-pane';
        chatPane.dataset.pane = 'chat';
        panes.appendChild(chatPane);

        // 消息列表
        const msgPane = document.createElement('div');
        msgPane.className = 'll-hig-pane';
        msgPane.dataset.pane = 'messages';
        const filtered = sessions.filter((s) => (qqListScope === 'all' || s.type === qqListScope) && (!qqQuery || s.name.includes(qqQuery) || s.sub.includes(qqQuery)));
        msgPane.innerHTML = higNavBar({
            title: '消息', backLabel: '', trailing: higBtn('ll-qq-ph-new', 'plusBubble', '创建群聊'),
        }) + `<div style="padding:6px 10px;">${higSearch('ll-qq-ph-q', '搜索群聊与联系人', qqQuery)}</div>
            <div style="padding:0 10px 6px;">${higSegmented('ll-qq-ph-scope', [{ id: 'all', label: '全部' }, { id: 'group', label: '群聊' }, { id: 'dm', label: '私聊' }], qqListScope)}</div>
            <div class="ll-hig-list-scroll" id="ll-qq-ph-list"></div>`;
        panes.appendChild(msgPane);
        const msgList = msgPane.querySelector('#ll-qq-ph-list');
        if (!filtered.length) msgList.innerHTML = higEmpty('暂无会话', '可点右上角创建群聊');
        filtered.forEach((row) => msgList.appendChild(qqSessionRowEl(row, '', (opts) => {
            if (opts?.justMenu) { qqMobileChatOpen = false; rerender(); return; }
            qqActiveKey = row.key; qqTab = 'message'; qqMobileTab = 'messages'; qqMobileChatOpen = true;
            if (row.type === 'group') setActiveGroupId(row.id); else setActiveTemp(row.id);
            rerender();
        })));
        msgPane.querySelector('#ll-qq-ph-new').onclick = openCreateGroup;
        const qInput = msgPane.querySelector('#ll-qq-ph-q');
        qInput.oninput = () => { qqQuery = qInput.value.trim(); rerender(); };
        msgPane.querySelectorAll('[data-seg]').forEach((b) => { b.onclick = () => { qqListScope = b.dataset.seg; rerender(); }; });

        // 聊天详情
        const chatTitle = active ? active.name : (activeGroup?.name || 'QQ');
        const chatTrailing = active?.type === 'group'
            ? higBtn('ll-qq-ph-members', 'person2', '群成员') + higBtn('ll-qq-ph-more', 'ellipsis', '更多')
            : higBtn('ll-qq-ph-profile', 'infoCircle', '资料');
        chatPane.innerHTML = higNavBar({ title: chatTitle, backLabel: '消息', backId: 'll-qq-ph-back', trailing: chatTrailing });
        const chatBody = document.createElement('div');
        chatBody.style.cssText = 'flex:1 1 auto; min-height:0; display:flex; flex-direction:column; overflow:hidden;';
        chatPane.appendChild(chatBody);
        if (active?.type === 'dm') {
            renderTempChatPane(chatBody, { nameOrNorm: active.id, groupId: active.groupId, rerender, notify, onBack: () => { qqMobileChatOpen = false; rerender(); } });
        } else if (activeGroup) {
            renderQqGroupChat(chatBody, { grp: activeGroup, st, userName, rerender, notify, openCreateGroup });
        } else chatBody.innerHTML = higEmpty('选择会话开始聊天');
        chatPane.querySelector('#ll-qq-ph-back').onclick = () => { qqMobileChatOpen = false; rerender(); };
        chatPane.querySelector('#ll-qq-ph-members')?.addEventListener('click', () => {
            qqInspectorOpen = true; qqTab = 'message'; rerender();
        });
        chatPane.querySelector('#ll-qq-ph-more')?.addEventListener('click', (e) => openHigMenu({
            x: e.clientX, y: e.clientY,
            items: [{ id: 'new', label: '创建群聊', icon: 'plusBubble' }, { id: 'profile', label: '群资料', icon: 'infoCircle' }],
            onPick: (id) => { if (id === 'new') openCreateGroup(); else { qqInspectorOpen = true; rerender(); } },
        }));
        chatPane.querySelector('#ll-qq-ph-profile')?.addEventListener('click', () => {
            const c = friends.find((f) => f.norm === active?.id) || st.contacts.find((f) => f.norm === active?.id);
            if (c) openQqProfileCard(c, { rerender, notify, onChat: openQqFriendChat, onPoke: () => pokeFriend(c) });
        });

        // 联系人
        const contactPane = document.createElement('div');
        contactPane.className = 'll-hig-pane'; contactPane.dataset.pane = 'contacts';
        contactPane.innerHTML = higNavBar({ title: '联系人', trailing: higBtn('ll-qq-ph-notice', 'person2', '好友通知') })
            + `<div class="ll-hig-list-scroll" id="ll-qq-ph-contacts"></div>`;
        panes.appendChild(contactPane);
        const cbox = contactPane.querySelector('#ll-qq-ph-contacts');
        const topFriends = friends.filter((c) => (c.affection ?? 50) >= 70);
        const friendGroups = listQqFriendGroups(st);
        const appendContact = (c, box) => {
            const row = document.createElement('button');
            row.type = 'button'; row.className = 'll-hig-row';
            row.innerHTML = `<span class="ll-hig-row-av"></span><span class="ll-hig-row-main"><span class="ll-hig-row-title">${escapeHtml(c.name)}</span><span class="ll-hig-row-sub">${escapeHtml(visibleCharPresence(c).label)}${c.relation ? ' · ' + escapeHtml(c.relation) : ''}</span></span><span class="ll-hig-row-meta">${higIcon('chevRight', 13)}</span>`;
            mountAvatarEl(row.querySelector('.ll-hig-row-av'), c.avatarRef || getBridgeCharacterAvatars(c.name).mainRef, c.name);
            row.onclick = () => openQqProfileCard(c, { rerender, notify, onChat: openQqFriendChat, onPoke: () => pokeFriend(c) });
            import('./ui-qq-social.js').then((m) => m.attachQqSocialMenu(row, c, { chatId: getActiveChatId(), notify, onRerender: rerender }));
            box.appendChild(row);
        };
        if (topFriends.length) {
            cbox.innerHTML += '<div class="ll-hig-group-title">特别关心</div>';
            const g = document.createElement('div'); cbox.appendChild(g);
            topFriends.forEach((c) => appendContact(c, g));
        }
        friendGroups.forEach((gname) => {
            const list = friends.filter((c) => (c.affection ?? 50) < 70 && getQqFriendGroup(c) === gname);
            if (!list.length) return;
            cbox.innerHTML += `<div class="ll-hig-group-title">${escapeHtml(gname)}</div>`;
            const g = document.createElement('div'); cbox.appendChild(g);
            list.forEach((c) => appendContact(c, g));
        });
        if (blacklist.length) {
            cbox.innerHTML += '<div class="ll-hig-group-title">黑名单</div>';
            const g = document.createElement('div'); cbox.appendChild(g);
            blacklist.forEach((c) => appendContact(c, g));
        }
        contactPane.querySelector('#ll-qq-ph-notice').onclick = () => openQqNoticeLayer(st, { rerender, notify });

        // 空间
        const qzonePane = document.createElement('div');
        qzonePane.className = 'll-hig-pane'; qzonePane.dataset.pane = 'qzone';
        qzonePane.innerHTML = higNavBar({ title: '空间', trailing: higBtn('ll-qq-ph-post', 'squarePencil', '发说说') + higBtn('ll-qq-ph-refresh', 'arrowClockwise', '刷新说说') });
        const qzoneBody = document.createElement('div');
        qzoneBody.style.cssText = 'flex:1 1 auto; min-height:0; display:flex; flex-direction:column; overflow:hidden;';
        qzonePane.appendChild(qzoneBody);
        panes.appendChild(qzonePane);
        renderQqQzone(qzoneBody, { st, friends, userName, rerender, notify });
        qzonePane.querySelector('#ll-qq-ph-post').onclick = async () => {
            const res = await openFormDialog({ title: '发表说说', fields: [{ name: 't', label: '内容', type: 'textarea', rows: 3, required: true }, { name: 'img', label: '配图描述（可选）' }], submitText: '发表' });
            if (!res?.t) return;
            st.qzone.unshift({ id: uid('qz'), author: userName, text: res.t, imagePrompt: res.img || '', imageRef: '', time: st.worldTime.time, likes: [] });
            recordPendingStoryEvent(`你在 QQ 空间发了说说：「${res.t.slice(0, 60)}」`, { type: 'qq' });
            saveChatState(); syncPromptInjectionToST(); rerender();
        };
        qzonePane.querySelector('#ll-qq-ph-refresh').onclick = async (e) => {
            if (!friends.length) { notify('请先添加好友'); return; }
            const b = e.currentTarget; b.disabled = true;
            try {
                const pick = friends[Math.floor(Math.random() * friends.length)];
                const post = await generateMomentPost(pick, 'qzone');
                const item = { id: uid('qz'), author: pick.name, text: post.text, imagePrompt: post.imagePrompt || '', imageRef: '', time: st.worldTime.time, likes: [] };
                st.qzone.unshift(item); saveChatState(); rerender();
                if (item.imagePrompt && Number(getSettings().autoGenImageLimit ?? 1) > 0) {
                    enqueueSceneImage({ scene: 'moments', prompt: item.imagePrompt, onDone: (ref) => { item.imageRef = ref; saveChatState(); rerender(); } });
                }
            } catch (err) { notify(`刷新失败：${err.message}`, 'error'); }
            finally { b.disabled = false; }
        };

        // 我
        const mePane = document.createElement('div');
        mePane.className = 'll-hig-pane'; mePane.dataset.pane = 'me';
        const myPresence = userPresenceOf(st);
        mePane.innerHTML = higNavBar({ title: '我', trailing: higBtn('ll-qq-ph-settings', 'gear', '设置') })
            + `<div class="ll-me-pane" style="flex:1 1 auto;">
                <div class="ll-me-card"><span class="ll-av" id="ll-qq-me-av"></span><b>${escapeHtml(userName)}</b><small>在线</small></div>
                <div class="ll-hig-insp-block"><h4>我的状态</h4>
                    <select class="ll-select" id="ll-qq-mode" style="width:100%;">${Object.entries(QQ_PRESENCE_MODES).map(([k, v]) => `<option value="${k}"${myPresence.mode === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
                    <input class="ll-input" id="ll-qq-custom" placeholder="自定义状态" value="${escapeHtml(myPresence.customText)}" maxlength="40" style="margin-top:8px;width:100%;" />
                    <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-qq-save" style="margin-top:8px;">更新状态</button>
                </div>
                <button type="button" class="ll-me-row" id="ll-qq-notices"><span>好友通知</span><b>${pendingNotices ? `${pendingNotices} 条待处理` : '无'}</b></button>
                <button type="button" class="ll-me-row" id="ll-qq-me-files"><span>文件</span><b>${higIcon('chevRight', 14)}</b></button>
            </div>`;
        panes.appendChild(mePane);
        mountAvatarEl(mePane.querySelector('#ll-qq-me-av'), getBridgeCharacterAvatars(userName, 'user').mainRef, userName);
        mePane.querySelector('#ll-qq-save').onclick = () => {
            const mode = mePane.querySelector('#ll-qq-mode').value;
            const customText = mePane.querySelector('#ll-qq-custom').value.trim();
            setQqUserPresence(st, { mode, customText });
            saveChatState(); syncPromptInjectionToST(); rerender();
            notify?.(`状态已更新：${QQ_PRESENCE_MODES[mode]}`);
        };
        mePane.querySelector('#ll-qq-notices').onclick = () => openQqNoticeLayer(st, { rerender, notify });
        mePane.querySelector('#ll-qq-ph-settings').onclick = () => openApp?.('settings');
        mePane.querySelector('#ll-qq-me-files').onclick = () => { qqTab = 'files'; qqMobileTab = 'messages'; qqMobileChatOpen = false; rerender(); };

        showPane(qqMobileChatOpen && active ? 'chat' : qqMobileTab);
        if (qqTab === 'files') {
            const filesPane = document.createElement('div');
            filesPane.className = 'll-hig-pane is-current'; filesPane.dataset.pane = 'files';
            filesPane.innerHTML = higNavBar({ title: '文件', backLabel: '消息', backId: 'll-qq-files-back' });
            const fbody = document.createElement('div'); fbody.style.cssText = 'flex:1 1 auto; min-height:0; display:flex; flex-direction:column;';
            filesPane.appendChild(fbody); renderQqFiles(fbody, { st, rerender });
            panes.querySelectorAll('.ll-hig-pane').forEach((p) => p.classList.remove('is-current'));
            panes.appendChild(filesPane);
            filesPane.querySelector('#ll-qq-files-back').onclick = () => { qqTab = 'message'; showPane('messages'); };
        }
        if (inPhoneShell) {
            setHigPhoneTabs(setPhoneTabs, {
                visible: !qqMobileChatOpen && qqTab !== 'files',
                tabs: [
                    { id: 'messages', label: '消息', icon: 'bubbleFill', badge: sessions.reduce((n, s) => n + (s.unread || 0), 0) },
                    { id: 'contacts', label: '联系人', icon: 'person2' },
                    { id: 'qzone', label: '空间', icon: 'photoFill' },
                    { id: 'me', label: '我', icon: 'personCropCircle' },
                ],
                active: qqMobileTab,
                onSelect: (id) => { qqMobileTab = id; qqMobileChatOpen = false; qqTab = id === 'contacts' ? 'friends' : id === 'qzone' ? 'qzone' : 'message'; rerender(); },
            });
        }
        return;
    }

    // ===== macOS 三栏 NSSplitView / iPadOS NavigationSplitView 双栏 =====
    const desktop = tier === 'desktop';
    const showInspector = desktop && qqInspectorOpen;
    root.innerHTML = `<div class="ll-hig-app ll-qq-hig${qqListHidden ? ' is-list-hidden' : ''}" data-hig="${tier}">
        <aside class="ll-hig-rail${qqRailCollapsed ? ' is-collapsed' : ''}" id="ll-qq-rail">
            <div class="ll-hig-rail-avatar" id="ll-qq-avatar"><span class="ll-av"></span></div>
            ${QQ_RAIL.map(([id, icon, label]) => higRailBtn(`ll-qq-nav-${id}`, icon, label, { active: qqTab === id, badge: id === 'message' ? sessions.reduce((n, s) => n + (s.unread || 0), 0) : id === 'friends' ? pendingNotices : 0 })).join('')}
            <div class="ll-hig-rail-foot">${higBtn('ll-qq-rail-collapse', 'sidebarLeft', '收起侧边栏')}${higBtn('ll-qq-rail-settings', 'gear', '设置')}</div>
        </aside>
        <div class="ll-hig-divider" data-resize="rail"></div>
        <nav class="ll-hig-listpane" id="ll-qq-list"></nav>
        <div class="ll-hig-divider" data-resize="list"></div>
        <section class="ll-hig-detail" id="ll-qq-detail"></section>
        ${showInspector ? '<div class="ll-hig-divider" data-resize="insp"></div><aside class="ll-hig-inspector" id="ll-qq-inspector"></aside>' : ''}
    </div>`;
    mountAvatarEl(root.querySelector('#ll-qq-avatar .ll-av'), getBridgeCharacterAvatars(userName, 'user').mainRef, userName);
    const appEl = root.querySelector('.ll-hig-app');
    attachHigDividers(appEl);
    appEl.addEventListener('click', (e) => {
        if (e.target.closest('#ll-qq-toggle-list')) { qqListHidden = !qqListHidden; rerender(); }
    });
    root.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => { qqTab = String(b.dataset.nav || '').replace(/^ll-qq-nav-/, ''); qqInspectorOpen = false; rerender(); }; });
    root.querySelector('#ll-qq-rail-collapse').onclick = () => { qqRailCollapsed = !qqRailCollapsed; rerender(); };
    root.querySelector('#ll-qq-rail-settings').onclick = () => openApp?.('settings');

    const listEl = root.querySelector('#ll-qq-list');
    const detailEl = root.querySelector('#ll-qq-detail');
    const listToggle = higBtn('ll-qq-toggle-list', 'sidebarLeft', '显示/隐藏会话列表');
    const moreBtn = higBtn('ll-qq-list-more', 'ellipsis', '更多');

    if (qqTab === 'message') {
        const filtered = sessions.filter((s) => {
            const scopeOk = qqListScope === 'all' || s.type === qqListScope;
            const qOk = !qqQuery || s.name.includes(qqQuery) || s.sub.includes(qqQuery);
            return scopeOk && qOk;
        });
        listEl.innerHTML = higToolbar({
            leading: higBtn('ll-qq-newgrp', 'plusBubble', '创建群聊'),
            center: higSearch('ll-qq-search', '搜索', qqQuery),
            trailing: moreBtn,
        }) + `<div style="padding:6px 6px 2px;">${higSegmented('ll-qq-scope', [{ id: 'all', label: '全部' }, { id: 'group', label: '群聊' }, { id: 'dm', label: '私聊' }], qqListScope)}</div>
            <div class="ll-hig-list-scroll" id="ll-qq-sessions"></div>`;
        const sl = listEl.querySelector('#ll-qq-sessions');
        if (!filtered.length) sl.innerHTML = higEmpty('暂无会话');
        filtered.forEach((row) => sl.appendChild(qqSessionRowEl(row, active?.key || '', (opts) => {
            if (opts?.justMenu) { rerender(); return; }
            qqActiveKey = row.key; qqMarkedUnread.delete(row.key);
            if (row.type === 'group') setActiveGroupId(row.id); else setActiveTemp(row.id);
            qqInspectorOpen = false; rerender();
        })));
        listEl.querySelector('#ll-qq-newgrp').onclick = openCreateGroup;
        const qi = listEl.querySelector('#ll-qq-search');
        qi.oninput = () => { qqQuery = qi.value.trim(); rerender(); };
        listEl.querySelectorAll('[data-seg]').forEach((b) => { b.onclick = () => { qqListScope = b.dataset.seg; rerender(); }; });
        listEl.querySelector('#ll-qq-list-more').onclick = (e) => openHigMenu({
            x: e.clientX, y: e.clientY,
            items: [
                { id: 'notice', label: '好友通知', icon: 'person2' },
                { id: 'files', label: '查看文件', icon: 'file' },
                { id: 'toggle', label: qqRailCollapsed ? '展开功能栏' : '收起功能栏', icon: 'sidebarLeft' },
            ],
            onPick: (id) => {
                if (id === 'notice') openQqNoticeLayer(st, { rerender, notify });
                else if (id === 'files') { qqTab = 'files'; rerender(); }
                else { qqRailCollapsed = !qqRailCollapsed; rerender(); }
            },
        });

        const chatTitle = active ? active.name : (activeGroup?.name || 'QQ');
        const chatSub = active?.type === 'group'
            ? `${ensureGroupMembers(st, activeGroup).length} 位成员 · ${activeGroup.messages.length} 条消息`
            : (active?.meta || '私聊');
        const trailing = higBtn('ll-qq-insp-toggle', 'person2', '群成员与资料', { active: showInspector })
            + higBtn('ll-qq-chat-more', 'ellipsis', '会话操作');
        detailEl.innerHTML = higToolbar({
            leading: listToggle,
            title: chatTitle,
            subtitle: chatSub,
            trailing,
        });
        const chatBody = document.createElement('div');
        chatBody.style.cssText = 'flex:1 1 auto; min-height:0; display:flex; flex-direction:column; overflow:hidden;';
        detailEl.appendChild(chatBody);
        if (active?.type === 'dm') {
            renderTempChatPane(chatBody, { nameOrNorm: active.id, groupId: active.groupId, rerender, notify, onBack: () => { qqActiveKey = `g:${grp.id}`; rerender(); } });
        } else if (activeGroup) {
            renderQqGroupChat(chatBody, { grp: activeGroup, st, userName, rerender, notify, openCreateGroup });
        } else chatBody.innerHTML = higEmpty('选择会话查看内容');
        detailEl.querySelector('#ll-qq-insp-toggle').onclick = () => { qqInspectorOpen = !qqInspectorOpen; rerender(); };
        detailEl.querySelector('#ll-qq-chat-more').onclick = (e) => openHigMenu({
            x: e.clientX, y: e.clientY,
            items: [
                { id: 'profile', label: active?.type === 'group' ? '群资料' : '联系人资料', icon: 'infoCircle' },
                { id: 'notice', label: '好友通知', icon: 'person2' },
                { id: 'create', label: '创建群聊', icon: 'plusBubble' },
            ],
            onPick: (id) => {
                if (id === 'profile') { qqInspectorOpen = true; rerender(); }
                else if (id === 'notice') openQqNoticeLayer(st, { rerender, notify });
                else openCreateGroup();
            },
        });
        if (showInspector) {
            const insp = root.querySelector('#ll-qq-inspector');
            if (active?.type === 'dm') {
                const c = friends.find((f) => f.norm === active.id) || st.contacts.find((f) => f.norm === active.id);
                if (c) {
                    insp.innerHTML = `<div class="ll-hig-insp-head">联系人资料</div>
                        <div class="ll-hig-insp-block" style="display:flex; align-items:center; gap:10px;"><span class="ll-hig-row-av" id="ll-qq-insp-av"></span><div><b>${escapeHtml(c.name)}</b><div class="ll-hig-row-sub">${escapeHtml(visibleCharPresence(c).label)}</div></div></div>
                        <div class="ll-hig-insp-block"><h4>关系</h4><div class="ll-hig-insp-kv"><span>好感</span><b>${c.affection ?? 50}</b></div><div class="ll-hig-insp-kv"><span>分组</span><b>${escapeHtml(c.relation || getQqFriendGroup(c))}</b></div></div>
                        <div class="ll-hig-insp-block" style="display:flex; gap:6px; flex-wrap:wrap;"><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-qq-insp-card">查看资料卡</button><button type="button" class="ll-btn-xs" id="ll-qq-insp-poke">戳一戳</button></div>`;
                    mountAvatarEl(insp.querySelector('#ll-qq-insp-av'), c.avatarRef || getBridgeCharacterAvatars(c.name).mainRef, c.name);
                    insp.querySelector('#ll-qq-insp-card').onclick = () => openQqProfileCard(c, { rerender, notify, onChat: openQqFriendChat, onPoke: () => pokeFriend(c) });
                    insp.querySelector('#ll-qq-insp-poke').onclick = () => pokeFriend(c);
                } else insp.innerHTML = higEmpty('暂无资料');
            } else {
                insp.innerHTML = `<div class="ll-hig-insp-head">${escapeHtml(activeGroup?.name || '群资料')}</div><div id="ll-qq-insp-members"></div>`;
                renderQqMembers(insp.querySelector('#ll-qq-insp-members'), { st, grp: activeGroup, rerender, notify });
            }
        }
        return;
    }

    if (qqTab === 'friends') {
        const myPresence = userPresenceOf(st);
        listEl.innerHTML = higToolbar({
            leading: higBtn('ll-qq-fr-notice', 'person2', '好友通知'),
            center: higSearch('ll-qq-fr-search', '搜索联系人', qqQuery),
            trailing: moreBtn,
        }) + `<div class="ll-hig-list-scroll" id="ll-qq-fr-list"></div>`;
        const fl = listEl.querySelector('#ll-qq-fr-list');
        const q = qqQuery.trim();
        const tops = friends.filter((c) => (c.affection ?? 50) >= 70 && (!q || c.name.includes(q)));
        const groups = listQqFriendGroups(st);
        const append = (c, box) => {
            const row = document.createElement('button');
            row.type = 'button'; row.className = 'll-hig-row';
            const spark = computeQqSpark(st, c.norm || c.name);
            row.innerHTML = `<span class="ll-hig-row-av"></span><span class="ll-hig-row-main"><span class="ll-hig-row-title">${escapeHtml(c.name)}${spark.level !== 'off' ? `<span class="ll-qq-spark is-${spark.level}" title="连续 ${spark.days} 个剧情日双向消息">${svgIcon('spark', 11)}</span>` : ''}</span><span class="ll-hig-row-sub">${escapeHtml(visibleCharPresence(c).label)}${c.relation ? ' · ' + escapeHtml(c.relation) : ''}</span></span>`;
            mountAvatarEl(row.querySelector('.ll-hig-row-av'), c.avatarRef || getBridgeCharacterAvatars(c.name).mainRef, c.name);
            row.onclick = () => { qqMobileFriendNorm = c.norm; rerender(); };
            import('./ui-qq-social.js').then((m) => m.attachQqSocialMenu(row, c, { chatId: getActiveChatId(), notify, onRerender: rerender }));
            box.appendChild(row);
        };
        if (tops.length) { fl.innerHTML += '<div class="ll-hig-group-title">特别关心</div>'; const b = document.createElement('div'); fl.appendChild(b); tops.forEach((c) => append(c, b)); }
        groups.forEach((g) => {
            const list = friends.filter((c) => (c.affection ?? 50) < 70 && getQqFriendGroup(c) === g && (!q || c.name.includes(q)));
            if (!list.length) return;
            fl.innerHTML += `<div class="ll-hig-group-title">${escapeHtml(g)}</div>`;
            const b = document.createElement('div'); fl.appendChild(b);
            list.forEach((c) => append(c, b));
        });
        if (blacklist.length) { fl.innerHTML += '<div class="ll-hig-group-title">黑名单</div>'; const b = document.createElement('div'); fl.appendChild(b); blacklist.forEach((c) => append(c, b)); }
        if (!fl.children.length) fl.innerHTML = higEmpty('暂无联系人');
        listEl.querySelector('#ll-qq-fr-notice').onclick = () => openQqNoticeLayer(st, { rerender, notify });
        const fi = listEl.querySelector('#ll-qq-fr-search');
        fi.oninput = () => { qqQuery = fi.value.trim(); rerender(); };
        listEl.querySelector('#ll-qq-list-more').onclick = (e) => openHigMenu({ x: e.clientX, y: e.clientY, items: [{ id: 'notice', label: '好友通知', icon: 'person2' }], onPick: () => openQqNoticeLayer(st, { rerender, notify }) });

        const sel = friends.find((c) => c.norm === qqMobileFriendNorm) || null;
        detailEl.innerHTML = higToolbar({ leading: listToggle, title: '联系人', trailing: higBtn('ll-qq-fr-more', 'ellipsis', '更多') })
            + `<div class="ll-hig-chat-scroll" style="padding:14px 18px;">
                <div class="ll-hig-insp-block" style="border:none; padding:0 0 14px;"><h4>我的在线状态</h4><div style="display:flex; gap:8px; flex-wrap:wrap;">
                    <select class="ll-select" id="ll-qq-mode">${Object.entries(QQ_PRESENCE_MODES).map(([k, v]) => `<option value="${k}"${myPresence.mode === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
                    <input class="ll-input" id="ll-qq-custom" placeholder="自定义状态" value="${escapeHtml(myPresence.customText)}" maxlength="40" style="flex:1 1 140px;" />
                    <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-qq-save">更新</button>
                    <button type="button" class="ll-btn-xs" id="ll-qq-notices">好友通知${pendingNotices ? `<i class="ll-badge">${pendingNotices}</i>` : ''}</button>
                </div></div>
                <div id="ll-qq-fr-detail"></div>
            </div>`;
        detailEl.querySelector('#ll-qq-save').onclick = () => {
            const mode = detailEl.querySelector('#ll-qq-mode').value;
            const customText = detailEl.querySelector('#ll-qq-custom').value.trim();
            setQqUserPresence(st, { mode, customText }); saveChatState(); syncPromptInjectionToST(); rerender();
            notify?.(`状态已更新：${QQ_PRESENCE_MODES[mode]}`);
        };
        detailEl.querySelector('#ll-qq-notices').onclick = () => openQqNoticeLayer(st, { rerender, notify });
        detailEl.querySelector('#ll-qq-fr-more').onclick = (e) => openHigMenu({ x: e.clientX, y: e.clientY, items: [{ id: 'notice', label: '好友通知', icon: 'person2' }], onPick: () => openQqNoticeLayer(st, { rerender, notify }) });
        const fd = detailEl.querySelector('#ll-qq-fr-detail');
        if (!sel) fd.innerHTML = higEmpty('从左侧选择联系人', '查看资料或发起私聊');
        else {
            fd.innerHTML = `<div class="ll-hig-insp-block" style="display:flex; align-items:center; gap:12px;"><span class="ll-hig-row-av" id="ll-qq-fd-av" style="width:48px;height:48px;"></span><div><b style="font-size:15px;">${escapeHtml(sel.name)}</b><div class="ll-hig-row-sub">${escapeHtml(visibleCharPresence(sel).label)} · ${escapeHtml(sel.relation || getQqFriendGroup(sel))}</div></div></div>
                <div class="ll-hig-insp-block"><div class="ll-hig-insp-kv"><span>好感</span><b>${sel.affection ?? 50}</b></div><div class="ll-hig-insp-kv"><span>火花</span><b>${QQ_SPARK_LABEL[computeQqSpark(st, sel.norm || sel.name).level]}</b></div></div>
                <div class="ll-hig-insp-block" style="display:flex; gap:8px;"><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-qq-fd-dm">发消息</button><button type="button" class="ll-btn-xs" id="ll-qq-fd-card">资料卡</button><button type="button" class="ll-btn-xs" id="ll-qq-fd-poke">戳一戳</button></div>`;
            mountAvatarEl(fd.querySelector('#ll-qq-fd-av'), sel.avatarRef || getBridgeCharacterAvatars(sel.name).mainRef, sel.name);
            fd.querySelector('#ll-qq-fd-dm').onclick = () => openQqFriendChat(sel);
            fd.querySelector('#ll-qq-fd-card').onclick = () => openQqProfileCard(sel, { rerender, notify, onChat: openQqFriendChat, onPoke: () => pokeFriend(sel) });
            fd.querySelector('#ll-qq-fd-poke').onclick = () => pokeFriend(sel);
        }
        return;
    }

    if (qqTab === 'qzone') {
        listEl.innerHTML = higToolbar({
            leading: higBtn('ll-qz-post', 'squarePencil', '发说说'),
            center: higSearch('ll-qz-search', '搜索说说', qqQuery),
            trailing: higBtn('ll-qz-gen', 'arrowClockwise', '刷新说说'),
        }) + `<div class="ll-hig-list-scroll" id="ll-qz-list-mini"></div>`;
        const qzList = listEl.querySelector('#ll-qz-list-mini');
        const qzItems = st.qzone.filter((q) => !qqQuery || q.text.includes(qqQuery) || q.author.includes(qqQuery));
        if (!qzItems.length) qzList.innerHTML = higEmpty('暂无说说');
        qzItems.forEach((q) => {
            const row = document.createElement('button');
            row.type = 'button'; row.className = 'll-hig-row';
            row.innerHTML = `<span class="ll-hig-row-av"></span><span class="ll-hig-row-main"><span class="ll-hig-row-title">${escapeHtml(q.author)}</span><span class="ll-hig-row-sub">${escapeHtml(q.text.slice(0, 40))}</span></span><span class="ll-hig-row-meta">${escapeHtml(q.time || '')}</span>`;
            mountAvatarEl(row.querySelector('.ll-hig-row-av'), getBridgeCharacterAvatars(q.author).mainRef, q.author);
            qzList.appendChild(row);
        });
        listEl.querySelector('#ll-qz-post').onclick = async () => {
            const res = await openFormDialog({ title: '发表说说', fields: [{ name: 't', label: '内容', type: 'textarea', rows: 3, required: true }, { name: 'img', label: '配图描述（可选）' }], submitText: '发表' });
            if (!res?.t) return;
            st.qzone.unshift({ id: uid('qz'), author: userName, text: res.t, imagePrompt: res.img || '', imageRef: '', time: st.worldTime.time, likes: [] });
            recordPendingStoryEvent(`你在 QQ 空间发了说说：「${res.t.slice(0, 60)}」`, { type: 'qq' });
            saveChatState(); syncPromptInjectionToST(); rerender();
        };
        listEl.querySelector('#ll-qz-gen').onclick = async (e) => {
            if (!friends.length) { notify('请先添加好友'); return; }
            const btn = e.currentTarget; btn.disabled = true;
            try {
                const pick = friends[Math.floor(Math.random() * friends.length)];
                const post = await generateMomentPost(pick, 'qzone');
                const item = { id: uid('qz'), author: pick.name, text: post.text, imagePrompt: post.imagePrompt || '', imageRef: '', time: st.worldTime.time, likes: [] };
                st.qzone.unshift(item); saveChatState(); rerender();
                if (item.imagePrompt && Number(getSettings().autoGenImageLimit ?? 1) > 0) {
                    enqueueSceneImage({ scene: 'moments', prompt: item.imagePrompt, onDone: (ref) => { item.imageRef = ref; saveChatState(); rerender(); } });
                }
            } catch (err) { notify(`刷新失败：${err.message}`, 'error'); }
            finally { btn.disabled = false; }
        };
        detailEl.innerHTML = higToolbar({ leading: listToggle, title: '空间' });
        const qzBody = document.createElement('div'); qzBody.style.cssText = 'flex:1 1 auto; min-height:0; display:flex; flex-direction:column; overflow:hidden;';
        detailEl.appendChild(qzBody);
        renderQqQzone(qzBody, { st, friends, userName, rerender, notify });
        return;
    }

    // 文件
    listEl.innerHTML = higToolbar({ title: '文件', leading: listToggle }) + higEmpty('从聊天中发送的附件会出现在右侧');
    detailEl.innerHTML = higToolbar({ title: '聊天文件' });
    const fbody = document.createElement('div'); fbody.style.cssText = 'flex:1 1 auto; min-height:0; display:flex; flex-direction:column; overflow:hidden;';
    detailEl.appendChild(fbody);
    renderQqFiles(fbody, { st, rerender });
}

let qqListHidden = false;
