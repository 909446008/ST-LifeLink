/**
 * ST-LifeLink · 微信 APP v2.1（手机真两级页面 + 平板/电脑双栏 + 朋友圈封面配图 + 内置轻表单）
 */

import { escapeHtml, normalizeName, getSTContext, getActiveChatId, uid } from './utils.js';
import { formatWorldMoney } from './world-profile-session.js';
import { getSettings, saveSettings } from './settings.js';
import { getChatState, saveChatState, appendChatMessage, adjustWallet, recordPendingStoryEvent, upsertContact, registerSessionResetHook } from './storage.js';
import { getBridgeCharacterAvatars, speakViaTts, enqueueViaTts, stopTtsPlayback, hasBubbleBridge } from './bridge-client.js';
import { pickGalleryImage } from './ui-gallery-picker.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { tryDirectWriteMvuBalance } from './mvu-sync.js';
import { generateWeChatReply, generateMomentPost, generateMomentComment, recalledPeekOf } from './wechat-engine.js';
import { markAiBlocked, markUserAwareFromSendFailure, resolveDelivery, isContactFrozen, isChatHidden, getSocialState, readdContact, unblockContact, sendFriendRequest } from './social-relations.js';
import { synthesizeVoiceForMessage } from './app-registry.js';
import { mountAvatarEl, applyBubbleSkinToMessage, collectStickerFromMessage, toggleChatBubbleTheme } from './ui-wechat-parts.js';
import { mountChatComposer } from './ui-chat-composer.js';
import { attachmentToChatPayload, attachmentSummary } from './attachment-bridge.js';
import { openFormDialog, openImageLightbox } from './ui-dialog.js';
import { svgIcon } from './ui-icons.js';
import { placeShopOrder } from './commerce-engine.js';
import { setCommerceSubView } from './ui-commerce.js';
import { openAppByName } from './app-registry.js';
import { upsertPlace } from './geo-engine.js';
import { focusGeoPlace } from './ui-geo.js';
import { expireOverduePayRequests, formatPayRemaining, cancelPayRequest, runPayRequestDecision } from './share-to-wechat.js';
import { enqueueSceneImage, resolveMediaRef } from './media-store.js';
import { formatFileSize } from './media-attach.js';
import { registerActionHandler, enqueuePendingAction, retryAction, refreshUi } from './sync-gate.js';
import { getPaneSizeClass, getListLayout } from './ui-size-class.js';
import { openAnchorMenu } from './ui-controls.js';
import {
    installHigStyles, higTier, higIcon, higToolbar, higSearch, higBtn, higRailBtn,
    higNavBar, higEmpty, openHigMenu, attachHigContextMenu,
    attachHigDividers, setHigPhoneTabs,
} from './ui-hig-kit.js';
import { installOsStyles } from './ui-os-kit.js';
import { openOsPanel, closeOsPanel } from './ui-os-session.js';

/**
 * 用户手打微信消息：消息与本地效果立即上屏 / 落库，对方回复进 pendingActions 等闸门放行
 */
/** 视觉数据只走内存态到模型请求，不落 chatState / pendingActions */
const pendingVisionByAction = new Map();

export function submitWeChatUserMessage({
    chatId = '', peerNorm = '', kind = 'text', text = '', sticker = null, amount = 0,
    summary = '', mvuHint = '', imageThumb = '', file = null, audioId = '', durationSec = 0,
    transferStatus = '', card = null, loc = null, imageDataUrl = '',
} = {}) {
    const cid = chatId || getActiveChatId();
    const norm = String(peerNorm || '');
    const st = getChatState(cid);
    const contact = (st.contacts || []).find((c) => c && c.norm === norm);
    if (!contact) return null;
    const msg = appendChatMessage(norm, {
        sender: 'user', kind, text, sticker, amount, imageThumb, file, audioId, durationSec, transferStatus, card, loc, unread: false,
    }, cid);
    // D32（09:37 拍板）：微信我方单删后仍可发消息、对方正常接收并可回复；聊天头部保留「重新添加」静默直复
    // D32：按社交状态判定送达（微信单向删除模型 + 拉黑拒收）
    const delivery = resolveDelivery(norm, cid);
    if (!delivery.deliverable) {
        appendChatMessage(norm, { sender: 'system', kind: 'text', text: delivery.hint }, cid);
        markUserAwareFromSendFailure(norm, { reason: delivery.kind, chatId: cid });
        return { msg, action: null };
    }
    const action = enqueuePendingAction('wechat.reply', {
        peerNorm: norm,
        contactName: contact.name,
        userAction: sanitizeWeChatUserAction({
            kind, text, summary, mvuHint, sticker, amount, msgId: msg?.id || '', loc,
            fileName: file?.name || '', fileSize: file?.size ? formatFileSize(file.size) : '', fileText: file?.textContent || '',
        }),
    }, { chatId: cid });
    if (action?.id && imageDataUrl) pendingVisionByAction.set(action.id, imageDataUrl);
    return { msg, action };
}

function sanitizeWeChatUserAction(ua = {}) {
    const out = {
        kind: ua.kind || 'text',
        text: String(ua.text || '').slice(0, 4000),
        summary: String(ua.summary || '').slice(0, 200),
        mvuHint: String(ua.mvuHint || '').slice(0, 200),
    };
    if (ua.loc && typeof ua.loc === 'object') {
        out.loc = {
            placeId: String(ua.loc.placeId || ''),
            name: String(ua.loc.name || '').slice(0, 40),
            note: String(ua.loc.note || '').slice(0, 80),
        };
    }
    if (ua.msgId) out.msgId = String(ua.msgId);
    if (Number(ua.amount)) out.amount = Number(ua.amount) || 0;
    if (ua.sticker && typeof ua.sticker === 'object') {
        out.sticker = {
            ref: String(ua.sticker.ref || ''), originCharacter: String(ua.sticker.originCharacter || ''),
            mood: String(ua.sticker.mood || ''), caption: String(ua.sticker.caption || ''),
        };
    }
    if (ua.fileName) out.fileName = String(ua.fileName);
    if (ua.fileSize) out.fileSize = String(ua.fileSize);
    if (ua.fileText) out.fileText = String(ua.fileText).slice(0, 8000);
    return out;
}

async function prepareWeChatReply(action, ctx) {
    const chatId = ctx.chatId;
    const st = getChatState(chatId);
    const norm = action.payload?.peerNorm;
    const contact = (st.contacts || []).find((c) => c && c.norm === norm);
    if (!contact) throw new Error('联系人不存在');
    if (contact.status === 'blocked' || contact.social?.mine?.blocked) return { blockedNoReply: true };
    const ua = action.payload?.userAction || { kind: 'text', text: '（空消息）' };
    const imageDataUrl = pendingVisionByAction.get(action.id) || '';
    pendingVisionByAction.delete(action.id);
    const res = await generateWeChatReply(contact, imageDataUrl ? { ...ua, imageDataUrl } : ua);
    return { res };
}

