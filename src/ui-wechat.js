/**
 * ST-LifeLink · 微信 APP 视图（私聊、分条连发与撤回、跨角色表情包、转账、朋友圈）
 */

import { escapeHtml, normalizeName, formatMoney, getSTContext, uid } from './utils.js';
import { getSettings, saveSettings } from './settings.js';
import {
    getChatState,
    saveChatState,
    appendChatMessage,
    adjustWallet,
    recordPendingStoryEvent,
    upsertContact,
} from './storage.js';
import { getBridgeCharacterAvatars, speakViaTts, stopTtsPlayback } from './bridge-client.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { tryDirectWriteMvuBalance } from './mvu-sync.js';
import { generateWeChatReply, generateMomentPost, generateMomentComment } from './wechat-engine.js';
import { mountAvatarEl, applyBubbleSkinToMessage, renderStickerDrawer, collectStickerFromMessage } from './ui-wechat-parts.js';
import { prepareAttachmentFromFile, extractImageFromClipboardEvent, formatFileSize } from './media-attach.js';
import { createVoiceRecorderSession } from './voice-input.js';

export function renderWeChatApp(root, { activePeerNorm, setActivePeer, subView, setSubView, rerender, notify }) {
    const st = getChatState();
    const s = getSettings();
    const ctx = getSTContext();
    const userName = ctx?.name1 || '我';
    const friends = st.contacts.filter((c) => c.status === 'friend' || c.status === 'blocked');
    const selected = friends.find((c) => c.norm === activePeerNorm) || friends[0] || null;
    if (selected && selected.norm !== activePeerNorm) setActivePeer(selected.norm);

    const view = subView === 'moments' ? 'moments' : 'chats';
    root.innerHTML = `
        <div class="ll-wc-wrap">
            <div class="ll-wc-side">
                <div class="ll-sub-tabs">
                    <button type="button" class="ll-stab ${view === 'chats' ? 'active' : ''}" data-v="chats">聊天</button>
                    <button type="button" class="ll-stab ${view === 'moments' ? 'active' : ''}" data-v="moments">朋友圈</button>
                    <button type="button" class="ll-stab-mini" id="ll-wc-skin" title="切换原生/美化气泡">${s.chatBubbleTheme === 'bubbleskin' ? '美化气泡' : '原生气泡'}</button>
                </div>
                <div class="ll-wc-list" id="ll-wc-list"></div>
            </div>
            <div class="ll-wc-main" id="ll-wc-main"></div>
        </div>
    `;

    root.querySelectorAll('.ll-stab').forEach((b) => { b.onclick = () => { setSubView(b.dataset.v); rerender(); }; });
    root.querySelector('#ll-wc-skin').onclick = () => {
        s.chatBubbleTheme = s.chatBubbleTheme === 'bubbleskin' ? 'native' : 'bubbleskin';
        saveSettings(); rerender();
    };

    const listEl = root.querySelector('#ll-wc-list');
    if (friends.length === 0) {
        listEl.innerHTML = '<div class="ll-empty-sm">暂无好友，前往通讯录添加或从正楼同步</div>';
    } else {
        friends.forEach((c) => {
            const msgs = st.chats[c.norm] || [];
            const last = msgs[msgs.length - 1];
            const unread = msgs.filter((m) => m.unread).length;
            const row = document.createElement('button');
            row.type = 'button';
            row.className = `ll-wc-peer ${selected?.norm === c.norm && view === 'chats' ? 'active' : ''}`;
            const preview = !last ? (c.relation || '点击发消息') : (last.kind === 'sticker' ? '[表情包]' : (last.kind === 'voice' ? '[语音]' : (last.kind === 'image' ? '[图片]' : (last.kind === 'file' ? '[文件]' : (last.kind === 'transfer' ? '[转账]' : (last.kind === 'recalled' ? '撤回了一条消息' : last.text))))));
            row.innerHTML = `
                <span class="ll-av"></span>
                <span class="ll-wc-pmeta">
                    <span class="ll-wc-pname">${escapeHtml(c.name)}${c.status === 'blocked' ? ' <em class="ll-tag-red">已拉黑</em>' : ''}</span>
                    <span class="ll-wc-plast">${escapeHtml(preview.slice(0, 22))}</span>
                </span>
                ${unread > 0 ? `<span class="ll-badge">${unread}</span>` : ''}
            `;
            mountAvatarEl(row.querySelector('.ll-av'), c.avatarRef || getBridgeCharacterAvatars(c.name).mainRef, c.name);
            row.onclick = () => {
                (st.chats[c.norm] || []).forEach((m) => { m.unread = false; });
                saveChatState();
                setSubView('chats');
                setActivePeer(c.norm);
                rerender();
            };
            listEl.appendChild(row);
        });
    }

    const mainEl = root.querySelector('#ll-wc-main');
    if (view === 'moments') {
        renderMomentsPane(mainEl, { friends, userName, rerender, notify });
        return;
    }
    if (!selected) {
        mainEl.innerHTML = '<div class="ll-empty">选择左侧好友开始聊天</div>';
        return;
    }
    renderChatPane(mainEl, { contact: selected, userName, rerender, notify });
}

