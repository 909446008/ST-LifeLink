/**
 * ST-LifeLink · 微信 APP v2.1（手机真两级页面 + 平板/电脑双栏 + 朋友圈封面配图 + 内置轻表单）
 */

import { escapeHtml, normalizeName, formatMoney, getSTContext, getActiveChatId, uid, isMobileViewport, detectRealDeviceType } from './utils.js';
import { getSettings, saveSettings } from './settings.js';
import { getChatState, saveChatState, appendChatMessage, adjustWallet, recordPendingStoryEvent, upsertContact, registerSessionResetHook } from './storage.js';
import { getBridgeCharacterAvatars, speakViaTts, enqueueViaTts, stopTtsPlayback } from './bridge-client.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { tryDirectWriteMvuBalance } from './mvu-sync.js';
import { generateWeChatReply, generateMomentPost, generateMomentComment } from './wechat-engine.js';
import { synthesizeVoiceForMessage } from './app-registry.js';
import { mountAvatarEl, applyBubbleSkinToMessage, collectStickerFromMessage } from './ui-wechat-parts.js';
import { mountChatComposer } from './ui-chat-composer.js';
import { openFormDialog, openImageLightbox } from './ui-dialog.js';
import { svgIcon } from './ui-icons.js';
import { placeShopOrder } from './commerce-engine.js';
import { setCommerceSubView } from './ui-commerce.js';
import { openAppByName } from './app-registry.js';
import { expireOverduePayRequests, formatPayRemaining, cancelPayRequest, runPayRequestDecision } from './share-to-wechat.js';
import { enqueueSceneImage, resolveMediaRef } from './media-store.js';
import { formatFileSize } from './media-attach.js';

// 单栏聊天展开态按实例隔离，避免手机 / 平板分屏 / 桌面窗口共用同一状态互相串台
const mobileChatOpenByInstance = new Map();
let payCountdownTimer = null;
export function disposeWeChatTimers() {
    if (payCountdownTimer) { clearInterval(payCountdownTimer); payCountdownTimer = null; }
}
registerSessionResetHook(() => { mobileChatOpenByInstance.clear(); disposeWeChatTimers(); });

function isPhoneLayout(root) {
    if (isMobileViewport()) return true;
    const s = getSettings();
    if (s.lockDeviceMode) return detectRealDeviceType() === 'phone';
    if ((s.shellMode || 'auto') === 'phone') return true;
    if (root?.closest?.('.ll-ipad-split')) return true;
    if (root?.closest?.('.ll-mac-win[data-size="mini"]')) return true;
    return false;
}

