/**
 * ST-LifeLink · QQ APP v2.1（公用多模态群聊输入栏 + 空间配图 + 内置表单，零 window.prompt）
 */

import { escapeHtml, getSTContext, getActiveChatId, uid } from './utils.js';
import { getSettings } from './settings.js';
import { getChatState, saveChatState, recordPendingStoryEvent, registerSessionResetHook } from './storage.js';
import { registerActionHandler, enqueuePendingAction } from './sync-gate.js';
import { getBridgeCharacterAvatars, speakViaTts, enqueueViaTts } from './bridge-client.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { generateQqGroupReplies } from './community-engine.js';
import { generateMomentPost } from './wechat-engine.js';
import { mountAvatarEl, applyBubbleSkinToMessage } from './ui-wechat-parts.js';
import { mountChatComposer } from './ui-chat-composer.js';
import { openFormDialog, openImageLightbox } from './ui-dialog.js';
import { svgIcon } from './ui-icons.js';
import { enqueueSceneImage, resolveMediaRef } from './media-store.js';
import { getPaneSizeClass } from './ui-size-class.js';

let qqTab = 'group';
registerSessionResetHook(() => { qqTab = 'group'; });

async function prepareQqReply(action, ctx) {
    const st = getChatState(ctx.chatId);
    const grp = st.qqGroups?.[0] || { id: 'grp_main', name: '深夜摸鱼群', members: [], messages: [] };
    const reps = await generateQqGroupReplies(grp, String(action.payload?.summaryText || ''));
    return { reps: Array.isArray(reps) ? reps : [] };
}

async function applyQqReply(action, prepared, ctx) {
    const chatId = ctx.chatId;
    const st = getChatState(chatId);
    const grp = st.qqGroups?.[0];
    if (!grp) return {};
    const reps = Array.isArray(prepared?.reps) ? prepared.reps : [];
    for (const r of reps) {
        grp.messages.push({ id: uid('qm'), author: r.author, text: r.text, time: st.worldTime.time });
        if (getSettings().chatAutoTts && r.text) {
            enqueueViaTts({ name: r.author, gender: 'unknown', text: r.text }, { maxQueue: 4 });
        }
    }
    if (reps.length > 0) {
        recordPendingStoryEvent(`QQ群(${grp.name})：你「${String(action.payload?.summaryText || '').slice(0, 35)}」，${reps.map((r) => `${r.author}回「${r.text.slice(0, 26)}」`).join('；')}`, { type: 'qq', chatId });
        syncPromptInjectionToST(chatId);
    }
    saveChatState(chatId);
    return { count: reps.length };
}

registerActionHandler('qq.reply', { prepare: prepareQqReply, apply: applyQqReply });