async function applyWeChatReply(action, prepared, ctx) {
    const chatId = ctx.chatId;
    const st = getChatState(chatId);
    const norm = action.payload?.peerNorm;
    const contact = (st.contacts || []).find((c) => c && c.norm === norm);
    if (!contact || prepared?.blockedNoReply) return {};
    const res = prepared?.res || {};
    const ua = action.payload?.userAction || {};
    const liveSame = () => getActiveChatId() === chatId;

    if (res.affectionDelta) {
        upsertContact({ name: contact.name, affection: (contact.affection ?? 50) + res.affectionDelta }, chatId);
    }
    if (ua.kind === 'transfer' && ua.msgId) {
        const tg = (getChatState(chatId).chats?.[norm] || []).find((x) => x.id === ua.msgId);
        if (tg) tg.transferStatus = res.transferDecision === 'reject' ? 'rejected' : 'accepted';
        if (res.transferDecision === 'reject') {
            const back = adjustWallet(ua.amount, `${contact.name}退回转账`, { peer: contact.name, chatId });
            if (back.ok) tryDirectWriteMvuBalance(back.balance);
        }
        saveChatState(chatId);
    }
    if (res.behavior === 'block') {
        // D32：AI 静默拉黑（置 theirs.blocked），用户发消息被拒才察觉
        markAiBlocked(contact.name, chatId);
        syncPromptInjectionToST(chatId);
        return {};
    }
    if (res.behavior === 'ignore') {
        recordPendingStoryEvent(`微信给${contact.name}发了消息，对方已读未回。`, { type: 'wechat', chatId });
        syncPromptInjectionToST(chatId);
        return {};
    }
    const peerAvs = getBridgeCharacterAvatars(contact.name).moodAvatars || [];
    const peerAvRef = contact.avatarRef || getBridgeCharacterAvatars(contact.name).mainRef;
    const lines = [];
    for (const it of (res.messages || [])) {
        if (lines.length > 0) await new Promise((r) => setTimeout(r, 120));
        let sent = null;
        if (it.kind === 'sticker') {
            const hit = peerAvs.find((a) => a.moodName.includes(it.mood) || it.mood?.includes(a.moodName)) || peerAvs[0];
            sent = appendChatMessage(norm, { sender: 'npc', kind: 'sticker', unread: !liveSame(), sticker: { ref: hit?.ref || peerAvRef, originCharacter: contact.name, mood: it.mood || hit?.moodName || '日常', caption: it.caption || it.mood || '' }, source: 'wechat-ai' }, chatId);
            lines.push(`[表情:${it.caption || it.mood}]`);
        } else if (it.kind === 'location' && it.loc?.name) {
            sent = appendChatMessage(norm, { sender: 'npc', kind: 'location', unread: !liveSame(), loc: { placeId: '', name: it.loc.name, note: it.loc.note || '' }, source: 'wechat-ai' }, chatId);
            lines.push(`[位置:${it.loc.name}]`);
        } else {
            sent = appendChatMessage(norm, { sender: 'npc', kind: 'text', text: it.text, unread: !liveSame(), source: 'wechat-ai' }, chatId);
            lines.push(it.text);
            if (it.kind === 'voice') {
                sent.kind = 'voice';
                try { sent.audioId = await synthesizeVoiceForMessage(it.text, contact) || ''; } catch { sent.audioId = ''; }
                saveChatState(chatId);
            } else if (liveSame() && getSettings().chatAutoTts && it.text) {
                enqueueViaTts({ name: contact.name, gender: contact.gender || 'unknown', text: it.text }, { maxQueue: 4 });
            }
        }
        if (it.recall && sent) {
            setTimeout(() => {
                sent.originalText = recalledPeekOf(sent);
                sent.kind = 'recalled';
                if (it.recallReplace) appendChatMessage(norm, { sender: 'npc', kind: 'text', text: it.recallReplace, source: 'wechat-ai' }, chatId);
                saveChatState(chatId);
                if (liveSame()) refreshUi();
            }, 1800);
        }
    }
    recordPendingStoryEvent(`微信(${contact.name})：你「${ua.summary || ua.text || ''}」，对方回「${lines.join(' / ').slice(0, 90)}」`, {
        type: 'wechat', mvuHint: ua.mvuHint || '', chatId,
    });
    syncPromptInjectionToST(chatId);
    return { messages: lines };
}

registerActionHandler('wechat.reply', { prepare: prepareWeChatReply, apply: applyWeChatReply });

// 单栏聊天展开态按实例隔离，避免手机 / 平板分屏 / 桌面窗口共用同一状态互相串台
const mobileChatOpenByInstance = new Map();
let payCountdownTimer = null;
export function disposeWeChatTimers() {
    if (payCountdownTimer) { clearInterval(payCountdownTimer); payCountdownTimer = null; }
}
registerSessionResetHook(() => { mobileChatOpenByInstance.clear(); disposeWeChatTimers(); });

// ===== Apple HIG 三端状态 =====
let wcInspectorOpen = false;
let wcListHidden = false;
let wcQuery = '';
let wcLocalView = '';
let wcMobileTab = 'chats';
const wcPinnedNorms = new Set();
const wcMutedNorms = new Set();
const wcUnreadNorms = new Set();
const wcHiddenNorms = new Set();
registerSessionResetHook(() => {
    wcInspectorOpen = false; wcListHidden = false; wcQuery = ''; wcLocalView = ''; wcMobileTab = 'chats';
    wcPinnedNorms.clear(); wcMutedNorms.clear(); wcUnreadNorms.clear(); wcHiddenNorms.clear();
});

function wcLastPreview(last, c) {
    if (!last) return c.relation || '点击发消息';
    if (last.kind === 'sticker') return '[表情包]';
    if (last.kind === 'voice') return '[语音]';
    if (last.kind === 'image') return '[图片]';
    if (last.kind === 'file') return '[文件]';
    if (last.kind === 'transfer') return '[转账]';
    if (last.kind === 'pay_request') return `[好友代付] ${last.card?.title || ''}`;
    if (last.kind === 'share_card') return `[分享] ${last.card?.title || ''}`;
    if (last.kind === 'location') return '[位置]';
    if (last.kind === 'recalled') return '撤回了一条消息';
    return String(last.text || '');
}

function isPhoneLayout(root) {
    return higTier(root) === 'phone';
}