function renderChatPane(mainEl, { contact, userName, rerender, notify }) {
    const st = getChatState();
    const msgs = st.chats[contact.norm] || [];
    const peerAvRef = contact.avatarRef || getBridgeCharacterAvatars(contact.name).mainRef;
    const userAvRef = getBridgeCharacterAvatars(userName, 'user').mainRef;

    mainEl.innerHTML = `
        <div class="ll-chat-head">
            <div class="ll-chat-title">
                <b>${escapeHtml(contact.name)}</b>
                <span class="ll-chat-sub" id="ll-typing-sub">${contact.status === 'blocked' ? '对方已拒收消息' : `好感 ${contact.affection ?? 50} · ${escapeHtml(contact.relation || '好友')}`}</span>
            </div>
            <button type="button" class="ll-btn-xs" id="ll-wc-transfer">转账</button>
        </div>
        <div class="ll-chat-feed" id="ll-chat-feed"></div>
        <div class="ll-att-preview" id="ll-att-preview" style="display:none;"></div>
        <div class="ll-rec-bar" id="ll-rec-bar" style="display:none;">
            <span class="ll-rec-dot"></span>
            <span class="ll-rec-txt" id="ll-rec-txt">正在聆听…</span>
            <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-rec-sendv">发语音条</button>
            <button type="button" class="ll-btn-xs" id="ll-rec-totxt">转文字</button>
            <button type="button" class="ll-btn-xs" id="ll-rec-cancel">取消</button>
        </div>
        <div class="ll-stk-drawer" id="ll-stk-drawer" style="display:none;"></div>
        <div class="ll-plus-drawer" id="ll-plus-drawer" style="display:none;">
            <button type="button" class="ll-plus-btn" id="ll-act-photo">相册</button>
            <button type="button" class="ll-plus-btn" id="ll-act-cam">拍照</button>
            <button type="button" class="ll-plus-btn" id="ll-act-file">文件</button>
            <button type="button" class="ll-plus-btn" id="ll-act-tx2">转账</button>
        </div>
        <div class="ll-chat-composer">
            <button type="button" class="ll-icon-act" id="ll-wc-mic-btn" title="语音输入 / 发语音条">🎤</button>
            <button type="button" class="ll-icon-act" id="ll-wc-stk-btn" title="情绪表情包">☺</button>
            <button type="button" class="ll-icon-act" id="ll-wc-plus-btn" title="发送图片、拍照或文件">＋</button>
            <input class="ll-input" id="ll-wc-input" placeholder="${contact.status === 'blocked' ? '对方已拉黑' : `给 ${contact.name} 发消息（支持粘贴截图）…`}" />
            <button type="button" class="ll-btn-pri" id="ll-wc-send">发送</button>
        </div>
    `;

    const feed = mainEl.querySelector('#ll-chat-feed');
    msgs.forEach((m) => {
        if (m.kind === 'recalled') {
            const sys = document.createElement('div');
            sys.className = 'll-msg-sys';
            sys.innerHTML = `<span>${m.sender === 'user' ? '你' : escapeHtml(contact.name)}撤回了一条消息</span>${m.originalText ? '<button type="button" class="ll-link-btn">查看原话</button>' : ''}`;
            const peek = sys.querySelector('.ll-link-btn');
            if (peek) peek.onclick = () => { peek.replaceWith(Object.assign(document.createElement('span'), { className: 'll-recalled-peek', textContent: `「${m.originalText}」` })); };
            feed.appendChild(sys);
            return;
        }
        const row = document.createElement('div');
        row.className = `ll-msg-row ${m.sender === 'user' ? 'is-me' : 'is-peer'}`;
        row.innerHTML = '<span class="ll-av ll-av-sm"></span><div class="ll-msg-box"></div>';
        mountAvatarEl(row.querySelector('.ll-av'), m.sender === 'user' ? userAvRef : peerAvRef, m.sender === 'user' ? userName : contact.name);
        const box = row.querySelector('.ll-msg-box');

        if (m.kind === 'sticker' && m.sticker) {
            box.className = 'll-msg-stk';
            box.innerHTML = `<span class="ll-stk-big"></span><div class="ll-stk-meta">${escapeHtml(m.sticker.caption || m.sticker.mood || '表情')}${m.sender !== 'user' ? ' · <button type="button" class="ll-link-btn">收藏</button>' : ''}</div>`;
            mountAvatarEl(box.querySelector('.ll-stk-big'), m.sticker.ref, (m.sticker.mood || '☺').slice(0, 1));
            const saveBtn = box.querySelector('.ll-link-btn');
            if (saveBtn) saveBtn.onclick = () => collectStickerFromMessage(m, contact.name, notify);
        } else if (m.kind === 'image') {
            box.className = 'll-msg-imgwrap';
            box.innerHTML = `${m.imageThumb ? `<img class="ll-msg-img" src="${escapeHtml(m.imageThumb)}" alt="图片" />` : '<div class="ll-msg-bbl">[图片]</div>'}${m.text ? `<div class="ll-msg-imgcap">${escapeHtml(m.text)}</div>` : ''}`;
        } else if (m.kind === 'file') {
            box.className = 'll-msg-file';
            box.innerHTML = `<div class="ll-file-name">📄 ${escapeHtml(m.file?.name || '文件')}</div><div class="ll-file-meta">${escapeHtml(formatFileSize(m.file?.size || 0))}${m.file?.readable ? ' · 已读取正文' : ''}${m.text ? ` · ${escapeHtml(m.text)}` : ''}</div>`;
        } else if (m.kind === 'voice') {
            const sec = m.durationSec || Math.max(2, Math.min(60, Math.round(String(m.text || '').length / 3.8)));
            box.className = 'll-msg-voice-wrap';
            box.innerHTML = `<button type="button" class="ll-msg-voice"><span>${sec}" )))</span><span class="ll-voice-st">点击播放</span></button><button type="button" class="ll-link-btn ll-voice-tr">转文字</button><div class="ll-voice-txt" style="display:none;">${escapeHtml(m.text || '（无转写文本）')}</div>`;
            const vbtn = box.querySelector('.ll-msg-voice');
            const vst = box.querySelector('.ll-voice-st');
            vbtn.onclick = () => {
                if (vbtn.classList.contains('is-playing')) { stopTtsPlayback(); vbtn.classList.remove('is-playing'); vst.textContent = '点击播放'; return; }
                speakViaTts({
                    name: m.sender === 'user' ? userName : contact.name,
                    gender: m.sender === 'user' ? 'unknown' : (contact.gender || 'unknown'),
                    text: m.text,
                    audioId: m.audioId || '',
                    onStart: () => { vbtn.classList.add('is-playing'); vst.textContent = '播放中…'; },
                    onEnd: () => { vbtn.classList.remove('is-playing'); vst.textContent = '点击播放'; },
                });
            };
            box.querySelector('.ll-voice-tr').onclick = (e) => {
                const tx = box.querySelector('.ll-voice-txt');
                const show = tx.style.display === 'none';
                tx.style.display = show ? 'block' : 'none';
                e.currentTarget.textContent = show ? '收起文字' : '转文字';
            };
        } else if (m.kind === 'transfer') {
            box.className = `ll-msg-tx is-${m.transferStatus || 'pending'}`;
            box.innerHTML = `<div class="ll-tx-amt">${escapeHtml(formatMoney(m.amount, st.wallet.currency))}</div><div class="ll-tx-note">${escapeHtml(m.text || '微信转账')} · ${m.transferStatus === 'accepted' ? '已收款' : (m.transferStatus === 'rejected' ? '已退回' : '待确认')}</div>`;
        } else {
            box.className = 'll-msg-bbl-wrap';
            const bbl = document.createElement('div');
            bbl.className = 'll-msg-bbl';
            bbl.textContent = m.text;
            applyBubbleSkinToMessage(bbl, m.sender === 'user' ? userName : contact.name, m.sender === 'user');
            const spk = document.createElement('button');
            spk.type = 'button';
            spk.className = 'll-msg-spk';
            spk.title = '朗读';
            spk.textContent = '🔊';
            spk.onclick = () => {
                if (spk.classList.contains('is-playing')) { stopTtsPlayback(); spk.classList.remove('is-playing'); return; }
                speakViaTts({
                    name: m.sender === 'user' ? userName : contact.name,
                    gender: m.sender === 'user' ? 'unknown' : (contact.gender || 'unknown'),
                    text: m.text,
                    onStart: () => spk.classList.add('is-playing'),
                    onEnd: () => spk.classList.remove('is-playing'),
                });
            };
            box.appendChild(bbl);
            box.appendChild(spk);
        }
        feed.appendChild(row);
    });
    feed.scrollTop = feed.scrollHeight;

    const triggerReply = async (userAction) => {
        if (contact.status === 'blocked') {
            appendChatMessage(contact.norm, { sender: 'system', kind: 'text', text: '消息已发出，但被对方拒收了。' });
            rerender(); return;
        }
        const sub = mainEl.querySelector('#ll-typing-sub');
        if (sub) sub.textContent = '对方正在输入…';
        try {
            const res = await generateWeChatReply(contact, userAction);
            if (res.affectionDelta) {
                upsertContact({ name: contact.name, affection: (contact.affection ?? 50) + res.affectionDelta });
            }
            if (userAction.kind === 'transfer' && userAction.msgId) {
                const target = (st.chats[contact.norm] || []).find((x) => x.id === userAction.msgId);
                if (target) target.transferStatus = res.transferDecision === 'reject' ? 'rejected' : 'accepted';
                if (res.transferDecision === 'reject') {
                    const back = adjustWallet(userAction.amount, `${contact.name}退回转账`, { peer: contact.name });
                    if (back.ok) tryDirectWriteMvuBalance(back.balance);
                }
                saveChatState();
            }
            if (res.behavior === 'block') {
                upsertContact({ name: contact.name, status: 'blocked' });
                recordPendingStoryEvent(`微信中与${contact.name}发生冲突，对方已将你拉黑。`, { type: 'wechat' });
                syncPromptInjectionToST(); rerender(); return;
            }
            if (res.behavior === 'ignore') {
                recordPendingStoryEvent(`你在微信给${contact.name}发了消息，但对方已读未回。`, { type: 'wechat' });
                syncPromptInjectionToST(); if (sub) sub.textContent = '已读未回'; return;
            }
            const peerAvs = getBridgeCharacterAvatars(contact.name).moodAvatars || [];
            const summaryLines = [];
            for (const item of res.messages) {
                await new Promise((r) => setTimeout(r, 420));
                if (item.kind === 'sticker') {
                    const hit = peerAvs.find((a) => a.moodName.includes(item.mood) || item.mood?.includes(a.moodName)) || peerAvs[0];
                    appendChatMessage(contact.norm, {
                        sender: 'npc', kind: 'sticker',
                        sticker: { ref: hit?.ref || peerAvRef, originCharacter: contact.name, mood: item.mood || hit?.moodName || '日常', caption: item.caption || item.mood || '' },
                    });
                    summaryLines.push(`[表情:${item.caption || item.mood}]`);
                } else if (item.kind === 'voice') {
                    appendChatMessage(contact.norm, { sender: 'npc', kind: 'voice', text: item.text });
                    summaryLines.push(`[语音:${item.text}]`);
                } else {
                    const sent = appendChatMessage(contact.norm, { sender: 'npc', kind: 'text', text: item.text });
                    summaryLines.push(item.text);
                    if (item.recall && sent) {
                        setTimeout(() => {
                            sent.originalText = sent.text;
                            sent.kind = 'recalled';
                            if (item.recallReplace) appendChatMessage(contact.norm, { sender: 'npc', kind: 'text', text: item.recallReplace });
                            saveChatState(); rerender();
                        }, 1900);
                    }
                }
                rerender();
            }
            recordPendingStoryEvent(`微信聊天(${contact.name})：你发了「${userAction.summary}」，对方回「${summaryLines.join(' / ').slice(0, 90)}」`, { type: 'wechat', mvuHint: userAction.mvuHint || '' });
            syncPromptInjectionToST();
        } catch (err) {
            notify(`回复失败：${err.message}`, 'error');
            rerender();
        }
    };

    let pendingAtt = null;
    const attPrev = mainEl.querySelector('#ll-att-preview');
    const renderAttPreview = () => {
        if (!pendingAtt) { attPrev.style.display = 'none'; attPrev.innerHTML = ''; return; }
        attPrev.style.display = 'flex';
        attPrev.innerHTML = pendingAtt.kind === 'image'
            ? `<img class="ll-att-thumb" src="${escapeHtml(pendingAtt.thumbUrl)}" alt="" /><div class="ll-row-main"><b>${escapeHtml(pendingAtt.name)}</b><small>${pendingAtt.width}×${pendingAtt.height} · 可直接附言或发送</small></div><button type="button" class="ll-btn-xs" id="ll-att-clear">移除</button>`
            : `<div class="ll-row-main"><b>📄 ${escapeHtml(pendingAtt.name)}</b><small>${escapeHtml(formatFileSize(pendingAtt.size))}${pendingAtt.readable ? ' · 模型可直接审阅内容' : ' · 二进制文件仅传元信息'}</small></div><button type="button" class="ll-btn-xs" id="ll-att-clear">移除</button>`;
        attPrev.querySelector('#ll-att-clear').onclick = () => { pendingAtt = null; renderAttPreview(); };
    };
    const stageFile = async (file) => {
        if (!file) return;
        try {
            pendingAtt = await prepareAttachmentFromFile(file);
            renderAttPreview();
        } catch (err) {
            notify(`读取附件失败：${err.message}`, 'error');
        }
    };

    const sendText = () => {
        const inp = mainEl.querySelector('#ll-wc-input');
        const txt = inp.value.trim();
        if (!txt && !pendingAtt) return;
        inp.value = '';
        if (pendingAtt) {
            const att = pendingAtt;
            pendingAtt = null;
            renderAttPreview();
            if (att.kind === 'image') {
                appendChatMessage(contact.norm, { sender: 'user', kind: 'image', imageThumb: att.thumbUrl, text: txt });
                rerender();
                triggerReply({ kind: 'image', text: txt, fileName: att.name, imageDataUrl: att.modelDataUrl, summary: `发送了图片(${att.name})${txt ? `：${txt.slice(0, 30)}` : ''}` });
            } else {
                appendChatMessage(contact.norm, { sender: 'user', kind: 'file', file: { name: att.name, size: att.size, readable: att.readable }, text: txt });
                rerender();
                triggerReply({ kind: 'file', text: txt, fileName: att.name, fileSize: formatFileSize(att.size), fileText: att.textContent || '', summary: `发送了文件(${att.name})${txt ? `：${txt.slice(0, 30)}` : ''}` });
            }
            return;
        }
        appendChatMessage(contact.norm, { sender: 'user', kind: 'text', text: txt });
        rerender();
        triggerReply({ kind: 'text', text: txt, summary: txt.slice(0, 40) });
    };
    const wcInput = mainEl.querySelector('#ll-wc-input');
    mainEl.querySelector('#ll-wc-send').onclick = sendText;
    wcInput.onkeydown = (e) => { if (e.key === 'Enter') sendText(); };
    wcInput.addEventListener('paste', (e) => {
        const imgFile = extractImageFromClipboardEvent(e);
        if (imgFile) { e.preventDefault(); stageFile(imgFile); }
    });

    // 🎤 双引擎语音输入：直接发真实语音条（存浏览器 IndexedDB）或转文字上屏
    const recBar = mainEl.querySelector('#ll-rec-bar');
    const recTxt = mainEl.querySelector('#ll-rec-txt');
    let recorder = null;
    mainEl.querySelector('#ll-wc-mic-btn').onclick = async () => {
        if (recorder?.isActive()) return;
        recBar.style.display = 'flex';
        recTxt.textContent = '正在聆听…（支持直接发语音条或转文字）';
        recorder = createVoiceRecorderSession({
            onTranscript: (t) => { recTxt.textContent = t || '正在聆听…'; },
            onError: (err) => notify(`语音识别提示：${err}`, 'error'),
        });
        try { await recorder.start(); } catch (err) { recBar.style.display = 'none'; notify(err.message, 'error'); }
    };
    const finishRec = async (sendAsVoice) => {
        if (!recorder) return;
        recTxt.textContent = '处理中…';
        const res = await recorder.stop();
        recorder = null;
        recBar.style.display = 'none';
        if (!res) return;
        let text = res.text;
        if (!text && sendAsVoice) {
            text = window.prompt('未识别到语音文字，可手动补充大意让对方听懂：', '') || '';
        }
        if (!sendAsVoice) {
            if (text) { wcInput.value = `${wcInput.value}${wcInput.value ? ' ' : ''}${text}`; wcInput.focus(); }
            return;
        }
        if (!text && !res.hasAudio) return;
        appendChatMessage(contact.norm, { sender: 'user', kind: 'voice', text, audioId: res.audioId, durationSec: res.durationSec });
        rerender();
        triggerReply({ kind: 'text', text: `[用户发来一条 ${res.durationSec} 秒语音条，内容：「${text || '（语音消息）'}」]`, summary: `发语音(${res.durationSec}")：${text.slice(0, 30)}` });
    };
    mainEl.querySelector('#ll-rec-sendv').onclick = () => finishRec(true);
    mainEl.querySelector('#ll-rec-totxt').onclick = () => finishRec(false);
    mainEl.querySelector('#ll-rec-cancel').onclick = async () => { if (recorder) { await recorder.stop(); recorder = null; } recBar.style.display = 'none'; };

    const drawer = mainEl.querySelector('#ll-stk-drawer');
    const plusDrawer = mainEl.querySelector('#ll-plus-drawer');
    mainEl.querySelector('#ll-wc-stk-btn').onclick = () => {
        plusDrawer.style.display = 'none';
        const show = drawer.style.display === 'none';
        drawer.style.display = show ? 'block' : 'none';
        if (show) {
            renderStickerDrawer(drawer, {
                peerContact: contact, userName,
                onPick: (stk) => {
                    drawer.style.display = 'none';
                    appendChatMessage(contact.norm, { sender: 'user', kind: 'sticker', sticker: stk });
                    rerender();
                    triggerReply({ kind: 'sticker', sticker: stk, summary: `发送了${stk.originCharacter}的表情包(${stk.caption})` });
                },
            });
        }
    };
    mainEl.querySelector('#ll-wc-plus-btn').onclick = () => {
        drawer.style.display = 'none';
        plusDrawer.style.display = plusDrawer.style.display === 'none' ? 'grid' : 'none';
    };
    const pickWithInput = (attrs) => {
        plusDrawer.style.display = 'none';
        const inp = document.createElement('input');
        inp.type = 'file';
        Object.entries(attrs).forEach(([k, v]) => { if (v) inp.setAttribute(k, v); });
        inp.onchange = () => { if (inp.files?.[0]) stageFile(inp.files[0]); };
        inp.click();
    };
    mainEl.querySelector('#ll-act-photo').onclick = () => pickWithInput({ accept: 'image/*' });
    mainEl.querySelector('#ll-act-cam').onclick = () => pickWithInput({ accept: 'image/*', capture: 'environment' });
    mainEl.querySelector('#ll-act-file').onclick = () => pickWithInput({ accept: '*/*' });

    const openTransfer = () => {
        plusDrawer.style.display = 'none';
        const raw = window.prompt(`向 ${contact.name} 转账金额（当前余额 ${formatMoney(st.wallet.balance, st.wallet.currency)}）：`, '100');
        const amt = Number(raw);
        if (!Number.isFinite(amt) || amt <= 0) return;
        const paid = adjustWallet(-amt, `微信转账给${contact.name}`, { peer: contact.name });
        if (!paid.ok) { notify(paid.error, 'error'); return; }
        tryDirectWriteMvuBalance(paid.balance);
        const msg = appendChatMessage(contact.norm, { sender: 'user', kind: 'transfer', amount: amt, text: '微信转账', transferStatus: 'pending' });
        rerender();
        triggerReply({ kind: 'transfer', amount: amt, text: '微信转账', msgId: msg.id, summary: `转账 ${formatMoney(amt, st.wallet.currency)}`, mvuHint: `零钱减少 ${formatMoney(amt, st.wallet.currency)}（微信转账给${contact.name}）` });
    };
    mainEl.querySelector('#ll-wc-transfer').onclick = openTransfer;
    mainEl.querySelector('#ll-act-tx2').onclick = openTransfer;
}