export function renderWeChatApp(root, { activePeerNorm, setActivePeer, subView, setSubView, rerender, notify, wechatInstanceKey = 'phone' }) {
    disposeWeChatTimers();
    const chatOpen = () => Boolean(mobileChatOpenByInstance.get(wechatInstanceKey));
    const setChatOpen = (v) => mobileChatOpenByInstance.set(wechatInstanceKey, v);
    const st = getChatState();
    expireOverduePayRequests(st);
    const s = getSettings();
    const userName = getSTContext()?.name1 || '我';
    const friends = st.contacts.filter((c) => c.status === 'friend' || c.status === 'blocked');
    const selected = friends.find((c) => c.norm === activePeerNorm) || friends[0] || null;
    if (selected && selected.norm !== activePeerNorm) setActivePeer(selected.norm);

    const view = subView === 'moments' ? 'moments' : 'chats';
    const phoneMode = isPhoneLayout(root);
    const showList = !phoneMode || (view === 'chats' && !chatOpen());
    const showMain = !phoneMode || view === 'moments' || (view === 'chats' && chatOpen());

    root.innerHTML = `
        <div class="ll-wc-wrap ${phoneMode ? 'is-phone-stack' : ''}">
            ${showList ? `
                <div class="ll-wc-side">
                    <div class="ll-sub-tabs">
                        <button type="button" class="ll-stab ${view === 'chats' ? 'active' : ''}" data-v="chats">聊天</button>
                        <button type="button" class="ll-stab ${view === 'moments' ? 'active' : ''}" data-v="moments">朋友圈</button>
                        <button type="button" class="ll-stab-mini" id="ll-wc-skin">${s.chatBubbleTheme === 'bubbleskin' ? '气泡皮肤' : '原生气泡'}</button>
                    </div>
                    <div class="ll-wc-list" id="ll-wc-list"></div>
                </div>
            ` : ''}
            ${showMain ? '<div class="ll-wc-main" id="ll-wc-main"></div>' : ''}
        </div>
    `;

    root.querySelectorAll('.ll-stab').forEach((b) => { b.onclick = () => { setSubView(b.dataset.v); setChatOpen(false); rerender(); }; });
    const skinBtn = root.querySelector('#ll-wc-skin');
    if (skinBtn) skinBtn.onclick = () => { s.chatBubbleTheme = s.chatBubbleTheme === 'bubbleskin' ? 'native' : 'bubbleskin'; saveSettings(); rerender(); };

    const listEl = root.querySelector('#ll-wc-list');
    if (listEl) {
        if (friends.length === 0) listEl.innerHTML = '<div class="ll-empty-sm">暂无好友</div>';
        else friends.forEach((c) => {
            const msgs = st.chats[c.norm] || [];
            const last = msgs[msgs.length - 1];
            const unread = msgs.filter((m) => m.unread).length;
            const row = document.createElement('button');
            row.type = 'button';
            row.title = c.name;
            row.className = `ll-wc-peer ${selected?.norm === c.norm && view === 'chats' && !phoneMode ? 'active' : ''}`;
            const prev = !last
                ? (c.relation || '点击发消息')
                : (last.kind === 'sticker' ? '[表情包]'
                    : (last.kind === 'voice' ? '[语音]'
                        : (last.kind === 'image' ? '[图片]'
                            : (last.kind === 'file' ? '[文件]'
                                : (last.kind === 'transfer' ? '[转账]'
                                    : (last.kind === 'pay_request' ? `[好友代付] ${last.card?.title || ''}`
                                        : (last.kind === 'share_card' ? `[分享] ${last.card?.title || ''}`
                                            : (last.kind === 'recalled' ? '撤回了一条消息' : last.text))))))));
            row.innerHTML = `<span class="ll-av"></span><span class="ll-wc-pmeta"><span class="ll-wc-pname">${escapeHtml(c.name)}${c.status === 'blocked' ? ' <em class="ll-tag-red">已拉黑</em>' : ''}</span><span class="ll-wc-plast">${escapeHtml(prev.slice(0, 24))}</span></span>${unread > 0 ? `<span class="ll-badge">${unread}</span>` : ''}`;
            mountAvatarEl(row.querySelector('.ll-av'), c.avatarRef || getBridgeCharacterAvatars(c.name).mainRef, c.name);
            row.onclick = () => {
                (st.chats[c.norm] || []).forEach((m) => { m.unread = false; });
                saveChatState(); setSubView('chats'); setActivePeer(c.norm); setChatOpen(true); rerender();
            };
            listEl.appendChild(row);
        });
    }

    const mainEl = root.querySelector('#ll-wc-main');
    if (!mainEl) return;
    if (view === 'moments') { renderMomentsPane(mainEl, { friends, userName, phoneMode, setSubView, rerender, notify }); return; }
    if (!selected) { mainEl.innerHTML = '<div class="ll-empty">选择好友开始聊天</div>'; return; }
    renderChatPane(mainEl, { contact: selected, userName, phoneMode, rerender, notify, onBack: () => setChatOpen(false) });
}