export function renderWeChatApp(root, {
    activePeerNorm, setActivePeer, subView, setSubView, rerender, notify, openApp,
    setPhoneTabs = null, wechatInstanceKey = 'phone',
}) {
    installHigStyles();
    disposeWeChatTimers();
    const chatOpen = () => Boolean(mobileChatOpenByInstance.get(wechatInstanceKey));
    const setChatOpen = (v) => mobileChatOpenByInstance.set(wechatInstanceKey, v);
    const st = getChatState();
    expireOverduePayRequests(st);
    const s = getSettings();
    const userName = getSTContext()?.name1 || '我';
    // 真实微信：非好友（discovered）也能有会话并收消息，须经「加好友」才成为 friend；已删除会话按 D32 隐藏
    const friends = st.contacts.filter((c) =>
        (c.status === 'friend' || c.status === 'blocked' || c.status === 'discovered')
        && !isChatHidden(c) && !wcHiddenNorms.has(c.norm));
    const selected = friends.find((c) => c.norm === activePeerNorm) || friends[0] || null;
    if (selected && selected.norm !== activePeerNorm) setActivePeer(selected.norm);

    const baseView = ['chats', 'contacts', 'moments', 'me'].includes(subView) ? subView : 'chats';
    const view = ['chats', 'contacts', 'moments', 'me', 'discover', 'favorites'].includes(wcLocalView) ? wcLocalView : baseView;
    const pickView = (v) => {
        wcLocalView = v;
        if (['chats', 'contacts', 'moments', 'me'].includes(v)) setSubView(v);
        setChatOpen(false); rerender();
    };
    const tier = higTier(root);
    const phoneMode = tier === 'phone';
    const desktop = tier === 'desktop';
    const inDetail = phoneMode && view === 'chats' && chatOpen();
    const showInsp = desktop && wcInspectorOpen && view === 'chats' && selected;
    const toggleSkin = () => { toggleChatBubbleTheme({ notify }); rerender(); };

    const rows = friends.map((c) => {
        const msgs = st.chats[c.norm] || [];
        const last = msgs[msgs.length - 1];
        return {
            c, last,
            unread: msgs.filter((m) => m.unread).length + (wcUnreadNorms.has(c.norm) ? 1 : 0),
            muted: wcMutedNorms.has(c.norm), pinned: wcPinnedNorms.has(c.norm),
            frozen: isContactFrozen(c),
        };
    }).sort((a, b) => Number(b.pinned) - Number(a.pinned));

    const makeChatRow = (r, activeNorm, onPick) => {
        const { c, last, unread, muted, frozen } = r;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `ll-hig-row${c.norm === activeNorm ? ' is-on' : ''}${frozen ? ' ll-wc-frozen' : ''}`;
        btn.title = c.name;
        const frozenLabel = c.social?.mine?.deleted ? '已删除' : (c.social?.mine?.blocked ? '已拉黑' : '');
        btn.innerHTML = `<span class="ll-hig-row-av"></span>
            <span class="ll-hig-row-main"><span class="ll-hig-row-title">${escapeHtml(c.name)}${frozenLabel ? ` <em class="ll-tag-red">${frozenLabel}</em>` : ''}</span><span class="ll-hig-row-sub">${escapeHtml(wcLastPreview(last, c).slice(0, 28))}</span></span>
            <span class="ll-hig-row-meta">${muted ? higIcon('bellSlash', 11) : ''}<span>${escapeHtml(last?.time || '')}</span>${unread > 0 && !frozen ? `<i class="ll-hig-badge">${unread > 99 ? '99+' : unread}</i>` : ''}</span>`;
        mountAvatarEl(btn.querySelector('.ll-hig-row-av'), c.avatarRef || getBridgeCharacterAvatars(c.name).mainRef, c.name);
        btn.onclick = (opts) => {
            if (opts?.justMenu) return;
            (st.chats[c.norm] || []).forEach((m) => { m.unread = false; });
            wcUnreadNorms.delete(c.norm);
            saveChatState(); setSubView('chats'); setActivePeer(c.norm); setChatOpen(true); rerender();
        };
        attachHigContextMenu(btn, [
            { id: 'pin', label: wcPinnedNorms.has(c.norm) ? '取消置顶' : '置顶聊天', icon: 'star' },
            { id: 'unread', label: '标为未读', icon: 'bubble' },
            { id: 'mute', label: muted ? '取消免打扰' : '消息免打扰', icon: 'bellSlash' },
            { id: 'delete', label: '删除会话', icon: 'trash', danger: true },
        ], (id) => {
            if (id === 'pin') wcPinnedNorms.has(c.norm) ? wcPinnedNorms.delete(c.norm) : wcPinnedNorms.add(c.norm);
            else if (id === 'unread') wcUnreadNorms.add(c.norm);
            else if (id === 'mute') wcMutedNorms.has(c.norm) ? wcMutedNorms.delete(c.norm) : wcMutedNorms.add(c.norm);
            else if (id === 'delete') wcHiddenNorms.add(c.norm);
            onPick?.();
        });
        return btn;
    };

    const listToggle = higBtn('ll-wc-toggle-list', 'sidebarLeft', '显示/隐藏会话列表');
    const searchField = higSearch('ll-wc-search', '搜索', wcQuery);

    // ===== iOS：底部 Tab Bar + Navigation Bar 压栈 =====
    if (phoneMode) {
        root.innerHTML = `<div class="ll-hig-app ll-wc-hig" data-hig="phone">
            <div class="ll-hig-detail" id="ll-wc-phone"></div>
        </div>`;
        const host = root.querySelector('#ll-wc-phone');
        if (inDetail && selected) {
            host.innerHTML = `<div class="ll-hig-pane is-current">${higNavBar({
                title: selected.name, backLabel: '微信', backId: 'll-wc-back',
                trailing: higBtn('ll-wc-ph-profile', 'infoCircle', '资料'),
            })}<div id="ll-wc-chat-slot" style="flex:1 1 auto; min-height:0; display:flex; flex-direction:column; overflow:hidden;"></div></div>`;
            renderChatPane(host.querySelector('#ll-wc-chat-slot'), {
                contact: selected, userName, phoneMode: true, tier: 'phone', rerender, notify,
                onBack: () => setChatOpen(false),
            });
            host.querySelector('#ll-wc-back').onclick = () => setChatOpen(false);
            host.querySelector('#ll-wc-ph-profile').onclick = () => showWcContactProfile(selected, { rerender, notify, openApp });
        } else if (view === 'moments') {
            host.innerHTML = `<div class="ll-hig-pane is-current">${higNavBar({ title: '朋友圈', backLabel: '发现', backId: 'll-wc-back' })}<div id="ll-wc-mom-slot" style="flex:1 1 auto; min-height:0; display:flex; flex-direction:column; overflow:hidden;"></div></div>`;
            renderMomentsPane(host.querySelector('#ll-wc-mom-slot'), { friends, userName, phoneMode: true, setSubView, rerender, notify, higHeader: true });
            host.querySelector('#ll-wc-back').onclick = () => pickView('discover');
        } else if (view === 'discover') {
            host.innerHTML = `<div class="ll-hig-pane is-current">${higNavBar({ title: '发现' })}
                <div class="ll-hig-list-scroll"><div class="ll-hig-group-title">社交</div>
                    <button type="button" class="ll-hig-row" id="ll-wc-open-moments"><span class="ll-hig-row-av">${higIcon('photoFill', 17)}</span><span class="ll-hig-row-main"><span class="ll-hig-row-title">朋友圈</span></span><span class="ll-hig-row-meta">${higIcon('chevRight', 14)}</span></button>
                </div></div>`;
            host.querySelector('#ll-wc-open-moments').onclick = () => pickView('moments');
        } else if (view === 'contacts') {
            host.innerHTML = `<div class="ll-hig-pane is-current">${higNavBar({ title: '通讯录', trailing: higBtn('ll-wc-ph-more', 'ellipsis', '更多') })}
                <div style="padding:6px 10px;">${higSearch('ll-wc-ph-q', '搜索联系人', wcQuery)}</div>
                <div class="ll-hig-list-scroll" id="ll-wc-ph-contacts"></div></div>`;
            const box = host.querySelector('#ll-wc-ph-contacts');
            const q = wcQuery.trim();
            rows.filter((r) => !q || r.c.name.includes(q)).forEach((r) => {
                const btn = document.createElement('button');
                btn.type = 'button'; btn.className = 'll-hig-row';
                btn.innerHTML = `<span class="ll-hig-row-av"></span><span class="ll-hig-row-main"><span class="ll-hig-row-title">${escapeHtml(r.c.name)}</span><span class="ll-hig-row-sub">${escapeHtml(r.c.relation || '好友')}</span></span>`;
                mountAvatarEl(btn.querySelector('.ll-hig-row-av'), r.c.avatarRef || getBridgeCharacterAvatars(r.c.name).mainRef, r.c.name);
                btn.onclick = () => { (st.chats[r.c.norm] || []).forEach((m) => { m.unread = false; }); saveChatState(); setActivePeer(r.c.norm); setSubView('chats'); setChatOpen(true); rerender(); };
                box.appendChild(btn);
            });
            if (!box.children.length) box.innerHTML = higEmpty('暂无好友');
            host.querySelector('#ll-wc-ph-q').oninput = (e) => { wcQuery = e.target.value.trim(); rerender(); };
            host.querySelector('#ll-wc-ph-more').onclick = (e) => openHigMenu({ x: e.clientX, y: e.clientY, items: [{ id: 'manage', label: '通讯录管理', icon: 'person2' }], onPick: () => openApp?.('contacts') });
        } else if (view === 'me') {
            host.innerHTML = `<div class="ll-hig-pane is-current">${higNavBar({ title: '我', trailing: higBtn('ll-wc-ph-settings', 'gear', '设置') })}<div id="ll-wc-me-slot" style="flex:1 1 auto; min-height:0; display:flex; flex-direction:column; overflow:hidden;"></div></div>`;
            renderMePane(host.querySelector('#ll-wc-me-slot'), { userName, s, rerender, openApp, phoneMode: true, notify });
            host.querySelector('#ll-wc-ph-settings').onclick = () => openApp?.('settings');
        } else {
            host.innerHTML = `<div class="ll-hig-pane is-current">${higNavBar({ title: '微信', trailing: higBtn('ll-wc-ph-add', 'plusBubble', '添加朋友') })}
                <div style="padding:6px 10px;">${higSearch('ll-wc-ph-q', '搜索', wcQuery)}</div>
                <div class="ll-hig-list-scroll" id="ll-wc-ph-list"></div></div>`;
            const list = host.querySelector('#ll-wc-ph-list');
            if (!rows.length) list.innerHTML = higEmpty('暂无会话');
            rows.forEach((r) => list.appendChild(makeChatRow(r, '', () => rerender())));
            host.querySelector('#ll-wc-ph-q').oninput = (e) => { wcQuery = e.target.value.trim(); rerender(); };
            host.querySelector('#ll-wc-ph-add').onclick = () => pickView('contacts');
        }
        const inPhoneShell = Boolean(root.closest?.('#ll-overlay')?.classList.contains('ll-mode-phone'));
        if (inPhoneShell) {
            setHigPhoneTabs(setPhoneTabs, {
                visible: !inDetail && view !== 'discover' && view !== 'moments',
                tabs: [
                    { id: 'chats', label: '微信', icon: 'bubbleFill', badge: rows.reduce((n, r) => n + (r.muted ? 0 : r.unread), 0) },
                    { id: 'contacts', label: '通讯录', icon: 'person2' },
                    { id: 'discover', label: '发现', icon: 'photoFill' },
                    { id: 'me', label: '我', icon: 'personCropCircle' },
                ],
                active: ['moments'].includes(view) ? 'discover' : view,
                onSelect: (id) => pickView(id),
            });
        }
        return;
    }

    // ===== iPadOS 双栏 / macOS 三栏 + 可选 Inspector =====
    root.innerHTML = `<div class="ll-hig-app ll-wc-hig${wcListHidden ? ' is-list-hidden' : ''}" data-hig="${tier}">
        ${desktop ? `<aside class="ll-hig-rail" id="ll-wc-rail">
            <div class="ll-hig-rail-avatar" id="ll-wc-avatar"><span class="ll-av"></span></div>
            ${[
                ['chats', 'bubbleFill', '聊天', rows.reduce((n, r) => n + (r.muted ? 0 : r.unread), 0)],
                ['contacts', 'person2', '通讯录', 0],
                ['favorites', 'bookmark', '收藏', 0],
                ['discover', 'photo', '发现', 0],
            ].map(([id, icon, label, badge]) => higRailBtn(`ll-wc-nav-${id}`, icon, label, { active: view === id || (id === 'discover' && view === 'moments'), badge })).join('')}
            <div class="ll-hig-rail-foot">${higBtn('ll-wc-rail-me', 'personCropCircle', '我', { active: view === 'me' })}${higBtn('ll-wc-rail-settings', 'gear', '设置')}</div>
        </aside><div class="ll-hig-divider" data-resize="rail"></div>` : ''}
        <nav class="ll-hig-listpane" id="ll-wc-list"></nav>
        <div class="ll-hig-divider" data-resize="list"></div>
        <section class="ll-hig-detail" id="ll-wc-main"></section>
        ${showInsp ? '<div class="ll-hig-divider" data-resize="insp"></div><aside class="ll-hig-inspector" id="ll-wc-insp"></aside>' : ''}
    </div>`;
    const appEl = root.querySelector('.ll-hig-app');
    attachHigDividers(appEl, { listMin: 240, listMax: 340 });
    appEl.addEventListener('click', (e) => {
        if (e.target.closest('#ll-wc-toggle-list')) { wcListHidden = !wcListHidden; rerender(); }
    });
    if (desktop) {
        mountAvatarEl(root.querySelector('#ll-wc-avatar .ll-av'), getBridgeCharacterAvatars(userName, 'user').mainRef, userName);
        root.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => pickView(String(b.dataset.nav || '').replace(/^ll-wc-nav-/, '')); });
        root.querySelector('#ll-wc-rail-me').onclick = () => pickView('me');
        root.querySelector('#ll-wc-rail-settings').onclick = () => openApp?.('settings');
    }

    const listEl = root.querySelector('#ll-wc-list');
    // iPadOS：侧栏顶部为入口图标条 + 下方会话列表（严格双栏）
    if (!desktop) {
        const railBar = document.createElement('div');
        railBar.className = 'll-hig-nav-group';
        railBar.style.cssText = 'flex:0 0 auto; height:48px; padding:0 8px; border-bottom:1px solid var(--ll-border-soft); gap:4px;';
        railBar.innerHTML = [
            ['chats', 'bubbleFill', '聊天'],
            ['contacts', 'person2', '通讯录'],
            ['discover', 'photo', '发现'],
            ['me', 'personCropCircle', '我'],
        ].map(([id, icon, label]) => higBtn(`ll-wc-tab-${id}`, icon, label, { active: view === id || (id === 'discover' && view === 'moments') })).join('')
            + `<span style="flex:1 1 auto;"></span>${higBtn('ll-wc-rail-settings', 'gear', '设置')}`;
        listEl.appendChild(railBar);
        railBar.querySelectorAll('[id^="ll-wc-tab-"]').forEach((b) => { b.onclick = () => pickView(b.dataset.id || b.id.replace('ll-wc-tab-', '')); });
        railBar.querySelector('#ll-wc-rail-settings').onclick = () => openApp?.('settings');
    }

    const moreMenuBtn = higBtn('ll-wc-list-more', 'ellipsis', '更多');
    if (view === 'chats') {
        listEl.insertAdjacentHTML('beforeend', higToolbar({
            leading: higBtn('ll-wc-new', 'plusBubble', '发起聊天'),
            center: searchField,
            trailing: moreMenuBtn,
        }) + '<div class="ll-hig-list-scroll" id="ll-wc-rows"></div>');
        const box = listEl.querySelector('#ll-wc-rows');
        const visible = rows.filter((r) => !wcQuery || r.c.name.includes(wcQuery) || wcLastPreview(r.last, r.c).includes(wcQuery));
        if (!visible.length) box.innerHTML = higEmpty('暂无会话');
        visible.forEach((r) => box.appendChild(makeChatRow(r, selected?.norm || '', () => rerender())));
        listEl.querySelector('#ll-wc-new').onclick = () => pickView('contacts');
        const qi = listEl.querySelector('#ll-wc-search');
        qi.oninput = () => { wcQuery = qi.value.trim(); rerender(); };
        listEl.querySelector('#ll-wc-list-more').onclick = (e) => openHigMenu({
            x: e.clientX, y: e.clientY,
            items: [
                { id: 'skin', label: s.chatBubbleTheme === 'bubbleskin' ? '切换原生气泡' : '切换气泡皮肤', icon: 'bubble' },
                { id: 'contacts', label: '通讯录管理', icon: 'person2' },
            ],
            onPick: (id) => { if (id === 'skin') toggleSkin(); else openApp?.('contacts'); },
        });
    } else if (view === 'contacts' || view === 'favorites') {
        listEl.insertAdjacentHTML('beforeend', higToolbar({ center: searchField, trailing: moreMenuBtn }) + '<div class="ll-hig-list-scroll" id="ll-wc-rows"></div>');
        const box = listEl.querySelector('#ll-wc-rows');
        const q = wcQuery.trim();
        const list = rows.filter((r) => !q || r.c.name.includes(q));
        if (!list.length) box.innerHTML = higEmpty('暂无内容');
        list.forEach((r) => box.appendChild(makeChatRow(r, '', () => rerender())));
        listEl.querySelector('#ll-wc-search').oninput = (e) => { wcQuery = e.target.value.trim(); rerender(); };
        listEl.querySelector('#ll-wc-list-more').onclick = (e) => openHigMenu({ x: e.clientX, y: e.clientY, items: [{ id: 'manage', label: '通讯录管理', icon: 'person2' }], onPick: () => openApp?.('contacts') });
    } else if (view === 'discover') {
        listEl.insertAdjacentHTML('beforeend', higToolbar({ title: '发现' })
            + `<div class="ll-hig-list-scroll"><button type="button" class="ll-hig-row" id="ll-wc-disc-mom"><span class="ll-hig-row-av">${higIcon('photoFill', 17)}</span><span class="ll-hig-row-main"><span class="ll-hig-row-title">朋友圈</span></span><span class="ll-hig-row-meta">${higIcon('chevRight', 14)}</span></button></div>`);
        listEl.querySelector('#ll-wc-disc-mom').onclick = () => pickView('moments');
    } else if (view === 'moments') {
        listEl.insertAdjacentHTML('beforeend', higToolbar({ title: '朋友圈', leading: higBtn('ll-wc-mom-back', 'chevLeft', '返回发现') })
            + higEmpty('朋友圈动态', '在右侧浏览与发布'));
        listEl.querySelector('#ll-wc-mom-back').onclick = () => pickView('discover');
    } else {
        listEl.insertAdjacentHTML('beforeend', higToolbar({ title: '我' }) + higEmpty('个人设置'));
    }

    const mainEl = root.querySelector('#ll-wc-main');
    if (view === 'moments') {
        mainEl.innerHTML = higToolbar({ leading: listToggle, title: '朋友圈', trailing: higBtn('ll-wc-mom-refresh', 'arrowClockwise', '刷新动态') + higBtn('ll-wc-mom-post', 'squarePencil', '发动态') }) + '<div id="ll-wc-main-body" style="flex:1 1 auto; min-height:0; display:flex; flex-direction:column; overflow:hidden;"></div>';
        renderMomentsPane(mainEl.querySelector('#ll-wc-main-body'), { friends, userName, phoneMode: false, setSubView, rerender, notify, higHeader: true });
    } else if (view === 'me' || view === 'favorites') {
        mainEl.innerHTML = higToolbar({ leading: listToggle, title: view === 'me' ? '我' : '收藏' }) + '<div id="ll-wc-main-body" style="flex:1 1 auto; min-height:0; display:flex; flex-direction:column; overflow:hidden;"></div>';
        renderMePane(mainEl.querySelector('#ll-wc-main-body'), { userName, s, rerender, openApp, phoneMode: false, higHeader: true, notify });
    } else if (view === 'contacts') {
        mainEl.innerHTML = higToolbar({ leading: listToggle, title: '通讯录', subtitle: `${friends.length} 位联系人`, trailing: higBtn('ll-wc-manage', 'person2', '通讯录管理') }) + '<div id="ll-wc-main-body" style="flex:1 1 auto; min-height:0; display:flex; flex-direction:column; overflow:hidden;"></div>';
        mainEl.querySelector('#ll-wc-manage').onclick = () => openApp?.('contacts');
        renderPhoneContactsPane(mainEl.querySelector('#ll-wc-main-body'), { friends, setActivePeer, setSubView, setChatOpen, rerender, higHeader: true, onProfile: (c) => showWcContactProfile(c, { rerender, notify, openApp }) });
    } else {
        if (!selected) {
            mainEl.innerHTML = higToolbar({ leading: listToggle, title: '微信' }) + higEmpty('选择会话开始聊天');
        } else {
            renderChatPane(mainEl, {
                contact: selected, userName, phoneMode: false, tier, listToggle,
                showInsp, rerender, notify, onBack: () => setChatOpen(false),
            });
        }
    }

    const inspEl = root.querySelector('#ll-wc-insp');
    if (inspEl && selected) {
        inspEl.innerHTML = `
            <div class="ll-hig-insp-head">联系人资料</div>
            <div class="ll-hig-insp-block" style="display:flex; align-items:center; gap:10px;"><span class="ll-hig-row-av" id="ll-wc-insp-av"></span><div><b>${escapeHtml(selected.name)}</b><div class="ll-hig-row-sub">${escapeHtml(selected.relation || '好友')}</div></div></div>
            <div class="ll-hig-insp-block"><div class="ll-hig-insp-kv"><span>好感</span><b>${selected.affection ?? 50}</b></div>
                <div class="ll-hig-insp-kv"><span>状态</span><b>${selected.social?.mine?.deleted ? '已删除' : (selected.status === 'blocked' ? '已拉黑' : '正常')}</b></div></div>
            <div class="ll-hig-insp-block"><button type="button" class="ll-btn-xs" id="ll-wc-insp-contacts">通讯录管理</button></div>
        `;
        mountAvatarEl(inspEl.querySelector('#ll-wc-insp-av'), selected.avatarRef || getBridgeCharacterAvatars(selected.name).mainRef, selected.name);
        inspEl.querySelector('#ll-wc-insp-contacts').onclick = () => openApp?.('contacts');
    }
}