function renderMomentsPane(mainEl, { friends, userName, rerender, notify }) {
    const st = getChatState();
    mainEl.innerHTML = `
        <div class="ll-chat-head">
            <b>朋友圈</b>
            <div style="display:flex; gap:6px;">
                <button type="button" class="ll-btn-xs" id="ll-mom-gen">刷新动态</button>
                <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-mom-post">发动态</button>
            </div>
        </div>
        <div class="ll-mom-feed" id="ll-mom-feed"></div>
    `;
    const feed = mainEl.querySelector('#ll-mom-feed');
    if (st.moments.length === 0) {
        feed.innerHTML = '<div class="ll-empty-sm">暂无朋友圈动态，点右上角刷新或发一条</div>';
    } else {
        st.moments.forEach((m) => {
            const card = document.createElement('div');
            card.className = 'll-mom-card';
            const liked = (m.likes || []).includes(userName);
            card.innerHTML = `
                <div class="ll-mom-top"><b>${escapeHtml(m.author)}</b><span>${escapeHtml(m.time || '')}</span></div>
                <div class="ll-mom-txt">${escapeHtml(m.text)}</div>
                <div class="ll-mom-acts">
                    <button type="button" class="ll-btn-xs" data-act="like">${liked ? '已赞' : '赞'} (${(m.likes || []).length})</button>
                    <button type="button" class="ll-btn-xs" data-act="cmt">评论</button>
                </div>
                ${(m.comments || []).length > 0 ? `<div class="ll-mom-cmts">${m.comments.map((c) => `<div><b>${escapeHtml(c.author)}</b>：${escapeHtml(c.text)}</div>`).join('')}</div>` : ''}
            `;
            card.querySelector('[data-act="like"]').onclick = () => {
                m.likes = m.likes || [];
                const i = m.likes.indexOf(userName);
                if (i >= 0) m.likes.splice(i, 1); else m.likes.push(userName);
                saveChatState(); rerender();
            };
            card.querySelector('[data-act="cmt"]').onclick = async () => {
                const txt = window.prompt(`评论 ${m.author} 的朋友圈：`, '');
                if (!txt || !txt.trim()) return;
                m.comments = m.comments || [];
                m.comments.push({ author: userName, text: txt.trim() });
                saveChatState(); rerender();
                const peer = friends.find((f) => f.norm === m.norm);
                if (peer) {
                    try {
                        const rep = await generateMomentComment(peer, m.text, txt.trim());
                        m.comments.push({ author: peer.name, text: rep });
                        saveChatState(); rerender();
                    } catch { /* ignore */ }
                }
            };
            feed.appendChild(card);
        });
    }
    mainEl.querySelector('#ll-mom-post').onclick = () => {
        const txt = window.prompt('发布一条朋友圈：', '');
        if (!txt || !txt.trim()) return;
        st.moments.unshift({ id: uid('mom'), author: userName, norm: normalizeName(userName), text: txt.trim(), time: st.worldTime.time, likes: [], comments: [] });
        recordPendingStoryEvent(`你在朋友圈发了一条动态：「${txt.trim().slice(0, 60)}」`, { type: 'moments' });
        saveChatState(); syncPromptInjectionToST(); rerender();
    };
    mainEl.querySelector('#ll-mom-gen').onclick = async (e) => {
        if (friends.length === 0) { notify('请先添加好友'); return; }
        const btn = e.currentTarget; btn.disabled = true; btn.textContent = '生成中…';
        try {
            const pick = friends[Math.floor(Math.random() * friends.length)];
            const post = await generateMomentPost(pick);
            st.moments.unshift({ id: uid('mom'), author: pick.name, norm: pick.norm, text: post.text, mood: post.mood, time: st.worldTime.time, likes: [], comments: [] });
            saveChatState(); rerender();
        } catch (err) {
            notify(`生成失败：${err.message}`, 'error');
        } finally {
            btn.disabled = false; btn.textContent = '刷新动态';
        }
    };
}