export function renderQqApp(root, { rerender, openWeChatWith, notify }) {
    const st = getChatState();
    const userName = getSTContext()?.name1 || '我';
    const friends = st.contacts.filter((c) => c.status === 'friend');
    const grp = st.qqGroups[0] || { id: 'grp_main', name: '深夜摸鱼群', members: [], messages: [] };
    const sc = getPaneSizeClass(root);
    const wide = sc.h === 'regular' && ((Number(root.clientWidth) || 0) >= 620
        || Boolean(root.closest('.ll-mac-win')));
    const navItems = [
        ['group', '群聊'],
        ['friends', '分组'],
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
            <div class="ll-qq-wide" data-h="${sc.h}" data-v="${sc.v}">
                <aside class="ll-qq-nav">
                    <div class="ll-qq-nav-t">QQ</div>
                    ${navItems.map(([id, label]) => `<button type="button" class="ll-qq-nav-btn ${qqTab === id ? 'is-on' : ''}" data-qt="${id}">${label}</button>`).join('')}
                    <div class="ll-qq-nav-foot">在线</div>
                </aside>
                <nav class="ll-qq-convlist">
                    <div class="ll-qq-list-t">会话</div>
                    ${convRow(grp.name, `${grp.messages.length} 条消息`, () => {}, qqTab === 'group')}
                    <div class="ll-qq-list-t">特别关心</div>
                    ${tops.length ? tops.map((c) => convRow(c.name, c.relation || '好友', () => openWeChatWith(c.norm))).join('') : '<div class="ll-empty-sm">暂无特别关心好友</div>'}
                    <div class="ll-qq-list-t">我的好友</div>
                    ${rest.length ? rest.map((c) => convRow(c.name, c.relation || '好友', () => openWeChatWith(c.norm))).join('') : '<div class="ll-empty-sm">暂无更多好友</div>'}
                </nav>
                <section class="ll-qq-stage" id="ll-qq-body"></section>
            </div>
        `;
        const convBtns = Array.from(root.querySelectorAll('.ll-qq-convlist .ll-qq-conv'));
        convBtns.forEach((btn, i) => {
            if (i === 0) btn.onclick = () => { qqTab = 'group'; rerender(); };
            else {
                const c = [...tops, ...rest][i - 1];
                if (c) btn.onclick = () => openWeChatWith(c.norm);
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

    if (qqTab === 'friends') {
        body.innerHTML = '<div class="ll-pane"><div class="ll-sec-title">特别关心（好感 ≥ 70）</div><div class="ll-list" id="ll-qq-top"></div><div class="ll-sec-title">我的好友</div><div class="ll-list" id="ll-qq-all"></div></div>';
        const renderRow = (c, box) => {
            const row = document.createElement('div'); row.className = 'll-card-row';
            row.innerHTML = `<span class="ll-av"></span><div class="ll-row-main"><b>${escapeHtml(c.name)}</b><small>在线 · ${escapeHtml(c.relation || '好友')}</small></div><div class="ll-row-acts"><button type="button" class="ll-btn-xs" data-a="poke">戳一戳</button><button type="button" class="ll-btn-xs ll-btn-pri" data-a="dm">私聊</button></div>`;
            mountAvatarEl(row.querySelector('.ll-av'), c.avatarRef || getBridgeCharacterAvatars(c.name).mainRef, c.name);
            row.querySelector('[data-a="poke"]').onclick = () => {
                grp.messages.push({ id: uid('qm'), author: '系统', text: `你拍了拍 ${c.name}`, time: st.worldTime.time, isSys: true });
                recordPendingStoryEvent(`你在 QQ 上戳了戳 ${c.name}`, { type: 'qq' });
                saveChatState(); syncPromptInjectionToST(); notify(`已戳一戳 ${c.name}`);
            };
            row.querySelector('[data-a="dm"]').onclick = () => openWeChatWith(c.norm);
            box.appendChild(row);
        };
        const tops = friends.filter((c) => (c.affection ?? 50) >= 70);
        const rest = friends.filter((c) => (c.affection ?? 50) < 70);
        if (!tops.length) body.querySelector('#ll-qq-top').innerHTML = '<div class="ll-empty-sm">暂无特别关心好友</div>'; else tops.forEach((c) => renderRow(c, body.querySelector('#ll-qq-top')));
        if (!rest.length) body.querySelector('#ll-qq-all').innerHTML = '<div class="ll-empty-sm">暂无更多好友</div>'; else rest.forEach((c) => renderRow(c, body.querySelector('#ll-qq-all')));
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
            } else if (q.imagePrompt) {
                med.innerHTML = `<div class="ll-img-placeholder"><span>${escapeHtml(q.imagePrompt.slice(0, 48))}</span><button type="button" class="ll-btn-xs ll-btn-pri" data-gen>${svgIcon('sparkle', 12)} 生成配图</button></div>`;
                med.querySelector('[data-gen]').onclick = (e) => {
                    const b = e.currentTarget; b.disabled = true; b.textContent = '生成中…';
                    enqueueSceneImage({ scene: 'moments', prompt: q.imagePrompt, onDone: (ref) => { q.imageRef = ref; saveChatState(); rerender(); }, onError: (err) => { notify(`生图失败：${err.message}`, 'error'); b.disabled = false; b.textContent = '生成配图'; } });
                };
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
                const post = await generateMomentPost(pick);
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

    body.innerHTML = `<div class="ll-chat-feed" id="ll-qq-feed"></div><div id="ll-qq-composer"></div>`;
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
            } else if (m.kind === 'voice') {
                box.innerHTML = `<button type="button" class="ll-msg-voice">${svgIcon('speaker', 14)} ${m.durationSec || 3}" <span>${escapeHtml((m.text || '').slice(0, 14))}</span></button>`;
                box.querySelector('button').onclick = () => speakViaTts({ name: m.author, text: m.text, audioId: m.audioId || '' });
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
    const runGroupReply = (summaryText) => {
        enqueuePendingAction('qq.reply', { summaryText: String(summaryText || '') }, { chatId: getActiveChatId() });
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

    const pushAndReply = async (msgObj, summaryText) => {
        grp.messages.push({ id: uid('qm'), author: userName, time: st.worldTime.time, ...msgObj });
        saveChatState(); rerender();
        await runGroupReply(summaryText);
    };

    mountChatComposer(body.querySelector('#ll-qq-composer'), {
        placeholder: `发消息…`, userName, allowTransfer: false, notify,
        onSendText: (txt) => pushAndReply({ text: txt }, txt),
        onSendSticker: (stk) => pushAndReply({ text: `[表情包:${stk.originCharacter}·${stk.caption}]` }, `发了${stk.originCharacter}的表情包(${stk.caption})`),
        onSendVoice: (v) => pushAndReply({ kind: 'voice', text: v.text, audioId: v.audioId, durationSec: v.durationSec }, `发了语音：「${v.text}」`),
        onSendAttachment: (att, txt) => pushAndReply({ imageThumb: att.thumbUrl || '', text: txt || `[${att.kind === 'image' ? '图片' : '文件'}:${att.name}]` }, txt || `发了${att.name}`),
    });
}