function showWcContactProfile(contact, { host = null, rerender, notify, openApp }) {
    installOsStyles();
    let target = host;
    let cleanup = () => {};
    if (!target) {
        const ov = document.getElementById('ll-overlay');
        const mode = ov?.classList.contains('ll-mode-phone') ? 'phone' : ov?.classList.contains('ll-mode-tablet') ? 'tablet' : 'desktop';
        target = document.createElement('div');
        target.className = 'll-hig-profile-card ll-os-notice-card';
        target.setAttribute('role', 'dialog');
        target.setAttribute('aria-label', '联系人资料');
        if (mode === 'desktop') {
            const id = `wc_pf_${Date.now()}`;
            openOsPanel({ id, title: '联系人资料', html: '', width: 300, height: 260, stageEl: document.getElementById('ll-stage'), onMount: (body) => { body.style.padding = '10px'; body.appendChild(target); } });
            cleanup = () => closeOsPanel(id);
        } else {
            const sheetHost = document.createElement('div');
            sheetHost.className = `ll-os-sheet-host is-${mode}`;
            const sheet = document.createElement('div');
            sheet.className = 'll-os-sheet';
            sheet.appendChild(target);
            sheetHost.appendChild(sheet);
            (ov || document.body).appendChild(sheetHost);
            sheetHost.addEventListener('click', (e) => { if (e.target === sheetHost) close(); });
            cleanup = () => sheetHost.remove();
        }
        const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
        const close = () => { document.removeEventListener('keydown', onKey, true); cleanup(); };
        document.addEventListener('keydown', onKey, true);
    }
    target.innerHTML = `<div class="ll-hig-insp-head">联系人资料</div>
        <div class="ll-hig-insp-block" style="display:flex; align-items:center; gap:10px;"><span class="ll-hig-row-av" id="ll-wc-pf-av"></span><div><b>${escapeHtml(contact.name)}</b><div class="ll-hig-row-sub">${escapeHtml(contact.relation || '好友')}</div></div></div>
        <div class="ll-hig-insp-block"><div class="ll-hig-insp-kv"><span>好感</span><b>${contact.affection ?? 50}</b></div></div>
        <div class="ll-hig-insp-block"><button type="button" class="ll-btn-xs" id="ll-wc-pf-manage">通讯录管理</button></div>`;
    mountAvatarEl(target.querySelector('#ll-wc-pf-av'), contact.avatarRef || getBridgeCharacterAvatars(contact.name).mainRef, contact.name);
    target.querySelector('#ll-wc-pf-manage').onclick = () => { cleanup(); openApp?.('contacts'); };
}