function renderChatPane(mainEl, { contact, userName, phoneMode, rerender, notify, onBack }) {
    const st = getChatState();
    const msgs = st.chats[contact.norm] || [];
    const peerAvRef = contact.avatarRef || getBridgeCharacterAvatars(contact.name).mainRef;
    const userAvRef = getBridgeCharacterAvatars(userName, 'user').mainRef;

    mainEl.innerHTML = `
        <div class="ll-chat-head">
            <div style="display:flex; align-items:center; gap:8px; min-width:0;">
                ${phoneMode ? `<button type="button" class="ll-btn-xs" id="ll-wc-back" style="display:inline-flex;align-items:center;gap:2px;">${svgIcon('chevLeft', 14)}聊天</button>` : ''}
                <div class="ll-chat-title">
                    <b>${escapeHtml(contact.name)}</b>
                    <span class="ll-chat-sub" id="ll-typing-sub">${contact.status === 'blocked' ? '对方已拒收消息' : `好感 ${contact.affection ?? 50} · ${escapeHtml(contact.relation || '好友')}`}</span>
                </div>
            </div>
            <button type="button" class="ll-btn-xs" id="ll-wc-transfer">转账</button>
        </div>
        <div class="ll-chat-feed" id="ll-chat-feed"></div>
        <div id="ll-wc-composer-slot"></div>
    `;
    const backBtn = mainEl.querySelector('#ll-wc-back');
    if (backBtn) backBtn.onclick = () => { onBack?.(); rerender(); };

    const feed = mainEl.querySelector('#ll-chat-feed');
    msgs.forEach((m) => {
        if (m.kind === 'recalled') {
            const sys = document.createElement('div'); sys.className = 'll-msg-sys';
            sys.innerHTML = `<span>${m.sender === 'user' ? '你' : escapeHtml(contact.name)}撤回了一条消息</span>${m.originalText ? '<button type="button" class="ll-link-btn">查看原话</button>' : ''}`;
            const pk = sys.querySelector('.ll-link-btn');
            if (pk) pk.onclick = () => pk.replaceWith(Object.assign(document.createElement('span'), { className: 'll-recalled-peek', textContent: m.originalText }));
            feed.appendChild(sys); return;
        }
        const row = document.createElement('div');
        row.className = `ll-msg-row ${m.sender === 'user' ? 'is-me' : 'is-peer'}`;
        row.innerHTML = '<span class="ll-av ll-av-sm"></span><div class="ll-msg-box"></div>';
        mountAvatarEl(row.querySelector('.ll-av'), m.sender === 'user' ? userAvRef : peerAvRef, m.sender === 'user' ? userName : contact.name);
        const box = row.querySelector('.ll-msg-box');

        if (m.kind === 'sticker' && m.sticker) {
            box.className = 'll-msg-stk';
            box.innerHTML = `<span class="ll-stk-big"></span><div class="ll-stk-meta">${escapeHtml(m.sticker.caption || m.sticker.mood || '表情')}${m.sender !== 'user' ? ' · <button type="button" class="ll-link-btn">收藏</button>' : ''}</div>`;
            mountAvatarEl(box.querySelector('.ll-stk-big'), m.sticker.ref, (m.sticker.mood || '表').slice(0, 1));
            const sb = box.querySelector('.ll-link-btn'); if (sb) sb.onclick = () => collectStickerFromMessage(m, contact.name, notify);
        } else if (m.kind === 'image') {
            box.className = 'll-msg-imgwrap';
            box.innerHTML = `${m.imageThumb ? `<img class="ll-msg-img" src="${escapeHtml(m.imageThumb)}" alt="图片" />` : '<div class="ll-msg-bbl">[图片]</div>'}${m.text ? `<div class="ll-msg-imgcap">${escapeHtml(m.text)}</div>` : ''}`;
            const im = box.querySelector('.ll-msg-img'); if (im) im.onclick = () => openImageLightbox(m.imageThumb, '聊天图片');
        } else if (m.kind === 'file') {
            box.className = 'll-msg-file';
            box.innerHTML = `<div class="ll-file-name">${svgIcon('file', 14)} ${escapeHtml(m.file?.name || '文件')}</div><div class="ll-file-meta">${escapeHtml(formatFileSize(m.file?.size || 0))}${m.file?.readable ? ' · 已直读内容' : ''}${m.text ? ` · ${escapeHtml(m.text)}` : ''}</div>`;
        } else if (m.kind === 'voice') {
            const sec = m.durationSec || Math.max(2, Math.min(60, Math.round(String(m.text || '').length / 3.8)));
            box.className = 'll-msg-voice-wrap';
            box.innerHTML = `<button type="button" class="ll-msg-voice"><span>${svgIcon('speaker', 14)} ${sec}"</span><span class="ll-voice-st">播放</span></button><button type="button" class="ll-link-btn ll-voice-tr">转文字</button><div class="ll-voice-txt" style="display:none;">${escapeHtml(m.text || '（语音消息）')}</div>`;
            const vbtn = box.querySelector('.ll-msg-voice'), vst = box.querySelector('.ll-voice-st');
            vbtn.onclick = () => {
                if (vbtn.classList.contains('is-playing')) { stopTtsPlayback(); vbtn.classList.remove('is-playing'); vst.textContent = '播放'; return; }
                speakViaTts({
                    name: m.sender === 'user' ? userName : contact.name, gender: m.sender === 'user' ? 'unknown' : (contact.gender || 'unknown'),
                    text: m.text, audioId: m.audioId || '',
                    onStart: () => { vbtn.classList.add('is-playing'); vst.textContent = '播放中'; },
                    onEnd: () => { vbtn.classList.remove('is-playing'); vst.textContent = '播放'; },
                    onError: (err) => notify(`播报失败：${err.message}`, 'error'),
                });
            };
            box.querySelector('.ll-voice-tr').onclick = (e) => {
                const tx = box.querySelector('.ll-voice-txt'); const show = tx.style.display === 'none';
                tx.style.display = show ? 'block' : 'none'; e.currentTarget.textContent = show ? '收起' : '转文字';
            };
        } else if (m.kind === 'transfer') {
            box.className = `ll-msg-tx is-${m.transferStatus || 'pending'}`;
            box.innerHTML = `<div class="ll-tx-amt">${escapeHtml(formatMoney(m.amount, st.wallet.currency))}</div><div class="ll-tx-note">${escapeHtml(m.text || '微信转账')} · ${m.transferStatus === 'accepted' ? '已收款' : (m.transferStatus === 'rejected' ? '已退回' : '待确认')}</div>`;
        } else if (m.kind === 'pay_request' && m.card) {
            const c = m.card;
            if (c.payStatus === 'pending' && Number(c.expiresAt) > 0 && Date.now() >= Number(c.expiresAt)) {
                c.payStatus = 'expired'; c.endedAt = Date.now(); saveChatState();
            }
            const pst = c.payStatus || 'pending';
            const remText = pst === 'pending' ? formatPayRemaining(c.expiresAt) : '';
            const stMap = {
                pending: { cls: 'is-pending', badge: '等待对方付款', foot: remText ? `有效期内 · ${remText}` : '代付请求已发出' },
                paid: { cls: 'is-paid', badge: '已代付', foot: `${escapeHtml(c.paidBy || contact.name)} 已为你付款` },
                refused: { cls: 'is-refused', badge: '未代付', foot: '对方婉拒了本次代付' },
                self_paid: { cls: 'is-paid', badge: '已自付', foot: '已由本人余额完成支付' },
                cancelled: { cls: 'is-cancelled', badge: '已取消', foot: '你已主动取消本次代付' },
                expired: { cls: 'is-expired', badge: '已过期', foot: '超出有效期已自动取消' },
                failed: { cls: 'is-failed', badge: '暂未送达', foot: c.errorMsg ? `对方暂未回应` : '对方暂未回应' },
            }[pst] || { cls: 'is-pending', badge: '待付款', foot: '' };
            const canSelfPay = ['refused', 'cancelled', 'expired', 'failed'].includes(pst);
            box.className = `ll-pay-card ${stMap.cls}`;
            box.innerHTML = `
                <div class="ll-pay-top">
                    <span class="ll-pay-tag">${escapeHtml(c.sourceLabel || '商品代付')}</span>
                    <span class="ll-pay-st">${stMap.badge}</span>
                </div>
                <div class="ll-pay-title">${escapeHtml(c.title)}</div>
                <div class="ll-pay-price">${escapeHtml(formatMoney(c.price, st.wallet.currency))}</div>
                ${c.note ? `<div class="ll-pay-note">“${escapeHtml(c.note)}”</div>` : ''}
                <div class="ll-pay-foot">
                    <span class="ll-pay-foot-txt" ${pst === 'pending' && Number(c.expiresAt) > 0 ? `data-pay-exp="${Number(c.expiresAt)}"` : ''}>${stMap.foot}</span>
                    <div class="ll-pay-acts">
                        ${pst === 'pending' ? '<button type="button" class="ll-pay-act is-ghost" data-pa="cancel">取消代付</button>' : ''}
                        ${pst === 'failed' ? '<button type="button" class="ll-pay-act" data-pa="retry">重试</button><button type="button" class="ll-pay-act is-ghost" data-pa="cancel">取消</button>' : ''}
                        ${(pst === 'paid' || pst === 'self_paid') ? '<button type="button" class="ll-pay-act" data-pa="view">看物流 ›</button>' : ''}
                        ${canSelfPay ? '<button type="button" class="ll-pay-act" data-pa="self">自己支付</button>' : ''}
                    </div>
                </div>
            `;
            const viewBtn = box.querySelector('[data-pa="view"]');
            if (viewBtn) viewBtn.onclick = () => {
                const appId = c.source === 'xianyu' ? 'xianyu' : 'taobao';
                setCommerceSubView(appId, appId === 'xianyu' ? 'bought' : 'orders');
                openAppByName(appId);
            };
            const cancelBtn = box.querySelector('[data-pa="cancel"]');
            if (cancelBtn) cancelBtn.onclick = () => {
                cancelPayRequest(contact.norm, m.id, { chatId: getActiveChatId(), notify, rerender });
            };
            const retryBtn = box.querySelector('[data-pa="retry"]');
            if (retryBtn) retryBtn.onclick = () => {
                retryBtn.disabled = true; retryBtn.textContent = '…';
                runPayRequestDecision({ chatId: getActiveChatId(), peerNorm: contact.norm, msgId: m.id, rerender, notify });
            };
            const selfBtn = box.querySelector('[data-pa="self"]');
            if (selfBtn) selfBtn.onclick = () => {
                if (['paid', 'self_paid'].includes(c.payStatus)) return;
                if (!st.wallet.initialized && (Number(st.wallet.balance) || 0) < (Number(c.price) || 0)) {
                    notify('余额不足，请先前往钱包初始化或记账', 'error');
                    return;
                }
                try {
                    const ord = placeShopOrder({ platform: c.source === 'xianyu' ? 'xianyu' : 'taobao', item: c.item || { title: c.title, shop: c.shop, price: c.price, desc: c.desc }, dealPrice: c.price });
                    c.payStatus = 'self_paid'; c.orderId = ord.id; c.endedAt = Date.now();
                    saveChatState(); notify('已完成支付'); rerender();
                } catch (err) { notify(err.message, 'error'); }
            };
        } else if (m.kind === 'share_card' && m.card) {
            const c = m.card;
            box.className = `ll-share-card src-${escapeHtml(c.source || 'taobao')}`;
            box.innerHTML = `
                <div class="ll-share-head"><span class="ll-share-src">${escapeHtml(c.sourceLabel || '分享')}</span>${c.price > 0 ? `<b class="ll-share-price">${escapeHtml(formatMoney(c.price, st.wallet.currency))}</b>` : ''}</div>
                <div class="ll-share-title">${escapeHtml(c.title)}</div>
                ${c.desc || c.subtitle ? `<div class="ll-share-desc">${escapeHtml((c.desc || c.subtitle).slice(0, 56))}</div>` : ''}
                ${c.note ? `<div class="ll-share-note">${escapeHtml(c.note)}</div>` : ''}
            `;
        } else {
            box.className = 'll-msg-bbl-wrap';
            const bbl = document.createElement('div'); bbl.className = 'll-msg-bbl'; bbl.textContent = m.text;
            applyBubbleSkinToMessage(bbl, m.sender === 'user' ? userName : contact.name, m.sender === 'user');
            const spk = document.createElement('button'); spk.type = 'button'; spk.className = 'll-msg-spk'; spk.title = '朗读'; spk.innerHTML = svgIcon('speaker', 13);
            spk.onclick = () => {
                if (spk.classList.contains('is-playing')) { stopTtsPlayback(); spk.classList.remove('is-playing'); return; }
                speakViaTts({
                    name: m.sender === 'user' ? userName : contact.name, gender: m.sender === 'user' ? 'unknown' : (contact.gender || 'unknown'),
                    text: m.text, onStart: () => spk.classList.add('is-playing'), onEnd: () => spk.classList.remove('is-playing'),
                    onError: (err) => notify(`朗读失败：${err.message}`, 'error'),
                });
            };
            box.appendChild(bbl); box.appendChild(spk);
        }
        feed.appendChild(row);
    });
    const lastMsg = msgs[msgs.length - 1];
    if (lastMsg && lastMsg.sender === 'npc') {
        const rrRow = document.createElement('div');
        rrRow.className = 'll-reroll-row';
        rrRow.innerHTML = '<button type="button" class="ll-link-btn" id="ll-wc-reroll">重生成这轮回复</button>';
        feed.appendChild(rrRow);
    }
    feed.scrollTop = feed.scrollHeight;
    if (feed.querySelector('[data-pay-exp]')) {
        payCountdownTimer = setInterval(() => {
            if (!feed.isConnected) { disposeWeChatTimers(); return; }
            if (document.hidden) return;
            let hitExpire = false;
            feed.querySelectorAll('[data-pay-exp]').forEach((el) => {
                const exp = Number(el.dataset.payExp) || 0;
                if (exp > 0 && Date.now() >= exp) hitExpire = true;
                else if (exp > 0) el.textContent = `有效期内 · ${formatPayRemaining(exp)}`;
            });
            if (hitExpire) {
                disposeWeChatTimers();
                if (expireOverduePayRequests(getChatState()) > 0) rerender();
            }
        }, 30000);
    }

    const triggerReply = async (userAction) => {
        const originChatId = getActiveChatId();
        if (contact.status === 'blocked') { appendChatMessage(contact.norm, { sender: 'system', kind: 'text', text: '消息已发出，但被对方拒收了。' }, originChatId); rerender(); return; }
        const sub = mainEl.querySelector('#ll-typing-sub'); if (sub) sub.textContent = '对方正在输入…';
        try {
            const res = await generateWeChatReply(contact, userAction);
            const stillSame = getActiveChatId() === originChatId;
            if (res.affectionDelta) upsertContact({ name: contact.name, affection: (contact.affection ?? 50) + res.affectionDelta }, originChatId);
            if (userAction.kind === 'transfer' && userAction.msgId) {
                const tg = (getChatState(originChatId).chats[contact.norm] || []).find((x) => x.id === userAction.msgId);
                if (tg) tg.transferStatus = res.transferDecision === 'reject' ? 'rejected' : 'accepted';
                if (res.transferDecision === 'reject') { const back = adjustWallet(userAction.amount, `${contact.name}退回转账`, { peer: contact.name, chatId: originChatId }); if (back.ok && stillSame) tryDirectWriteMvuBalance(back.balance); }
                saveChatState();
            }
            if (res.behavior === 'block') { upsertContact({ name: contact.name, status: 'blocked' }, originChatId); recordPendingStoryEvent(`微信中与${contact.name}冲突，对方已拉黑你。`, { type: 'wechat', chatId: originChatId }); if (stillSame) { syncPromptInjectionToST(); rerender(); } return; }
            if (res.behavior === 'ignore') { recordPendingStoryEvent(`微信给${contact.name}发了消息，对方已读未回。`, { type: 'wechat', chatId: originChatId }); if (stillSame) { syncPromptInjectionToST(); if (sub) sub.textContent = '已读未回'; } return; }
            const peerAvs = getBridgeCharacterAvatars(contact.name).moodAvatars || [];
            const lines = [];
            for (const it of res.messages) {
                await new Promise((r) => setTimeout(r, 400));
                const liveSame = getActiveChatId() === originChatId;
                if (it.kind === 'sticker') {
                    const hit = peerAvs.find((a) => a.moodName.includes(it.mood) || it.mood?.includes(a.moodName)) || peerAvs[0];
                    appendChatMessage(contact.norm, { sender: 'npc', kind: 'sticker', unread: !liveSame, sticker: { ref: hit?.ref || peerAvRef, originCharacter: contact.name, mood: it.mood || hit?.moodName || '日常', caption: it.caption || it.mood || '' } }, originChatId);
                    lines.push(`[表情:${it.caption || it.mood}]`);
                } else {
                    const sent = appendChatMessage(contact.norm, { sender: 'npc', kind: 'text', text: it.text, unread: !liveSame }, originChatId);
                    lines.push(it.text);
                    if (it.kind === 'voice') {
                        // NPC 发语音条：预先合成并持久化，点击即播，不重复烧接口
                        sent.kind = 'voice';
                        try { sent.audioId = await synthesizeVoiceForMessage(it.text, contact) || ''; } catch { sent.audioId = ''; }
                        saveChatState();
                    } else if (liveSame && getSettings().chatAutoTts && it.text) {
                        enqueueViaTts({ name: contact.name, gender: contact.gender || 'unknown', text: it.text }, { maxQueue: 4 });
                    }
                    if (it.recall && sent) {
                        setTimeout(() => { sent.originalText = sent.text; sent.kind = 'recalled'; if (it.recallReplace) appendChatMessage(contact.norm, { sender: 'npc', kind: 'text', text: it.recallReplace }, originChatId); saveChatState(); if (getActiveChatId() === originChatId) rerender(); }, 1800);
                    }
                }
                if (liveSame) rerender();
            }
            recordPendingStoryEvent(`微信(${contact.name})：你「${userAction.summary}」，对方回「${lines.join(' / ').slice(0, 90)}」`, { type: 'wechat', mvuHint: userAction.mvuHint || '', chatId: originChatId });
            if (getActiveChatId() === originChatId) syncPromptInjectionToST();
        } catch (err) { if (getActiveChatId() === originChatId) { notify(`回复失败：${err.message}`, 'error'); rerender(); } }
    };

    const rerollBtn = feed.querySelector('#ll-wc-reroll');
    if (rerollBtn) {
        rerollBtn.onclick = () => {
            const list = st.chats[contact.norm] || [];
            while (list.length > 0 && list[list.length - 1].sender === 'npc') list.pop();
            const prevUser = [...list].reverse().find((x) => x.sender === 'user');
            saveChatState();
            rerender();
            triggerReply({
                kind: 'text',
                text: prevUser?.text || '继续刚才的话题',
                summary: prevUser?.text || '重新回应',
            });
        };
    }

    const openTransfer = async () => {
        const res = await openFormDialog({
            title: `向 ${contact.name} 转账`,
            fields: [
                { name: 'amount', label: `金额（余额 ${formatMoney(st.wallet.balance, st.wallet.currency)}）`, type: 'number', value: '100', required: true },
                { name: 'note', label: '转账说明', value: '微信转账' },
            ],
            submitText: '确认转账',
        });
        if (!res || !Number.isFinite(res.amount) || res.amount <= 0) return;
        const paid = adjustWallet(-res.amount, `转账给${contact.name}`, { peer: contact.name });
        if (!paid.ok) { notify(paid.error, 'error'); return; }
        tryDirectWriteMvuBalance(paid.balance);
        const msg = appendChatMessage(contact.norm, { sender: 'user', kind: 'transfer', amount: res.amount, text: res.note || '微信转账', transferStatus: 'pending' });
        rerender();
        triggerReply({ kind: 'transfer', amount: res.amount, text: res.note, msgId: msg.id, summary: `转账 ${formatMoney(res.amount, st.wallet.currency)}`, mvuHint: `零钱减少 ${formatMoney(res.amount, st.wallet.currency)}（转账给${contact.name}）` });
    };
    mainEl.querySelector('#ll-wc-transfer').onclick = openTransfer;

    mountChatComposer(mainEl.querySelector('#ll-wc-composer-slot'), {
        placeholder: contact.status === 'blocked' ? '对方已拉黑' : `给 ${contact.name} 发消息…`,
        peerContact: contact, userName, allowTransfer: true, notify, onOpenTransfer: openTransfer,
        onSendText: (txt) => { appendChatMessage(contact.norm, { sender: 'user', kind: 'text', text: txt }); rerender(); triggerReply({ kind: 'text', text: txt, summary: txt.slice(0, 40) }); },
        onSendSticker: (stk) => { appendChatMessage(contact.norm, { sender: 'user', kind: 'sticker', sticker: stk }); rerender(); triggerReply({ kind: 'sticker', sticker: stk, summary: `发了${stk.originCharacter}表情(${stk.caption})` }); },
        onSendVoice: (v) => { appendChatMessage(contact.norm, { sender: 'user', kind: 'voice', text: v.text, audioId: v.audioId, durationSec: v.durationSec }); rerender(); triggerReply({ kind: 'text', text: `[用户发来${v.durationSec}秒语音：「${v.text || '语音'}」]`, summary: `发语音：${v.text.slice(0, 30)}` }); },
        onSendAttachment: (att, txt) => {
            if (att.kind === 'image') {
                appendChatMessage(contact.norm, { sender: 'user', kind: 'image', imageThumb: att.thumbUrl, text: txt }); rerender();
                triggerReply({ kind: 'image', text: txt, fileName: att.name, imageDataUrl: att.modelDataUrl, summary: `发了图片(${att.name})` });
            } else {
                appendChatMessage(contact.norm, { sender: 'user', kind: 'file', file: { name: att.name, size: att.size, readable: att.readable }, text: txt }); rerender();
                triggerReply({ kind: 'file', text: txt, fileName: att.name, fileSize: formatFileSize(att.size), fileText: att.textContent || '', summary: `发了文件(${att.name})` });
            }
        },
    });
}

