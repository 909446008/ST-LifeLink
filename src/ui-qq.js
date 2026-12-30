/**
 * ST-LifeLink · QQ APP（群聊多角色互动、好友分组与戳一戳、QQ 空间说说）
 */

import { escapeHtml, getSTContext, uid } from './utils.js';
import { getChatState, saveChatState, recordPendingStoryEvent } from './storage.js';
import { getBridgeCharacterAvatars } from './bridge-client.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { generateQqGroupReplies } from './community-engine.js';
import { generateMomentPost } from './wechat-engine.js';
import { mountAvatarEl, applyBubbleSkinToMessage } from './ui-wechat-parts.js';

let qqTab = 'group'; // group | friends | qzone

export function renderQqApp(root, { rerender, openWeChatWith, notify }) {
    const st = getChatState();
    const ctx = getSTContext();
    const userName = ctx?.name1 || '我';
    const friends = st.contacts.filter((c) => c.status === 'friend');
    const grp = st.qqGroups[0] || { id: 'grp_main', name: '深夜摸鱼群', members: [], messages: [] };

    root.innerHTML = `
        <div class="ll-pane" style="padding:0; gap:0; overflow:hidden;">
            <div class="ll-chat-head">
                <div class="ll-sub-tabs" style="border:none; padding:0;">
                    <button type="button" class="ll-stab ${qqTab === 'group' ? 'active' : ''}" data-qt="group">群聊</button>
                    <button type="button" class="ll-stab ${qqTab === 'friends' ? 'active' : ''}" data-qt="friends">分组</button>
                    <button type="button" class="ll-stab ${qqTab === 'qzone' ? 'active' : ''}" data-qt="qzone">空间</button>
                </div>
                <span class="ll-chip">QQ 在线</span>
            </div>
            <div id="ll-qq-body" style="flex:1 1 auto; min-height:0; display:flex; flex-direction:column; overflow:hidden;"></div>
        </div>
    `;
    root.querySelectorAll('[data-qt]').forEach((b) => { b.onclick = () => { qqTab = b.dataset.qt; rerender(); }; });
    const body = root.querySelector('#ll-qq-body');

    if (qqTab === 'friends') {
        body.innerHTML = '<div class="ll-pane"><div class="ll-sec-title">特别关心（好感 ≥ 70）</div><div class="ll-list" id="ll-qq-top"></div><div class="ll-sec-title">我的好友</div><div class="ll-list" id="ll-qq-all"></div></div>';
        const topEl = body.querySelector('#ll-qq-top');
        const allEl = body.querySelector('#ll-qq-all');
        const renderRow = (c, box) => {
            const row = document.createElement('div');
            row.className = 'll-card-row';
            row.innerHTML = `<span class="ll-av"></span><div class="ll-row-main"><b>${escapeHtml(c.name)}</b><small>在线 · ${escapeHtml(c.relation || '好友')}</small></div><div class="ll-row-acts"><button type="button" class="ll-btn-xs" data-a="poke">戳一戳</button><button type="button" class="ll-btn-xs ll-btn-pri" data-a="dm">私聊</button></div>`;
            mountAvatarEl(row.querySelector('.ll-av'), c.avatarRef || getBridgeCharacterAvatars(c.name).mainRef, c.name);
            row.querySelector('[data-a="poke"]').onclick = () => {
                grp.messages.push({ id: uid('qm'), author: '系统', text: `你戳了戳「${c.name}」的头像`, time: st.worldTime.time, isSys: true });
                recordPendingStoryEvent(`你在 QQ 上戳了戳 ${c.name}`, { type: 'qq' });
                saveChatState(); syncPromptInjectionToST(); notify(`你戳了戳 ${c.name}`);
            };
            row.querySelector('[data-a="dm"]').onclick = () => openWeChatWith(c.norm);
            box.appendChild(row);
        };
        const tops = friends.filter((c) => (c.affection ?? 50) >= 70);
        const rest = friends.filter((c) => (c.affection ?? 50) < 70);
        if (tops.length === 0) topEl.innerHTML = '<div class="ll-empty-sm">暂无特别关心好友</div>';
        else tops.forEach((c) => renderRow(c, topEl));
        if (rest.length === 0) allEl.innerHTML = '<div class="ll-empty-sm">暂无更多好友</div>';
        else rest.forEach((c) => renderRow(c, allEl));
        return;
    }

    if (qqTab === 'qzone') {
        body.innerHTML = `
            <div class="ll-pane">
                <div class="ll-pane-head"><b>QQ 空间说说</b><div style="display:flex; gap:6px;"><button type="button" class="ll-btn-xs" id="ll-qz-gen">刷新说说</button><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-qz-post">发说说</button></div></div>
                <div class="ll-list" id="ll-qz-list"></div>
            </div>
        `;
        const box = body.querySelector('#ll-qz-list');
        if (st.qzone.length === 0) box.innerHTML = '<div class="ll-empty-sm">空间很安静，点右上角刷新或发一条说说</div>';
        else st.qzone.forEach((q) => {
            const c = document.createElement('div');
            c.className = 'll-mom-card';
            c.innerHTML = `<div class="ll-mom-top"><b>${escapeHtml(q.author)}</b><span>${escapeHtml(q.time || '')}</span></div><div class="ll-mom-txt">${escapeHtml(q.text)}</div><div class="ll-mom-acts"><button type="button" class="ll-btn-xs" data-a="lk">赞 (${(q.likes || []).length})</button></div>`;
            c.querySelector('[data-a="lk"]').onclick = () => { q.likes = q.likes || []; if (!q.likes.includes(userName)) q.likes.push(userName); saveChatState(); rerender(); };
            box.appendChild(c);
        });
        body.querySelector('#ll-qz-post').onclick = () => {
            const txt = window.prompt('发一条 QQ 空间说说：', '');
            if (!txt?.trim()) return;
            st.qzone.unshift({ id: uid('qz'), author: userName, text: txt.trim(), time: st.worldTime.time, likes: [] });
            recordPendingStoryEvent(`你在 QQ 空间发了说说：「${txt.trim().slice(0, 60)}」`, { type: 'qq' });
            saveChatState(); syncPromptInjectionToST(); rerender();
        };
        body.querySelector('#ll-qz-gen').onclick = async (e) => {
            if (friends.length === 0) { notify('请先添加好友'); return; }
            const btn = e.currentTarget; btn.disabled = true; btn.textContent = '刷新中…';
            try {
                const pick = friends[Math.floor(Math.random() * friends.length)];
                const post = await generateMomentPost(pick);
                st.qzone.unshift({ id: uid('qz'), author: pick.name, text: post.text, time: st.worldTime.time, likes: [] });
                saveChatState(); rerender();
            } catch (err) { notify(`刷新失败：${err.message}`, 'error'); }
            finally { btn.disabled = false; btn.textContent = '刷新说说'; }
        };
        return;
    }

    // 默认：QQ 群聊
    body.innerHTML = `
        <div class="ll-chat-feed" id="ll-qq-feed"></div>
        <div class="ll-chat-composer">
            <input class="ll-input" id="ll-qq-in" placeholder="在「${escapeHtml(grp.name)}」发言…" />
            <button type="button" class="ll-btn-pri" id="ll-qq-send">发送</button>
        </div>
    `;
    const feed = body.querySelector('#ll-qq-feed');
    if (grp.messages.length === 0) {
        feed.innerHTML = `<div class="ll-empty-sm">「${escapeHtml(grp.name)}」已就绪，发一句话拉大家出来水群</div>`;
    } else {
        grp.messages.forEach((m) => {
            if (m.isSys) { feed.appendChild(Object.assign(document.createElement('div'), { className: 'll-msg-sys', textContent: m.text })); return; }
            const isMe = m.author === userName;
            const row = document.createElement('div');
            row.className = `ll-msg-row ${isMe ? 'is-me' : 'is-peer'}`;
            row.innerHTML = `<span class="ll-av ll-av-sm"></span><div style="display:flex; flex-direction:column; gap:2px;"><small class="ll-muted" style="${isMe ? 'text-align:right;' : ''}">${escapeHtml(m.author)}</small><div class="ll-msg-bbl"></div></div>`;
            mountAvatarEl(row.querySelector('.ll-av'), getBridgeCharacterAvatars(m.author, isMe ? 'user' : 'character').mainRef, m.author);
            const bbl = row.querySelector('.ll-msg-bbl');
            bbl.textContent = m.text;
            applyBubbleSkinToMessage(bbl, m.author, isMe);
            feed.appendChild(row);
        });
        feed.scrollTop = feed.scrollHeight;
    }
    const sendGrp = async () => {
        const inp = body.querySelector('#ll-qq-in');
        const txt = inp.value.trim();
        if (!txt) return;
        inp.value = '';
        grp.messages.push({ id: uid('qm'), author: userName, text: txt, time: st.worldTime.time });
        saveChatState(); rerender();
        try {
            const reps = await generateQqGroupReplies(grp, txt);
            for (const r of reps) {
                await new Promise((res) => setTimeout(res, 380));
                grp.messages.push({ id: uid('qm'), author: r.author, text: r.text, time: st.worldTime.time });
                saveChatState(); rerender();
            }
            if (reps.length > 0) {
                recordPendingStoryEvent(`QQ群(${grp.name})：你发「${txt.slice(0, 35)}」，${reps.map((r) => `${r.author}回「${r.text.slice(0, 28)}」`).join('；')}`, { type: 'qq' });
                syncPromptInjectionToST();
            }
        } catch (err) { notify(`群聊回复失败：${err.message}`, 'error'); }
    };
    body.querySelector('#ll-qq-send').onclick = sendGrp;
    body.querySelector('#ll-qq-in').onkeydown = (e) => { if (e.key === 'Enter') sendGrp(); };
}