function renderPhoneContactsPane(mainEl, { friends, setActivePeer, setSubView, setChatOpen, rerender, higHeader = false, onProfile = null }) {
    mainEl.innerHTML = `
        ${higHeader ? '' : higNavBar({ title: '通讯录' })}
        <div class="${higHeader ? 'll-hig-chat-scroll' : 'll-wc-list'}" id="ll-wc-contacts" style="padding:6px;">
            ${friends.length ? '' : higEmpty('暂无好友')}
        </div>
    `;
    const box = mainEl.querySelector('#ll-wc-contacts');
    friends.forEach((c) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = higHeader ? 'll-hig-row' : 'll-wc-peer';
        if (higHeader) {
            row.innerHTML = `<span class="ll-hig-row-av"></span><span class="ll-hig-row-main"><span class="ll-hig-row-title">${escapeHtml(c.name)}</span><span class="ll-hig-row-sub">${escapeHtml(c.relation || '好友')}</span></span><span class="ll-hig-row-meta">${higIcon('chevRight', 13)}</span>`;
            mountAvatarEl(row.querySelector('.ll-hig-row-av'), c.avatarRef || getBridgeCharacterAvatars(c.name).mainRef, c.name);
        } else {
            row.innerHTML = `<span class="ll-av"></span><span class="ll-wc-pmeta"><span class="ll-wc-pname">${escapeHtml(c.name)}</span><span class="ll-wc-plast">${escapeHtml(c.relation || '好友')}</span></span>`;
            mountAvatarEl(row.querySelector('.ll-av'), c.avatarRef || getBridgeCharacterAvatars(c.name).mainRef, c.name);
        }
        row.onclick = () => { setActivePeer(c.norm); setSubView('chats'); setChatOpen(true); rerender(); };
        if (higHeader && onProfile) attachHigContextMenu(row, [{ id: 'profile', label: '查看资料', icon: 'infoCircle' }], () => onProfile(c));
        box.appendChild(row);
    });
}