function renderMomentsPane(mainEl, { friends, userName, phoneMode, setSubView, rerender, notify }) {
    const st = getChatState();
    const userAv = getBridgeCharacterAvatars(userName, 'user').mainRef;
    mainEl.innerHTML = `
        <div class="ll-chat-head">
            <div style="display:flex; align-items:center; gap:8px;">
                ${phoneMode ? `<button type="button" class="ll-btn-xs" id="ll-mom-back">${svgIcon('chevLeft', 14)}聊天</button>` : ''}
                <b>朋友圈</b>
            </div>
            <div style="display:flex; gap:6px;"><button type="button" class="ll-btn-xs" id="ll-mom-gen">刷新动态</button><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-mom-post">发动态</button></div>
        </div>
        <div class="ll-mom-feed" id="ll-mom-feed">
            <div class="ll-mom-cover">
                <div class="ll-mom-me"><b>${escapeHtml(userName)}</b><span class="ll-av" id="ll-mom-meav"></span></div>
            </div>
        </div>
    `;
    const bk = mainEl.querySelector('#ll-mom-back'); if (bk) bk.onclick = () => { setSubView('chats'); rerender(); };
    mountAvatarEl(mainEl.querySelector('#ll-mom-meav'), userAv, userName);
    const feed = mainEl.querySelector('#ll-mom-feed');

    if (st.moments.length === 0) {
        feed.insertAdjacentHTML('beforeend', '<div class="ll-empty-sm">暂无动态</div>');
    } else {
        st.moments.forEach((m) => {
            const card = document.createElement('div'); card.className = 'll-mom-card';
            const liked = (m.likes || []).includes(userName);
            card.innerHTML = `
                <div class="ll-mom-row">
                    <span class="ll-av ll-av-sm"></span>
                    <div style="flex:1; min-width:0; display:flex; flex-direction:column; gap:6px;">
                        <div class="ll-mom-top"><b>${escapeHtml(m.author)}</b><span>${escapeHtml(m.time || '')}</span></div>
                        <div class="ll-mom-txt">${escapeHtml(m.text)}</div>
                        <div class="ll-mom-media" data-media></div>
                        <div class="ll-mom-acts">
                            <button type="button" class="ll-btn-xs ${liked ? 'll-btn-pri' : ''}" data-act="like">${svgIcon('heart', 12)} ${(m.likes || []).length}</button>
                            <button type="button" class="ll-btn-xs" data-act="cmt">${svgIcon('comment', 12)} 评论</button>
                        </div>
                        ${(m.comments || []).length > 0 ? `<div class="ll-mom-cmts">${m.comments.map((c) => `<div><b>${escapeHtml(c.author)}</b>：${escapeHtml(c.text)}</div>`).join('')}</div>` : ''}
                    </div>
                </div>
            `;
            mountAvatarEl(card.querySelector('.ll-av'), getBridgeCharacterAvatars(m.author).mainRef, m.author);
            const medBox = card.querySelector('[data-media]');
            if (m.imageRef) {
                const mountImg = (u) => {
                    medBox.innerHTML = `<img class="ll-mom-photo" src="${escapeHtml(u)}" alt="" />`;
                    medBox.querySelector('img').onclick = () => openImageLightbox(u, `${m.author} 的朋友圈配图`);
                };
                const imm = resolveMediaRef(m.imageRef, mountImg); if (imm) mountImg(imm);
            } else if (m.imagePrompt) {
                medBox.innerHTML = `<div class="ll-img-placeholder"><span>${escapeHtml(m.imagePrompt.slice(0, 48))}</span><button type="button" class="ll-btn-xs ll-btn-pri" data-gen>${svgIcon('sparkle', 12)} 生成配图</button></div>`;
                medBox.querySelector('[data-gen]').onclick = (e) => {
                    const b = e.currentTarget; b.disabled = true; b.textContent = '生成中…';
                    enqueueSceneImage({
                        scene: 'moments', prompt: m.imagePrompt,
                        onDone: (ref) => { m.imageRef = ref; saveChatState(); rerender(); },
                        onError: (err) => { notify(`生图失败：${err.message}`, 'error'); b.disabled = false; b.textContent = '生成配图'; },
                    });
                };
            }
            card.querySelector('[data-act="like"]').onclick = () => { m.likes = m.likes || []; const i = m.likes.indexOf(userName); if (i >= 0) m.likes.splice(i, 1); else m.likes.push(userName); saveChatState(); rerender(); };
            card.querySelector('[data-act="cmt"]').onclick = async () => {
                const res = await openFormDialog({ title: `评论 ${m.author}`, fields: [{ name: 't', label: '评论内容', type: 'textarea', rows: 2, required: true }], submitText: '发送' });
                if (!res?.t) return;
                m.comments = m.comments || []; m.comments.push({ author: userName, text: res.t }); saveChatState(); rerender();
                const peer = friends.find((f) => f.norm === m.norm);
                if (peer) { try { m.comments.push({ author: peer.name, text: await generateMomentComment(peer, m.text, res.t) }); saveChatState(); rerender(); } catch { /* ignore */ } }
            };
            feed.appendChild(card);
        });
    }

    mainEl.querySelector('#ll-mom-post').onclick = async () => {
        const res = await openFormDialog({
            title: '发布朋友圈',
            fields: [
                { name: 't', label: '文案', type: 'textarea', rows: 3, required: true },
                { name: 'img', label: '配图画面描述（可选，支持生成实拍图）', placeholder: '如：雨夜咖啡馆窗边热拿铁' },
            ],
            submitText: '发布',
        });
        if (!res?.t) return;
        const item = { id: uid('mom'), author: userName, norm: normalizeName(userName), text: res.t, imagePrompt: res.img || '', imageRef: '', time: st.worldTime.time, likes: [], comments: [] };
        st.moments.unshift(item);
        recordPendingStoryEvent(`你在朋友圈发了动态：「${res.t.slice(0, 60)}」`, { type: 'moments' });
        saveChatState(); syncPromptInjectionToST(); rerender();
    };
    mainEl.querySelector('#ll-mom-gen').onclick = async (e) => {
        if (friends.length === 0) { notify('请先添加好友'); return; }
        const btn = e.currentTarget; btn.disabled = true; btn.textContent = '生成中…';
        try {
            const pick = friends[Math.floor(Math.random() * friends.length)];
            const post = await generateMomentPost(pick);
            const item = { id: uid('mom'), author: pick.name, norm: pick.norm, text: post.text, mood: post.mood, imagePrompt: post.imagePrompt || '', imageRef: '', time: st.worldTime.time, likes: [], comments: [] };
            st.moments.unshift(item); saveChatState(); rerender();
            if (item.imagePrompt && Number(getSettings().autoGenImageLimit ?? 1) > 0) {
                enqueueSceneImage({ scene: 'moments', prompt: item.imagePrompt, onDone: (ref) => { item.imageRef = ref; saveChatState(); rerender(); } });
            }
        } catch (err) { notify(`生成失败：${err.message}`, 'error'); }
        finally { btn.disabled = false; btn.textContent = '刷新动态'; }
    };
}
