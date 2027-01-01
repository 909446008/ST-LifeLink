/**
 * ST-LifeLink · QQ APP v2.1（公用多模态群聊输入栏 + 空间配图 + 内置表单，零 window.prompt）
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
import { getPaneSizeClass, getListLayout } from './ui-size-class.js';
import { QQ_PRESENCE_MODES, userPresenceOf, setQqUserPresence, visibleCharPresence } from './qq-presence.js';
import { computeQqSpark, QQ_SPARK_LABEL } from './qq-spark.js';
import { setQqCharPresenceFromAi } from './qq-presence.js';
import { enqueuePeerChat } from './peer-chat.js';
import { placeFoodOrder, listMerchants, ensureMerchants } from './food-engine.js';
import { formatWorldMoney } from './world-profile-session.js';
import { ensureGroupMembers, isGroupMemberFriend, addGroupMember, removeGroupMember, getTempChat, ensureTempChat, findGroupMember, ensureQqGroups, findGroup, createQqGroup, setActiveGroupId } from './qq-members.js';
import { renderTempChatPane, setActiveTemp, enqueueTempChatIntent, activeTempNorm } from './ui-qq-temp.js';
import { sendFriendRequest, acceptFriendRequest, dismissFriendRequest } from './social-relations.js';
import { listQqFriendGroups, getQqFriendGroup, ensureQqFriendNotices, updateQqFriendNotice } from './qq-members.js';
import { openQqProfileCard } from './ui-qq-profile.js';

let qqTab = 'group';
registerSessionResetHook(() => { qqTab = 'group'; });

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
    // 角色私下往来：每 4 轮群聊静默触发一次（主动 skip，不堆积、不弹窗）
    if (!st.qqPresence || typeof st.qqPresence !== 'object') st.qqPresence = {};
    st.qqPresence.groupRounds = (Number(st.qqPresence.groupRounds) || 0) + 1;
    if (st.qqPresence.groupRounds % 4 === 0) enqueuePeerChat(st, chatId);
    saveChatState(chatId);
    return { count: reps.length };
}

registerActionHandler('qq.reply', { prepare: prepareQqReply, apply: applyQqReply });

import { isQqFriendHidden } from './ui-qq-social.js';

function openQqNoticeLayer(st, { rerender, notify }) {
    const LAYER = 'll-qq-notice-layer';
    const STYLE = 'll-qq-notice-style';
    if (!document.getElementById(STYLE)) {
        const css = document.createElement('style');
        css.id = STYLE;
        css.textContent = `#${LAYER}{position:fixed;inset:0;z-index:100086;display:flex;align-items:center;justify-content:center;background:rgba(6,8,15,0.34);}
#${LAYER} .ll-qn-card{width:min(400px,calc(100vw - 28px));max-height:min(78dvh,580px);overflow:auto;border:1px solid var(--ll-border,#303648);border-radius:16px;background:var(--ll-panel,#1b1e2b);color:var(--ll-fg,#edf0f8);padding:14px;display:flex;flex-direction:column;gap:8px;}
#${LAYER} .ll-qn-head{display:flex;align-items:center;justify-content:space-between;font-size:14px;font-weight:700;}
#${LAYER} .ll-qn-row{display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--ll-border-soft,rgba(255,255,255,0.1));font-size:12px;}
#${LAYER} .ll-qn-row .ll-qn-main{flex:1;min-width:0;}
#${LAYER} .ll-qn-row button{min-height:36px;}
@media(pointer:coarse){#${LAYER} .ll-qn-row button{min-height:44px;}}`;
        document.body.appendChild(css);
    }
    document.getElementById(LAYER)?.remove();
    const list = ensureQqFriendNotices(st);
    const statusLabel = { pending: '等待处理', accepted: '已通过', rejected: '已拒绝', ignored: '已忽略' };
    const layer = document.createElement('div');
    layer.id = LAYER;
    layer.innerHTML = `<div class="ll-qn-card" role="dialog" aria-label="好友通知">
        <div class="ll-qn-head"><span>好友通知</span><button type="button" class="ll-btn-xs" data-a="close">关闭</button></div>
        <div class="ll-qn-list">${list.length ? list.map((n) => {
            const sub = n.dir === 'in' ? '请求添加你为 QQ 好友' : (n.status === 'pending' ? '你发出的好友申请 · 等待对方处理' : '你发出的好友申请');
            const acts = (n.dir === 'in' && n.status === 'pending')
                ? '<button type="button" class="ll-btn-xs ll-btn-pri" data-act="accept">同意</button><button type="button" class="ll-btn-xs" data-act="ignore">忽略</button>'
                : `<span class="ll-chip">${statusLabel[n.status] || n.status}</span>`;
            return `<div class="ll-qn-row" data-id="${escapeHtml(n.id)}"><div class="ll-qn-main"><b>${escapeHtml(n.name)}</b><div class="ll-muted">${escapeHtml(sub)}${n.note ? ' · ' + escapeHtml(n.note) : ''} · ${escapeHtml(n.atWorld || '')}</div></div>${acts}</div>`;
        }).join('') : '<div class="ll-empty-sm">暂无好友通知</div>'}</div>
    </div>`;
    document.body.appendChild(layer);
    const close = () => { layer.remove(); document.removeEventListener('keydown', onKey); rerender(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    layer.addEventListener('click', (e) => { if (e.target === layer) close(); });
    layer.querySelector('[data-a="close"]').onclick = close;
    layer.querySelectorAll('.ll-qn-row').forEach((row) => {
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

export function renderQqApp(root, { rerender, openWeChatWith, notify }) {
    const st = getChatState();
    const userName = getSTContext()?.name1 || '我';
    const friends = st.contacts.filter((c) => c.status === 'friend' && !isQqFriendHidden(c));
    const blacklist = st.contacts.filter((c) => c.platforms?.qq?.mine?.blocked || (!c.platforms && c.social?.mine?.blocked));
    const groups = ensureQqGroups(st);
    const grp = findGroup(st);
    const directChats = Object.values(st.qqTempChats || {}).filter((c) => c && c.source === 'friend' && (c.messages?.length || 0) > 0);
    const openQqFriendChat = (c) => {
        if (!c) return;
        const chat = ensureTempChat(st, c.norm || c.name, '', 'friend');
        if (!chat) return;
        setActiveTemp(chat.peerNorm);
        qqTab = 'dm';
        rerender();
    };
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
        qqTab = 'group';
        notify?.(`已创建群聊「${created.name}」`);
        rerender();
    };
    const sc = getPaneSizeClass(root);
    // P4c：容器 ≥760 双栏（左列表含分组导航 + 右聊天舞台），≥1080 三栏；<760 或手机壳单列栈
    const layout = getListLayout(root);
    const wide = layout.dual;
    const navItems = [
        ['group', '群聊'],
        ['members', '群成员'],
        ['temp', '私聊'],
        ['friends', '联系人'],
        ['qzone', '空间'],
    ];

    if (wide) {
        const tops = friends.filter((c) => (c.affection ?? 50) >= 70);
        const rest = friends.filter((c) => (c.affection ?? 50) < 70);
        const convRow = (label, sub, onClick, active = false) => `
            <button type="button" class="ll-qq-conv ${active ? 'is-active' : ''}">
                <span class="ll-av ll-av-sm"></span>
                <span class="ll-qq-conv-txt"><b>${escapeHtml(label)}</b><small>${escapeHtml(sub)}</small></span>
            </button>`;
        root.innerHTML = `
            <div class="ll-qq-wide" data-layout="${layout.mode}" data-h="${sc.h}" data-v="${sc.v}">
                <aside class="ll-qq-nav">
                    <div class="ll-qq-nav-t">QQ</div>
                    ${navItems.map(([id, label]) => `<button type="button" class="ll-qq-nav-btn ${qqTab === id ? 'is-on' : ''}" data-qt="${id}">${label}</button>`).join('')}
                    <div class="ll-qq-nav-foot">在线</div>
                </aside>
                <nav class="ll-qq-convlist">
                    <div class="ll-qq-list-t">群聊 <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-qq-newgrp-wide">建群</button></div>
                    ${groups.map((g) => convRow(g.name, `${g.messages.length} 条消息`, () => { setActiveGroupId(g.id); qqTab = 'group'; rerender(); }, qqTab === 'group' && g.id === grp.id)).join('')}
                    <div class="ll-qq-list-t">特别关心</div>
                    ${tops.length ? tops.map((c) => convRow(c.name, c.relation || '好友', () => openQqFriendChat(c))).join('') : '<div class="ll-empty-sm">暂无特别关心好友</div>'}
                    <div class="ll-qq-list-t">我的好友</div>
                    ${rest.length ? rest.map((c) => convRow(c.name, c.relation || '好友', () => openQqFriendChat(c))).join('') : '<div class="ll-empty-sm">暂无更多好友</div>'}
                </nav>
                <section class="ll-qq-stage" id="ll-qq-body"></section>
            </div>
        `;
        root.querySelector('#ll-qq-newgrp-wide').onclick = openCreateGroup;
        const convBtns = Array.from(root.querySelectorAll('.ll-qq-convlist .ll-qq-conv'));
        convBtns.forEach((btn, i) => {
            if (i < groups.length) btn.onclick = () => { setActiveGroupId(groups[i].id); qqTab = 'group'; rerender(); };
            else {
                const c = [...tops, ...rest][i - groups.length];
                if (c) btn.onclick = () => openQqFriendChat(c);
            }
        });
        root.querySelectorAll('.ll-qq-nav-btn[data-qt]').forEach((b) => {
            b.onclick = () => { qqTab = b.dataset.qt; rerender(); };
        });
    } else {
        root.innerHTML = `
            <div class="ll-pane" style="padding:0; gap:0; overflow:hidden;">
                <div class="ll-chat-head">
                    <div class="ll-sub-tabs" style="border:none; padding:0;">
                        ${navItems.map(([id, label]) => `<button type="button" class="ll-stab ${qqTab === id ? 'active' : ''}" data-qt="${id}">${label}</button>`).join('')}
                    </div>
                    <span class="ll-chip">在线</span>
                </div>
                <div id="ll-qq-body" style="flex:1 1 auto; min-height:0; display:flex; flex-direction:column; overflow:hidden;"></div>
            </div>
        `;
        root.querySelectorAll('[data-qt]').forEach((b) => { b.onclick = () => { qqTab = b.dataset.qt; rerender(); }; });
    }
    const body = root.querySelector('#ll-qq-body');

    if (qqTab === 'members') {
        const members = ensureGroupMembers(st, grp);
        body.innerHTML = `<div class="ll-pane"><div class="ll-pane-head"><b>群成员（${members.length}）</b><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-mm-add">添加成员</button></div><div class="ll-list" id="ll-mm-list"></div></div>`;
        const box = body.querySelector('#ll-mm-list');
        if (!members.length) box.innerHTML = '<div class="ll-empty-sm">暂无群成员</div>';
        else members.forEach((m) => {
            const friend = isGroupMemberFriend(st, m);
            const row = document.createElement('div'); row.className = 'll-card-row';
            row.innerHTML = `<span class="ll-av"></span><div class="ll-row-main"><b>${escapeHtml(m.name)}</b>${friend ? '' : ' <span class="ll-chip">非好友</span>'}<small>${m.role === 'owner' ? '群主' : (m.role === 'admin' ? '管理员' : '成员')} · 来源 ${escapeHtml(m.source || 'friend')}</small></div><div class="ll-row-acts"><button type="button" class="ll-btn-xs ll-btn-pri" data-a="dm">私聊</button>${friend ? '' : '<button type="button" class="ll-btn-xs" data-a="add">加好友</button>'}<button type="button" class="ll-btn-xs" data-a="rm">移出</button></div>`;
            mountAvatarEl(row.querySelector('.ll-av'), getBridgeCharacterAvatars(m.name).mainRef, m.name);
            row.querySelector('[data-a="dm"]').onclick = () => { setActiveTemp(m.peerNorm); qqTab = 'temp'; rerender(); };
            const addBtn = row.querySelector('[data-a="add"]');
            if (addBtn) addBtn.onclick = async () => {
                const r = sendFriendRequest(m.name, { note: '', chatId: getActiveChatId(), platform: 'qq' });
                if (r?.ok) {
                    const m2 = await import('./gate-wiring.js');
                    await m2.enqueueFriendRequestJudge({ nameOrNorm: m.name, affection: 50 }, '');
                    notify?.(`已向 ${m.name} 发送好友申请`);
                } else notify?.(r?.reason || '发送申请失败', 'error');
            };
            row.querySelector('[data-a="rm"]').onclick = () => { removeGroupMember(st, m.peerNorm, grp); notify?.(`已移出 ${m.name}`); rerender(); };
            box.appendChild(row);
        });
        body.querySelector('#ll-mm-add').onclick = async () => {
            const res = await openFormDialog({ title: '添加群成员', fields: [{ name: 'name', label: '成员名', required: true }], submitText: '添加' });
            if (!res?.name) return;
            if (addGroupMember(st, { name: res.name, source: 'user' }, grp)) { notify?.(`已添加 ${res.name}`); rerender(); }
            else notify?.('该成员已在群内', 'error');
        };
        return;
    }

    if (qqTab === 'temp' || qqTab === 'dm') {
        const chats = Object.values(st.qqTempChats || {});
        if (!chats.length) {
            body.innerHTML = '<div class="ll-pane"><div class="ll-sec-title">私聊</div><div class="ll-empty-sm">暂无私聊，可在「联系人」里点私聊发起</div></div>';
            return;
        }
        const active = chats.find((c) => c.peerNorm === activeTempNorm) || chats[chats.length - 1];
        body.innerHTML = `<div class="ll-pane"><div class="ll-qq-temp-list" id="ll-temp-list"></div><div id="ll-temp-pane" style="flex:1 1 auto; min-height:0; display:flex; flex-direction:column;"></div></div>`;
        const listEl = body.querySelector('#ll-temp-list');
        chats.forEach((c) => {
            const b = document.createElement('button');
            b.type = 'button'; b.className = `ll-qq-conv ${c.peerNorm === active.peerNorm ? 'is-on' : ''}`;
            const srcLabel = c.source === 'friend' ? '好友单聊' : '来自群';
            b.innerHTML = `<span class="ll-av"></span><span class="ll-qq-conv-txt"><b>${escapeHtml(c.name)}</b><small>${c.unread ? `${c.unread} 条未读 · ` : ''}${srcLabel}</small></span>`;
            mountAvatarEl(b.querySelector('.ll-av'), getBridgeCharacterAvatars(c.name).mainRef, c.name);
            b.onclick = () => { setActiveTemp(c.peerNorm); rerender(); };
            listEl.appendChild(b);
        });
        renderTempChatPane(body.querySelector('#ll-temp-pane'), {
            nameOrNorm: active.peerNorm, groupId: active.groupId, rerender, notify,
            onBack: () => { qqTab = active.source === 'friend' ? 'friends' : 'temp'; rerender(); },
        });
        return;
    }

    if (qqTab === 'friends') {
        const myPresence = userPresenceOf(st);
        const notices = ensureQqFriendNotices(st);
        const pendingNotices = notices.filter((n) => n && n.status === 'pending').length;
        const groups = listQqFriendGroups(st);
        body.innerHTML = `<div class="ll-pane">
            <div class="ll-qq-presence">
                <span>我的状态</span>
                <select class="ll-select" id="ll-qq-mode">${Object.entries(QQ_PRESENCE_MODES).map(([k, v]) => `<option value="${k}"${myPresence.mode === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
                <input class="ll-input" id="ll-qq-custom" placeholder="自定义状态" value="${escapeHtml(myPresence.customText)}" maxlength="40" />
                <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-qq-save">更新</button>
                <button type="button" class="ll-btn-xs" id="ll-qq-notices">好友通知${pendingNotices ? `<i class="ll-badge">${pendingNotices}</i>` : ''}</button>
            </div>
            <div class="ll-sec-title">特别关心（好感 ≥ 70）</div><div class="ll-list" id="ll-qq-top"></div>
            ${groups.map((g, i) => `<div class="ll-sec-title">${escapeHtml(g)}</div><div class="ll-list" id="${i === 0 ? 'll-qq-all' : `ll-qq-grp-${i}`}"></div>`).join('')}
            <div class="ll-sec-title">黑名单</div><div class="ll-list" id="ll-qq-black"></div>
        </div>`;
        body.querySelector('#ll-qq-save').onclick = () => {
            const mode = body.querySelector('#ll-qq-mode').value;
            const customText = body.querySelector('#ll-qq-custom').value.trim();
            setQqUserPresence(st, { mode, customText });
            saveChatState(); syncPromptInjectionToST(); rerender();
            notify?.(`状态已更新：${QQ_PRESENCE_MODES[mode]}`);
        };
        body.querySelector('#ll-qq-notices').onclick = () => openQqNoticeLayer(st, { rerender, notify });
        const renderRow = (c, box, blacklisted = false) => {
            if (isQqFriendHidden(c)) return;
            const acts = blacklisted
                ? '<button type="button" class="ll-btn-xs" data-a="unblock">解除拉黑</button>'
                : '<button type="button" class="ll-btn-xs" data-a="poke">戳一戳</button><button type="button" class="ll-btn-xs ll-btn-pri" data-a="dm">私聊</button>';
            const vis = visibleCharPresence(c);
            const spark = computeQqSpark(st, c.norm || c.name);
            const sparkHtml = spark.level !== 'off'
                ? `<span class="ll-qq-spark is-${spark.level}" title="连续 ${spark.days} 个剧情日双向消息">${svgIcon('spark', 12)} ${QQ_SPARK_LABEL[spark.level]}</span>`
                : '';
            const row = document.createElement('div'); row.className = `ll-card-row${blacklisted ? ' ll-qq-frozen' : ''}`;
            row.innerHTML = `<span class="ll-av" data-a="profile" title="查看资料"></span><div class="ll-row-main"><b data-a="profile">${escapeHtml(c.name)}</b>${blacklisted ? ' <em class="ll-tag-red">已拉黑</em>' : ''}${sparkHtml}<small>${blacklisted ? '已屏蔽' : escapeHtml(vis.label)}${vis.customText ? ` · ${escapeHtml(vis.customText)}` : ''} · ${escapeHtml(c.relation || getQqFriendGroup(c))}</small></div><div class="ll-row-acts">${acts}</div>`;
            mountAvatarEl(row.querySelector('.ll-av'), c.avatarRef || getBridgeCharacterAvatars(c.name).mainRef, c.name);
            row.querySelectorAll('[data-a="profile"]').forEach((el) => {
                el.style.cursor = 'pointer';
                el.onclick = (e) => {
                    e.stopPropagation();
                    openQqProfileCard(c, { rerender, notify, onChat: openQqFriendChat, onPoke: () => pokeFriend(c) });
                };
            });
            if (blacklisted) {
                row.querySelector('[data-a="unblock"]').onclick = async () => {
                    const m = await import('./social-relations.js');
                    m.unblockContact(c.norm || c.name, getActiveChatId(), 'qq');
                    notify?.(`已解除拉黑 ${c.name}`);
                    rerender();
                };
            } else {
                row.querySelector('[data-a="poke"]').onclick = () => pokeFriend(c);
                row.querySelector('[data-a="dm"]').onclick = () => openQqFriendChat(c);
            }
            import('./ui-qq-social.js').then((m) => m.attachQqSocialMenu(row, c, { chatId: getActiveChatId(), notify, onRerender: rerender }));
            box.appendChild(row);
        };
        const pokeFriend = (c) => {
            grp.messages.push({ id: uid('qm'), author: '系统', text: `你拍了拍 ${c.name}`, time: st.worldTime.time, isSys: true });
            recordPendingStoryEvent(`你在 QQ 上戳了戳 ${c.name}`, { type: 'qq' });
            saveChatState(); syncPromptInjectionToST(); notify(`已戳一戳 ${c.name}`);
            rerender();
        };
        const tops = friends.filter((c) => (c.affection ?? 50) >= 70);
        if (!tops.length) body.querySelector('#ll-qq-top').innerHTML = '<div class="ll-empty-sm">暂无特别关心好友</div>'; else tops.forEach((c) => renderRow(c, body.querySelector('#ll-qq-top')));
        groups.forEach((g, i) => {
            const box = body.querySelector(`#${i === 0 ? 'll-qq-all' : `ll-qq-grp-${i}`}`);
            const list = friends.filter((c) => (c.affection ?? 50) < 70 && getQqFriendGroup(c) === g);
            if (!list.length) box.innerHTML = '<div class="ll-empty-sm">暂无好友</div>'; else list.forEach((c) => renderRow(c, box));
        });
        if (!blacklist.length) body.querySelector('#ll-qq-black').innerHTML = '<div class="ll-empty-sm">暂无黑名单联系人</div>'; else blacklist.forEach((c) => renderRow(c, body.querySelector('#ll-qq-black'), true));
        return;
    }

    if (qqTab === 'qzone') {
        body.innerHTML = `<div class="ll-pane"><div class="ll-pane-head"><b>QQ 空间说说</b><div style="display:flex; gap:6px;"><button type="button" class="ll-btn-xs" id="ll-qz-gen">刷新说说</button><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-qz-post">发说说</button></div></div><div class="ll-list" id="ll-qz-list"></div></div>`;
        const box = body.querySelector('#ll-qz-list');
        if (!st.qzone.length) box.innerHTML = '<div class="ll-empty-sm">空间暂无动态</div>';
        else st.qzone.forEach((q) => {
            const c = document.createElement('div'); c.className = 'll-mom-card';
            c.innerHTML = `<div class="ll-mom-top"><b>${escapeHtml(q.author)}</b><span>${escapeHtml(q.time || '')}</span></div><div class="ll-mom-txt">${escapeHtml(q.text)}</div><div data-media></div><div class="ll-mom-acts"><button type="button" class="ll-btn-xs" data-a="lk">${svgIcon('heart', 12)} ${(q.likes || []).length}</button></div>`;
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
        body.querySelector('#ll-qz-post').onclick = async () => {
            const res = await openFormDialog({ title: '发表说说', fields: [{ name: 't', label: '内容', type: 'textarea', rows: 3, required: true }, { name: 'img', label: '配图描述（可选）' }], submitText: '发表' });
            if (!res?.t) return;
            st.qzone.unshift({ id: uid('qz'), author: userName, text: res.t, imagePrompt: res.img || '', imageRef: '', time: st.worldTime.time, likes: [] });
            recordPendingStoryEvent(`你在 QQ 空间发了说说：「${res.t.slice(0, 60)}」`, { type: 'qq' });
            saveChatState(); syncPromptInjectionToST(); rerender();
        };
        body.querySelector('#ll-qz-gen').onclick = async (e) => {
            if (!friends.length) { notify('请先添加好友'); return; }
            const btn = e.currentTarget; btn.disabled = true; btn.textContent = '刷新中…';
            try {
                const pick = friends[Math.floor(Math.random() * friends.length)];
                const post = await generateMomentPost(pick, 'qzone');
                const item = { id: uid('qz'), author: pick.name, text: post.text, imagePrompt: post.imagePrompt || '', imageRef: '', time: st.worldTime.time, likes: [] };
                st.qzone.unshift(item); saveChatState(); rerender();
                if (item.imagePrompt && Number(getSettings().autoGenImageLimit ?? 1) > 0) {
                    enqueueSceneImage({ scene: 'moments', prompt: item.imagePrompt, onDone: (ref) => { item.imageRef = ref; saveChatState(); rerender(); } });
                }
            } catch (err) { notify(`刷新失败：${err.message}`, 'error'); }
            finally { btn.disabled = false; btn.textContent = '刷新说说'; }
        };
        return;
    }

    const convChips = [
        ...groups.map((g) => `<button type="button" class="ll-qq-convchip ${g.id === grp.id && qqTab !== 'dm' ? 'is-on' : ''}" data-gid="${escapeHtml(g.id)}">${escapeHtml(g.name)}</button>`),
        ...directChats.map((c) => `<button type="button" class="ll-qq-convchip ${qqTab === 'dm' && c.peerNorm === activeTempNorm ? 'is-on' : ''}" data-dm="${escapeHtml(c.peerNorm)}">${escapeHtml(c.name)}</button>`),
    ].join('');
    body.innerHTML = `<div class="ll-qq-convbar"><div class="ll-qq-convchips">${convChips}</div><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-qq-newgrp">创建群聊</button></div><div class="ll-qq-relay" id="ll-qq-relay"></div><div class="ll-chat-feed" id="ll-qq-feed"></div><div id="ll-qq-composer"></div>`;
    body.querySelector('#ll-qq-newgrp').onclick = openCreateGroup;
    body.querySelectorAll('[data-gid]').forEach((b) => { b.onclick = () => { setActiveGroupId(b.dataset.gid); qqTab = 'group'; rerender(); }; });
    body.querySelectorAll('[data-dm]').forEach((b) => { b.onclick = () => { setActiveTemp(b.dataset.dm); qqTab = 'dm'; rerender(); }; });
    const relayEl = body.querySelector('#ll-qq-relay');
    const renderRelayBar = () => {
        const r = grp.relay;
        if (!r || r.status === 'closed') {
            relayEl.innerHTML = `<button type="button" class="ll-btn-xs" data-a="start-relay">发起拼团</button>`;
            relayEl.querySelector('[data-a="start-relay"]').onclick = async () => {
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
            };
            return;
        }
        const entries = (r.entries || []).map((e) => `${escapeHtml(e.name)} ${escapeHtml(e.dish)}×${e.qty || 1}`).join('、') || '暂无人报名';
        relayEl.innerHTML = `<div class="ll-qq-relay-main"><b>${escapeHtml(r.title || '拼团接龙')}</b><span>${entries}</span></div>
            <div class="ll-qq-relay-acts"><button type="button" class="ll-btn-xs" data-a="join">接龙</button><button type="button" class="ll-btn-xs ll-btn-pri" data-a="order">成团下单</button><button type="button" class="ll-btn-xs" data-a="close">结束</button></div>`;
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
            let mers = listMerchants(st);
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
    const feed = body.querySelector('#ll-qq-feed');
    if (!grp.messages.length) feed.innerHTML = '<div class="ll-empty-sm">暂无消息</div>';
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
                // L9 位置卡：群聊内轻量展示，点击跳地图聚焦（不露坐标）；入库走显式「存为地点」按钮，与微信一致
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

    // 群聊 AI 回复进 pendingActions：等扫描队列排空且无未确认重 roll 后才出队，每次出队重读最新状态
    const runGroupReply = (summaryText, media = null) => {
        const action = enqueuePendingAction('qq.reply', { summaryText: String(summaryText || ''), groupId: grp.id }, { chatId: getActiveChatId() });
        if (action?.id && media && (media.imageDataUrl || media.fileText)) pendingGroupVision.set(action.id, media);
    };

    const qqRr = feed.querySelector('#ll-qq-reroll');
    if (qqRr) {
        qqRr.onclick = () => {
            while (grp.messages.length > 0) {
                const tail = grp.messages[grp.messages.length - 1];
                if (tail.isSys || tail.author === userName) break;
                grp.messages.pop();
            }
            const prevMe = [...grp.messages].reverse().find((x) => !x.isSys && x.author === userName);
            saveChatState();
            rerender();
            runGroupReply(prevMe?.text || '继续聊聊');
        };
    }

    const pushAndReply = async (msgObj, summaryText, media = null) => {
        grp.messages.push({ id: uid('qm'), author: userName, time: st.worldTime.time, ...msgObj });
        saveChatState(); rerender();
        await runGroupReply(summaryText, media);
    };

    mountChatComposer(body.querySelector('#ll-qq-composer'), {
        placeholder: `发消息…`, userName, allowTransfer: false, notify,
        onSendText: (txt) => pushAndReply({ text: txt }, txt),
        onSendSticker: (stk) => pushAndReply({ text: `[表情包:${stk.originCharacter}·${stk.caption}]` }, `发了${stk.originCharacter}的表情包(${stk.caption})`),
        onSendVoice: (v) => pushAndReply({ kind: 'voice', text: v.text, audioId: v.audioId, durationSec: v.durationSec }, `发了语音：「${v.text}」`),
        onSendAttachment: (att, txt) => {
            const payload = attachmentToChatPayload(att, txt);
            if (!payload) return;
            const media = {
                imageDataUrl: payload.modelDataUrl || '',
                fileText: payload.file?.readable ? payload.file.textContent : '',
            };
            pushAndReply({
                kind: payload.kind,
                imageThumb: payload.imageThumb || '',
                file: payload.file || null,
                text: payload.text || (payload.kind === 'image' ? `[图片:${att.name}]` : `[文件:${att.name}]`),
            }, attachmentSummary(att), media);
        },
    });
}