function renderMePane(mainEl, { userName, s, rerender, openApp, phoneMode = false, higHeader = false, notify }) {
    mainEl.innerHTML = `
        ${higHeader ? '' : (phoneMode ? '' : higNavBar({ title: '我' }))}
        <div class="ll-me-pane">
            <div class="ll-me-card"><span class="ll-av" id="ll-me-av"></span><b>${escapeHtml(userName)}</b><small>当前身份</small></div>
            <button type="button" class="ll-me-row" id="ll-me-skin"><span>气泡皮肤</span><b>${s.chatBubbleTheme === 'bubbleskin' ? '气泡皮肤' : '原生气泡'}</b></button>
            <button type="button" class="ll-me-row" id="ll-me-contacts"><span>通讯录管理</span><b>${higIcon('chevRight', 13)}</b></button>
            <button type="button" class="ll-me-row" id="ll-me-settings"><span>LifeLink 设置</span><b>${higIcon('chevRight', 13)}</b></button>
        </div>
    `;
    mountAvatarEl(mainEl.querySelector('#ll-me-av'), getBridgeCharacterAvatars(userName, 'user').mainRef, userName);
    mainEl.querySelector('#ll-me-skin').onclick = () => { toggleChatBubbleTheme({ notify }); rerender(); };
    mainEl.querySelector('#ll-me-contacts').onclick = () => openApp?.('contacts');
    mainEl.querySelector('#ll-me-settings').onclick = () => openApp?.('settings');
}

