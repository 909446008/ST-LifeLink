/**
 * ST-LifeLink · 抖音 APP v2.1（9:16 沉浸式满屏流 + 底部滑出评论抽屉 + 自动配额封面生图 + 直播弹幕朗读）
 */

import { escapeHtml, getSTContext } from './utils.js';
import { getSettings, saveSettings } from './settings.js';
import { getChatState, saveChatState, recordPendingStoryEvent, registerSessionResetHook } from './storage.js';
import { enqueueViaTts, stopTtsPlayback } from './bridge-client.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { generateDouyinFeed, generateLiveDanmakuBatch } from './community-engine.js';
import { enqueueDouyinFeed, enqueueLiveDanmaku } from './gate-wiring.js';
import { svgIcon } from './ui-icons.js';
import { enqueueSceneImage, resolveMediaRef } from './media-store.js';
import { openShareToWeChatDialog } from './share-to-wechat.js';
import { attachUniversalUpload, attachmentSummary } from './attachment-bridge.js';

let dyMode = 'feed';
let cmtDrawerOpen = false;
registerSessionResetHook(() => { dyMode = 'feed'; cmtDrawerOpen = false; });

export function renderDouyinApp(root, { rerender, notify, openWeChatWith }) {
    const st = getChatState();
    const s = getSettings();
    const dy = st.douyin;
    const userName = getSTContext()?.name1 || '我';

    root.innerHTML = `
        <div class="ll-pane" style="padding:0; gap:0; overflow:hidden;">
            <div class="ll-chat-head">
                <div class="ll-sub-tabs" style="border:none; padding:0;">
                    <button type="button" class="ll-stab ${dyMode === 'feed' ? 'active' : ''}" data-dm="feed">推荐</button>
                    <button type="button" class="ll-stab ${dyMode === 'live' ? 'active' : ''}" data-dm="live">直播间</button>
                </div>
                <div style="display:flex; gap:6px;">
                    ${dyMode === 'feed' ? '<button type="button" class="ll-btn-xs ll-btn-pri" id="ll-dy-more">刷推荐</button>' : `<button type="button" class="ll-btn-xs ${s.liveDanmakuTts ? 'll-btn-pri' : ''}" id="ll-dy-tts">弹幕朗读:${s.liveDanmakuTts ? '开' : '关'}</button>`}
                </div>
            </div>
            <div id="ll-dy-body" style="flex:1 1 auto; min-height:0; display:flex; flex-direction:column; position:relative; overflow:hidden;"></div>
        </div>
    `;
    root.querySelectorAll('[data-dm]').forEach((b) => { b.onclick = () => { dyMode = b.dataset.dm; cmtDrawerOpen = false; stopTtsPlayback(); rerender(); }; });
    const body = root.querySelector('#ll-dy-body');

    if (dyMode === 'live') {
        const room = dy.liveRoom;
        const ttsBtn = root.querySelector('#ll-dy-tts');
        if (ttsBtn) ttsBtn.onclick = () => { s.liveDanmakuTts = !s.liveDanmakuTts; if (!s.liveDanmakuTts) stopTtsPlayback(); saveSettings(); rerender(); };
        body.innerHTML = `
            <div class="ll-dy-live-stage">
                <div class="ll-dy-live-head">
                    <span class="ll-live-pill">${svgIcon('radio', 12)} LIVE</span>
                    <b>${escapeHtml(room.title || '深夜直播间')}</b>
                    <span class="ll-chip">${room.viewers || 128} 在线</span>
                    <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-dy-wave">来一波弹幕</button>
                    <button type="button" class="ll-btn-xs" id="ll-dy-stop">静音</button>
                </div>
                <div class="ll-dy-danmaku" id="ll-dy-dm"></div>
            </div>
            <div class="ll-chat-composer">
                <input class="ll-input" id="ll-dy-dmin" placeholder="发送直播弹幕…" />
                <button type="button" class="ll-btn-pri" id="ll-dy-dmsend">发送</button>
            </div>
        `;
        const dmBox = body.querySelector('#ll-dy-dm');
        if (!room.danmaku?.length) dmBox.innerHTML = '<div class="ll-empty-sm">暂无弹幕</div>';
        else { dmBox.innerHTML = room.danmaku.slice(-30).map((d) => `<div class="ll-dm-line"><b>${escapeHtml(d.user)}：</b><span>${escapeHtml(d.text)}</span></div>`).join(''); dmBox.scrollTop = dmBox.scrollHeight; }
        const pushBatch = (list) => {
            room.danmaku = [...(room.danmaku || []), ...list].slice(-60);
            room.viewers = Math.max(20, (room.viewers || 128) + Math.floor(Math.random() * 19) - 5);
            saveChatState(); rerender();
            if (getSettings().liveDanmakuTts) list.forEach((d) => enqueueViaTts({ name: d.user, gender: d.gender || 'unknown', text: `${d.user}说：${d.text}` }, { maxQueue: 6 }));
        };
        body.querySelector('#ll-dy-stop').onclick = () => stopTtsPlayback();
        body.querySelector('#ll-dy-wave').onclick = async (e) => {
            const btn = e.currentTarget; btn.disabled = true; btn.textContent = '刷屏中…';
            try { pushBatch(await enqueueLiveDanmaku(room.title, '', chatId)); } catch (err) { notify(`生成失败：${err.message}`, 'error'); }
            finally { btn.disabled = false; btn.textContent = '来一波弹幕'; }
        };
        const sendDm = async () => {
            const inp = body.querySelector('#ll-dy-dmin'); const txt = inp.value.trim(); if (!txt) return;
            inp.value = ''; room.danmaku.push({ user: userName, gender: 'unknown', text: txt }); saveChatState(); rerender();
            try { pushBatch(await enqueueLiveDanmaku(room.title, txt, chatId)); } catch { /* ignore */ }
        };
        body.querySelector('#ll-dy-dmsend').onclick = sendDm;
        const dmin = body.querySelector('#ll-dy-dmin');
        dmin.onkeydown = (e) => { if (e.key === 'Enter') sendDm(); };
        attachUniversalUpload(dmin, async (att) => {
            const txt = attachmentSummary(att, '发了');
            room.danmaku.push({ user: userName, gender: 'unknown', text: txt }); saveChatState(); rerender();
            try { pushBatch(await enqueueLiveDanmaku(room.title, txt, chatId)); } catch { /* ignore */ }
        }, { container: dmin.parentElement, label: '附件' });
        return;
    }

    root.querySelector('#ll-dy-more').onclick = async (e) => {
        const btn = e.currentTarget; btn.disabled = true; btn.textContent = '加载中…';
        try {
            const batch = await enqueueDouyinFeed(chatId);
            dy.videos = [...batch, ...(dy.videos || [])].slice(0, 20);
            dy.activeIdx = 0; cmtDrawerOpen = false;
            saveChatState(); rerender();
            const lim = Number(getSettings().autoGenImageLimit ?? 1);
            batch.slice(0, lim).forEach((vid) => {
                enqueueSceneImage({ scene: 'douyin', prompt: vid.sceneDesc, onDone: (ref) => { vid.coverUrl = ref; saveChatState(); rerender(); } });
            });
        } catch (err) { notify(`刷新失败：${err.message}`, 'error'); }
        finally { btn.disabled = false; btn.textContent = '刷推荐'; }
    };

    const list = dy.videos || [];
    if (!list.length) { body.innerHTML = '<div class="ll-empty">暂无推荐视频</div>'; return; }
    const idx = Math.max(0, Math.min(list.length - 1, Number(dy.activeIdx) || 0));
    const v = list[idx];

    body.innerHTML = `
        <div class="ll-dy-full" id="ll-dy-card">
            <div class="ll-dy-scene">${escapeHtml(v.sceneDesc)}</div>
            <div class="ll-dy-foot">
                <div class="ll-dy-meta">
                    <b>@${escapeHtml(v.author)}</b>
                    <p>${escapeHtml(v.title)}</p>
                    <small>${svgIcon('music', 12)} ${escapeHtml(v.bgm)}</small>
                </div>
                <div class="ll-dy-rail">
                    <button type="button" class="ll-dy-act ${v.followed ? 'is-on' : ''}" id="ll-dy-fol">${v.followed ? '已关' : '关注'}</button>
                    <button type="button" class="ll-dy-act ${v.liked ? 'is-liked' : ''}" id="ll-dy-like">${svgIcon('heart', 18)}<span>${v.likes}</span></button>
                    <button type="button" class="ll-dy-act" id="ll-dy-cmtbtn">${svgIcon('comment', 18)}<span>${(v.comments || []).length}</span></button>
                    <button type="button" class="ll-dy-act" id="ll-dy-share" title="转发给微信好友"><span>转发</span></button>
                    <button type="button" class="ll-dy-act" id="ll-dy-cover">${svgIcon('sparkle', 17)}<span>封面</span></button>
                    <button type="button" class="ll-dy-act" id="ll-dy-prev" title="上一条">${svgIcon('chevUp', 18)}</button>
                    <button type="button" class="ll-dy-act" id="ll-dy-next" title="下一条">${svgIcon('chevDown', 18)}</button>
                </div>
            </div>
        </div>
        ${cmtDrawerOpen ? `
            <div class="ll-dy-sheet">
                <div class="ll-pane-head" style="margin-bottom:6px;"><b>评论 (${(v.comments || []).length})</b><button type="button" class="ll-close" id="ll-dy-cclose">×</button></div>
                <div class="ll-dy-slist">${(v.comments || []).map((c) => `<div class="ll-dm-line"><b>${escapeHtml(c.author)}：</b><span>${escapeHtml(c.text)}</span></div>`).join('')}</div>
                <div style="display:flex; gap:6px; margin-top:8px;"><input class="ll-input" id="ll-dy-cin" placeholder="发条评论…" /><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-dy-csend">发送</button></div>
            </div>
        ` : ''}
    `;

    const cardEl = body.querySelector('#ll-dy-card');
    if (v.coverUrl) {
        const setBg = (u) => { cardEl.style.backgroundImage = `linear-gradient(180deg, rgba(0,0,0,0.22), rgba(0,0,0,0.82)), url("${u}")`; cardEl.style.backgroundSize = 'cover'; cardEl.style.backgroundPosition = 'center'; };
        const imm = resolveMediaRef(v.coverUrl, setBg); if (imm) setBg(imm);
    }

    body.querySelector('#ll-dy-prev').onclick = () => { dy.activeIdx = (idx - 1 + list.length) % list.length; cmtDrawerOpen = false; saveChatState(); rerender(); };
    body.querySelector('#ll-dy-next').onclick = () => { dy.activeIdx = (idx + 1) % list.length; cmtDrawerOpen = false; saveChatState(); rerender(); };
    body.querySelector('#ll-dy-like').onclick = () => { v.liked = !v.liked; v.likes += v.liked ? 1 : -1; saveChatState(); rerender(); };
    body.querySelector('#ll-dy-fol').onclick = () => {
        v.followed = !v.followed;
        if (v.followed) { recordPendingStoryEvent(`你在抖音关注了博主「${v.author}」`, { type: 'douyin' }); syncPromptInjectionToST(); }
        saveChatState(); rerender();
    };
    body.querySelector('#ll-dy-cmtbtn').onclick = () => { cmtDrawerOpen = !cmtDrawerOpen; rerender(); };
    body.querySelector('#ll-dy-share').onclick = () => openShareToWeChatDialog({
        source: 'douyin', title: v.title, subtitle: `@${v.author} · ${v.bgm || '原声'}`, desc: v.sceneDesc,
        allowPayForMe: false, openWeChatWith, rerender, notify,
    });
    body.querySelector('#ll-dy-cover').onclick = (e) => {
        const b = e.currentTarget; b.disabled = true;
        enqueueSceneImage({
            scene: 'douyin', prompt: v.sceneDesc,
            onDone: (ref) => { v.coverUrl = ref; saveChatState(); rerender(); },
            onError: (err) => { notify(`生图失败：${err.message}`, 'error'); b.disabled = false; },
        });
    };
    if (cmtDrawerOpen) {
        body.querySelector('#ll-dy-cclose').onclick = () => { cmtDrawerOpen = false; rerender(); };
        const sendCmt = () => {
            const inp = body.querySelector('#ll-dy-cin'); if (!inp.value.trim()) return;
            v.comments.push({ author: userName, text: inp.value.trim() });
            recordPendingStoryEvent(`你在抖音给「${v.author}」评论：「${inp.value.trim().slice(0, 45)}」`, { type: 'douyin', tier: 'ambient' });
            saveChatState(); syncPromptInjectionToST(); rerender();
        };
        body.querySelector('#ll-dy-csend').onclick = sendCmt;
        const cin = body.querySelector('#ll-dy-cin');
        cin.onkeydown = (e) => { if (e.key === 'Enter') sendCmt(); };
        attachUniversalUpload(cin, (att) => {
            const txt = attachmentSummary(att, '评论');
            v.comments.push({ author: userName, text: txt });
            recordPendingStoryEvent(`你在抖音${txt.slice(0, 60)}`, { type: 'douyin', tier: 'ambient' });
            saveChatState(); syncPromptInjectionToST(); rerender();
        }, { container: cin.parentElement, label: '附件' });
    }
}