function renderChatPane(mainEl, { contact, userName, phoneMode, tier = 'phone', listToggle = '', showInsp = false, rerender, notify, onBack }) {
    // D32：社交状态卡（被拉黑 / 被删 / 申请中显示快捷动作）
    const chatId = getActiveChatId();
    const snap = getSocialState(contact.norm || contact.name, chatId);
    const socialCards = [];
    if (snap && snap.social) {
        const s = snap.social;
        if (s.mine.blocked) socialCards.push('<button type="button" class="ll-btn-xs" data-a="unblock">解除拉黑</button>');
        if (s.mine.deleted) socialCards.push('<button type="button" class="ll-btn-xs" data-a="re-add">重新添加</button>');
        if (s.theirs.blocked) socialCards.push('<span class="ll-tag-red">对方已拉黑你</span>');
        if (s.theirs.deleted) socialCards.push('<span class="ll-tag-red">对方已删除你</span>');
        if (s.request.status === 'pending') socialCards.push('<span class="ll-tag-red">好友申请等待中…</span>');
    }
    const socialHtml = socialCards.length > 0 ? '<div class="ll-wc-insp-row"><span>社交</span><b style="display:flex; gap:5px; flex-wrap:wrap; align-items:center;">' + socialCards.join('') + '</b></div>' : '';

    const st = getChatState();
    const msgs = st.chats[contact.norm] || [];
    const peerAvRef = contact.avatarRef || getBridgeCharacterAvatars(contact.name).mainRef;
    const userAvRef = getBridgeCharacterAvatars(userName, 'user').mainRef;
    const peerActions = (st.pendingActions || []).filter((a) => a && a.type === 'wechat.reply' && a.payload?.peerNorm === contact.norm);
    const pendingReplies = peerActions.filter((a) => a.status === 'queued' || a.status === 'running');
    const failedReply = peerActions.find((a) => a.status === 'failed');
    const typingText = pendingReplies.length > 0
        ? (pendingReplies.length > 1 ? `对方正在输入…（${pendingReplies.length} 条待回复）` : '对方正在输入…')
        : (contact.social?.mine?.deleted ? '已删除' : (isContactFrozen(contact) ? '已拉黑，消息不再送达' : `好感 ${contact.affection ?? 50} · ${escapeHtml(contact.relation || '好友')}`));

    const chatBar = phoneMode
        ? higNavBar({
            title: contact.name, backLabel: '微信', backId: 'll-wc-back',
            trailing: higBtn('ll-wc-transfer', 'wallet', '转账') + higBtn('ll-wc-chat-more', 'ellipsis', '更多'),
        })
        : higToolbar({
            leading: listToggle,
            title: contact.name,
            subtitle: typingText,
            trailing: higBtn('ll-wc-call', 'video', '视频通话')
                + (tier === 'desktop' ? higBtn('ll-wc-insp-toggle', 'infoCircle', '联系人资料', { active: showInsp }) : '')
                + higBtn('ll-wc-transfer', 'wallet', '转账')
                + higBtn('ll-wc-chat-more', 'ellipsis', '更多'),
        });
    mainEl.innerHTML = `${chatBar}
        ${socialHtml ? `<div class="ll-wc-social-strip">${socialHtml}</div>` : ''}
        <div class="ll-chat-feed" id="ll-chat-feed"></div>
        <div id="ll-wc-composer-slot"></div>
    `;
    const backBtn = mainEl.querySelector('#ll-wc-back');
    if (backBtn) backBtn.onclick = () => { onBack?.(); rerender(); };
    const inspBtn = mainEl.querySelector('#ll-wc-insp-toggle');
    if (inspBtn) inspBtn.onclick = () => { wcInspectorOpen = !wcInspectorOpen; rerender(); };
    mainEl.querySelector('#ll-wc-call')?.addEventListener('click', () => notify?.('视频通话仅在联动设备可用'));
    const chatMoreBtn = mainEl.querySelector('#ll-wc-chat-more');
    if (chatMoreBtn) chatMoreBtn.onclick = (e) => openHigMenu({
        x: e.clientX, y: e.clientY,
        items: [
            { id: 'voice', label: '语音通话', icon: 'phone' },
            { id: 'skin', label: getSettings().chatBubbleTheme === 'bubbleskin' ? '切换原生气泡' : '切换气泡皮肤', icon: 'bubble' },
            { id: 'profile', label: '联系人资料', icon: 'infoCircle' },
        ],
        onPick: (id) => {
            if (id === 'voice') notify?.('语音通话仅在联动设备可用');
            else if (id === 'skin') { toggleChatBubbleTheme({ notify }); rerender(); }
            else { wcInspectorOpen = true; rerender(); }
        },
    });
    const reAddBtn = mainEl.querySelector('[data-a="re-add"]');
    if (reAddBtn) reAddBtn.onclick = () => {
        const r = readdContact(contact.norm || contact.name, chatId);
        if (r && r.ok) { notify?.('已重新添加'); rerender(); return; }
        if (r && r.cooling) { notify?.(r.reason || '操作太快，等剧情时间推进后再试'); return; }
        if (r && r.reason === '对方也已删除你，需重新申请') {
            const req = sendFriendRequest(contact.norm || contact.name, { note: '', chatId });
    if (req?.ok) {
        // D37 闸门：等扫描排空后 AI 判定好友申请（降级按好感阈值）
        import('./gate-wiring.js').then((m) => m.enqueueFriendRequestJudge({ nameOrNorm: contact.name || contact.norm, affection: contact.affection ?? 50 }, chatId)).catch(() => {});
    }
            if (req && req.ok) { notify?.('对方也删了你，已改为发送好友申请'); rerender(); }
            else notify?.(req?.reason || '发送好友申请失败', 'error');
            return;
        }
        notify?.(r?.reason || '重新添加失败', 'error');
    };
    const unblockBtn = mainEl.querySelector('[data-a="unblock"]');
    if (unblockBtn) unblockBtn.onclick = () => {
        const r = unblockContact(contact.norm || contact.name, chatId);
        if (r && r.ok) { notify?.('已解除拉黑'); rerender(); }
        else notify?.(r?.reason || '解除失败', 'error');
    };

    const feed = mainEl.querySelector('#ll-chat-feed');
    feed.addEventListener('contextmenu', (e) => {
        const row = e.target.closest('.ll-msg-row');
        if (!row) return;
        const idx = Array.from(feed.children).indexOf(row);
        const msg = msgs[idx];
        if (!msg) return;
        e.preventDefault(); e.stopPropagation();
        const text = String(msg.text || '');
        openHigMenu({
            x: e.clientX, y: e.clientY,
            items: [
                { id: 'copy', label: '复制', icon: 'docOnDoc' },
                { id: 'quote', label: '引用', icon: 'bubble' },
                { id: 'delete', label: '删除', icon: 'trash', danger: true },
            ],
            onPick: (id) => {
                if (id === 'copy') {
                    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => notify?.('已复制')).catch(() => {});
                    else notify?.('复制失败');
                } else if (id === 'quote') {
                    const inp = mainEl.querySelector('#ll-c-in');
                    if (inp) { inp.value = `「${text.slice(0, 60)}」\n`; inp.focus(); }
                } else if (id === 'delete') {
                    msgs.splice(idx, 1); saveChatState(); rerender();
                }
            },
        });
    });
    msgs.forEach((m) => {
        if (m.tombstone) {
            const voidEl = document.createElement('div');
            voidEl.className = 'll-msg-sys is-void';
            voidEl.dataset.tombstone = '1';
            voidEl.innerHTML = `<span>${m.sender === 'user' ? '你' : escapeHtml(contact.name)} 的一条消息已作废（${escapeHtml(m.voidReason || '剧情已变更，已作废')}）</span>`;
            feed.appendChild(voidEl);
            return;
        }
        if (m.kind === 'recalled') {
            const peek = recalledPeekOf(m);
            const sys = document.createElement('div'); sys.className = 'll-msg-sys';
            sys.innerHTML = `<span>${m.sender === 'user' ? '你' : escapeHtml(contact.name)}撤回了一条消息</span>${peek ? '<button type="button" class="ll-link-btn">查看原话</button>' : ''}`;
            const pk = sys.querySelector('.ll-link-btn');
            if (pk) pk.onclick = () => pk.replaceWith(Object.assign(document.createElement('span'), { className: 'll-recalled-peek', textContent: peek }));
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
            box.innerHTML = `<div class="ll-tx-amt">${escapeHtml(formatWorldMoney(m.amount, st.wallet.currency))}</div><div class="ll-tx-note">${escapeHtml(m.text || '微信转账')} · ${m.transferStatus === 'accepted' ? '已收款' : (m.transferStatus === 'rejected' ? '已退回' : '待确认')}</div>`;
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
                <div class="ll-pay-price">${escapeHtml(formatWorldMoney(c.price, st.wallet.currency))}</div>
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
                <div class="ll-share-head"><span class="ll-share-src">${escapeHtml(c.sourceLabel || '分享')}</span>${c.price > 0 ? `<b class="ll-share-price">${escapeHtml(formatWorldMoney(c.price, st.wallet.currency))}</b>` : ''}</div>
                <div class="ll-share-title">${escapeHtml(c.title)}</div>
                ${c.desc || c.subtitle ? `<div class="ll-share-desc">${escapeHtml((c.desc || c.subtitle).slice(0, 56))}</div>` : ''}
                ${c.note ? `<div class="ll-share-note">${escapeHtml(c.note)}</div>` : ''}
            `;
        } else if (m.kind === 'location' && m.loc) {
            // L9 位置卡：只露地点名与备注，不露坐标；点击跳地图聚焦，可一键存入地点表
            const loc = m.loc;
            box.className = 'll-msg-loc';
            box.innerHTML = `
                <button type="button" class="ll-loc-card" title="在地图中查看">
                    <span class="ll-loc-pin">${svgIcon('pin', 18)}</span>
                    <span class="ll-loc-body"><b>${escapeHtml(loc.name || '位置')}</b>${loc.note ? `<small>${escapeHtml(loc.note)}</small>` : ''}</span>
                </button>
                <button type="button" class="ll-link-btn ll-loc-save">存为地点</button>
            `;
            const lc = box.querySelector('.ll-loc-card');
            if (lc) lc.onclick = () => {
                const found = focusGeoPlace(loc.placeId || '', loc.name || '');
                notify(found ? `已在地图中定位「${loc.name}」` : `「${loc.name}」不在地点表中，可点「存为地点」收进地图`, found ? 'map' : 'info');
                openAppByName('map');
            };
            const sv = box.querySelector('.ll-loc-save');
            if (sv) sv.onclick = () => {
                const st2 = getChatState();
                const p = upsertPlace(st2, { name: loc.name || '', kind: 'poi', note: loc.note || '' });
                if (p) { sv.textContent = '已存入'; sv.disabled = true; notify(`已存入地点表：「${p.name}」`); }
                else notify('存入失败：地点名为空', 'error');
            };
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
    if (pendingReplies.length > 0) {
        const tip = document.createElement('div');
        tip.className = 'll-msg-sys';
        tip.id = 'll-wc-typing-placeholder';
        tip.textContent = typingText;
        feed.appendChild(tip);
    }
    if (failedReply) {
        const failRow = document.createElement('div');
        failRow.className = 'll-msg-sys';
        failRow.id = 'll-wc-reply-failed';
        failRow.innerHTML = `<span>回复生成失败${failedReply.error ? `：${escapeHtml(String(failedReply.error).slice(0, 40))}` : ''}</span><button type="button" class="ll-link-btn" data-retry-reply>重试</button>`;
        failRow.querySelector('[data-retry-reply]').onclick = () => { retryAction(failedReply.id, getActiveChatId()); rerender(); };
        feed.appendChild(failRow);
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

    const rerollBtn = feed.querySelector('#ll-wc-reroll');
    if (rerollBtn) {
        rerollBtn.onclick = () => {
            const list = st.chats[contact.norm] || [];
            while (list.length > 0 && list[list.length - 1].sender === 'npc') list.pop();
            const prevUser = [...list].reverse().find((x) => x.sender === 'user');
            saveChatState();
            enqueuePendingAction('wechat.reply', {
                peerNorm: contact.norm,
                contactName: contact.name,
                userAction: sanitizeWeChatUserAction({
                    kind: 'text',
                    text: prevUser?.text || '继续刚才的话题',
                    summary: prevUser?.text || '重新回应',
                }),
            }, { chatId: getActiveChatId() });
            rerender();
        };
    }

    const openTransfer = async () => {
        const res = await openFormDialog({
            title: `向 ${contact.name} 转账`,
            fields: [
                { name: 'amount', label: `金额（余额 ${formatWorldMoney(st.wallet.balance, st.wallet.currency)}）`, type: 'number', value: '100', required: true },
                { name: 'note', label: '转账说明', value: '微信转账' },
            ],
            submitText: '确认转账',
        });
        if (!res || !Number.isFinite(res.amount) || res.amount <= 0) return;
        const paid = adjustWallet(-res.amount, `转账给${contact.name}`, { peer: contact.name });
        if (!paid.ok) { notify(paid.error, 'error'); return; }
        tryDirectWriteMvuBalance(paid.balance);
        submitWeChatUserMessage({
            chatId: getActiveChatId(), peerNorm: contact.norm, kind: 'transfer', amount: res.amount,
            text: res.note || '微信转账', transferStatus: 'pending',
            summary: `转账 ${formatWorldMoney(res.amount, st.wallet.currency)}`,
            mvuHint: `零钱减少 ${formatWorldMoney(res.amount, st.wallet.currency)}（转账给${contact.name}）`,
        });
        rerender();
    };
    mainEl.querySelector('#ll-wc-transfer').onclick = openTransfer;

    mountChatComposer(mainEl.querySelector('#ll-wc-composer-slot'), {
        placeholder: contact.status === 'blocked' ? '对方已拉黑' : `给 ${contact.name} 发消息…`,
        peerContact: contact, userName, allowTransfer: true, notify, onOpenTransfer: openTransfer,
        onSendText: (txt) => {
            submitWeChatUserMessage({ chatId: getActiveChatId(), peerNorm: contact.norm, kind: 'text', text: txt, summary: txt.slice(0, 40) });
            rerender();
        },
        onSendSticker: (stk) => {
            submitWeChatUserMessage({ chatId: getActiveChatId(), peerNorm: contact.norm, kind: 'sticker', sticker: stk, summary: `发了${stk.originCharacter}表情(${stk.caption})` });
            rerender();
        },
        onSendVoice: (v) => {
            submitWeChatUserMessage({
                chatId: getActiveChatId(), peerNorm: contact.norm, kind: 'voice', text: `[用户发来${v.durationSec}秒语音：「${v.text || '语音'}」]`,
                audioId: v.audioId, durationSec: v.durationSec, summary: `发语音：${(v.text || '').slice(0, 30)}`,
            });
            rerender();
        },
        onSendAttachment: (att, txt) => {
            const payload = attachmentToChatPayload(att, txt);
            if (!payload) return;
            submitWeChatUserMessage({
                chatId: getActiveChatId(), peerNorm: contact.norm,
                kind: payload.kind, imageThumb: payload.imageThumb || '', file: payload.file || null,
                text: payload.text, imageDataUrl: payload.modelDataUrl || '',
                summary: attachmentSummary(att),
            });
            rerender();
        },
    });
}

function renderMomentsPane(mainEl, { friends, userName, phoneMode, setSubView, rerender, notify, higHeader = false }) {
    const st = getChatState();
    const userAv = getBridgeCharacterAvatars(userName, 'user').mainRef;
    mainEl.innerHTML = `
        ${higHeader ? `<div class="ll-hig-subtoolbar"><span style="font-size:12px; color:var(--ll-muted);">好友动态</span><div class="ll-hig-nav-group">${higBtn('ll-mom-gen', 'arrowClockwise', '刷新动态')}${higBtn('ll-mom-post', 'squarePencil', '发动态')}</div></div>` : `
        <div class="ll-chat-head">
            <div style="display:flex; align-items:center; gap:8px;">
                ${phoneMode ? `<button type="button" class="ll-btn-xs" id="ll-mom-back">${svgIcon('chevLeft', 14)}发现</button>` : ''}
                <b>朋友圈</b>
            </div>
            <div style="display:flex; gap:6px;"><button type="button" class="ll-btn-xs" id="ll-mom-gen">刷新动态</button><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-mom-post">发动态</button></div>
        </div>`}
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
            } else {
                medBox.innerHTML = `<div class="ll-img-placeholder"><span>${escapeHtml((m.imagePrompt || '未配图').slice(0, 48))}</span>${m.imagePrompt ? `<button type="button" class="ll-btn-xs ll-btn-pri" data-gen>${svgIcon('sparkle', 12)} 生成配图</button>` : ''}${hasBubbleBridge() ? '<button type="button" class="ll-btn-xs" data-pick>从图库选</button>' : ''}</div>`;
                medBox.querySelector('[data-gen]')?.addEventListener('click', (e) => {
                    const b = e.currentTarget; b.disabled = true; b.textContent = '生成中…';
                    enqueueSceneImage({
                        scene: 'moments', prompt: m.imagePrompt,
                        onDone: (ref) => { m.imageRef = ref; saveChatState(); rerender(); },
                        onError: (err) => { notify(`生图失败：${err.message}`, 'error'); b.disabled = false; b.textContent = '生成配图'; },
                    });
                });
                medBox.querySelector('[data-pick]')?.addEventListener('click', async () => {
                    const ref = await pickGalleryImage();
                    if (ref) { m.imageRef = ref; saveChatState(); rerender(); notify('已选用图库配图'); }
                });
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
