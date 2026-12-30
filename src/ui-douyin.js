/**
 * ST-LifeLink · 抖音 APP（竖屏剧情短视频流 + Metheus/NAI 自动出封面 + 直播间弹幕语音播报）
 */

import { escapeHtml, getSTContext } from './utils.js';
import { getSettings, saveSettings } from './settings.js';
import { getChatState, saveChatState, recordPendingStoryEvent } from './storage.js';
import { enqueueViaTts, stopTtsPlayback, generateCoverViaBridge, hasBubbleBridge } from './bridge-client.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { generateDouyinFeed, generateLiveDanmakuBatch } from './community-engine.js';

let dyMode = 'feed'; // feed | live

export function renderDouyinApp(root, { rerender, notify }) {
    const st = getChatState();
    const s = getSettings();
    const dy = st.douyin;
    const userName = getSTContext()?.name1 || '我';

    root.innerHTML = `
        <div class="ll-pane" style="padding:0; gap:0; overflow:hidden;">
            <div class="ll-chat-head">
                <div class="ll-sub-tabs" style="border:none; padding:0;">
                    <button type="button" class="ll-stab ${dyMode === 'feed' ? 'active' : ''}" data-dm="feed">推荐视频</button>
                    <button type="button" class="ll-stab ${dyMode === 'live' ? 'active' : ''}" data-dm="live">直播间</button>
                </div>
                <div style="display:flex; gap:6px;">
                    ${dyMode === 'feed' ? '<button type="button" class="ll-btn-xs ll-btn-pri" id="ll-dy-more">刷推荐</button>' : `<button type="button" class="ll-btn-xs ${s.liveDanmakuTts ? 'll-btn-pri' : ''}" id="ll-dy-tts">弹幕朗读:${s.liveDanmakuTts ? '开' : '关'}</button>`}
                </div>
            </div>
            <div id="ll-dy-body" style="flex:1 1 auto; min-height:0; display:flex; flex-direction:column; overflow:hidden;"></div>
        </div>
    `;
    root.querySelectorAll('[data-dm]').forEach((b) => { b.onclick = () => { dyMode = b.dataset.dm; stopTtsPlayback(); rerender(); }; });
    const body = root.querySelector('#ll-dy-body');

    if (dyMode === 'live') {
        const room = dy.liveRoom;
        const ttsBtn = root.querySelector('#ll-dy-tts');
        if (ttsBtn) ttsBtn.onclick = () => { s.liveDanmakuTts = !s.liveDanmakuTts; if (!s.liveDanmakuTts) stopTtsPlayback(); saveSettings(); rerender(); };

        body.innerHTML = `
            <div class="ll-dy-live-stage">
                <div class="ll-dy-live-head">
                    <b>🔴 ${escapeHtml(room.title || '深夜直播间')}</b>
                    <span class="ll-chip">${room.viewers || 128} 人在线</span>
                    <button type="button" class="ll-btn-xs" id="ll-dy-wave">来一波弹幕</button>
                    <button type="button" class="ll-btn-xs" id="ll-dy-stop">静音</button>
                </div>
                <div class="ll-dy-danmaku" id="ll-dy-dm"></div>
            </div>
            <div class="ll-chat-composer">
                <input class="ll-input" id="ll-dy-dmin" placeholder="发送直播弹幕…" />
                <button type="button" class="ll-btn-pri" id="ll-dy-dmsend">发弹幕</button>
            </div>
        `;
        const dmBox = body.querySelector('#ll-dy-dm');
        if (!room.danmaku || room.danmaku.length === 0) {
            dmBox.innerHTML = '<div class="ll-empty-sm">点「来一波弹幕」或发一条弹幕开播，开启弹幕朗读后将按观众声线排队念出</div>';
        } else {
            dmBox.innerHTML = room.danmaku.slice(-30).map((d) => `<div class="ll-dm-line"><b>${escapeHtml(d.user)}：</b><span>${escapeHtml(d.text)}</span></div>`).join('');
            dmBox.scrollTop = dmBox.scrollHeight;
        }
        const pushBatch = (list) => {
            room.danmaku = [...(room.danmaku || []), ...list].slice(-60);
            room.viewers = Math.max(20, (room.viewers || 128) + Math.floor(Math.random() * 19) - 5);
            saveChatState(); rerender();
            if (getSettings().liveDanmakuTts) {
                for (const d of list) {
                    enqueueViaTts({ name: d.user, gender: d.gender || 'unknown', text: `${d.user}说：${d.text}` }, { maxQueue: 6 });
                }
            }
        };
        body.querySelector('#ll-dy-stop').onclick = () => stopTtsPlayback();
        body.querySelector('#ll-dy-wave').onclick = async (e) => {
            const btn = e.currentTarget; btn.disabled = true; btn.textContent = '刷屏中…';
            try { pushBatch(await generateLiveDanmakuBatch(room.title)); }
            catch (err) { notify(`弹幕生成失败：${err.message}`, 'error'); }
            finally { btn.disabled = false; btn.textContent = '来一波弹幕'; }
        };
        const sendDm = async () => {
            const inp = body.querySelector('#ll-dy-dmin');
            const txt = inp.value.trim();
            if (!txt) return;
            inp.value = '';
            room.danmaku.push({ user: userName, gender: 'unknown', text: txt });
            saveChatState(); rerender();
            try { pushBatch(await generateLiveDanmakuBatch(room.title, txt)); } catch { /* ignore */ }
        };
        body.querySelector('#ll-dy-dmsend').onclick = sendDm;
        body.querySelector('#ll-dy-dmin').onkeydown = (e) => { if (e.key === 'Enter') sendDm(); };
        return;
    }

    // 推荐视频流
    root.querySelector('#ll-dy-more').onclick = async (e) => {
        const btn = e.currentTarget; btn.disabled = true; btn.textContent = '加载中…';
        try {
            const batch = await generateDouyinFeed();
            dy.videos = [...batch, ...(dy.videos || [])].slice(0, 20);
            dy.activeIdx = 0;
            saveChatState(); rerender();
        } catch (err) { notify(`刷新失败：${err.message}`, 'error'); }
        finally { btn.disabled = false; btn.textContent = '刷推荐'; }
    };

    const list = dy.videos || [];
    if (list.length === 0) {
        body.innerHTML = '<div class="ll-empty">暂无推荐视频，点右上角「刷推荐」开始刷同城吃瓜与日常</div>';
        return;
    }
    const idx = Math.max(0, Math.min(list.length - 1, Number(dy.activeIdx) || 0));
    const v = list[idx];
    body.innerHTML = `
        <div class="ll-dy-card" style="${v.coverUrl ? `background-image:linear-gradient(180deg,rgba(0,0,0,.15),rgba(0,0,0,.78)),url('${v.coverUrl}'); background-size:cover; background-position:center;` : ''}">
            <div class="ll-dy-scene">${escapeHtml(v.sceneDesc)}</div>
            <div class="ll-dy-foot">
                <div class="ll-dy-meta">
                    <b>@${escapeHtml(v.author)}</b>
                    <p>${escapeHtml(v.title)}</p>
                    <small>🎵 ${escapeHtml(v.bgm)}</small>
                </div>
                <div class="ll-dy-rail">
                    <button type="button" class="ll-btn-xs ${v.followed ? 'll-btn-pri' : ''}" id="ll-dy-fol">${v.followed ? '已关注' : '关注'}</button>
                    <button type="button" class="ll-btn-xs ${v.liked ? 'll-btn-pri' : ''}" id="ll-dy-like">♥ ${v.likes}</button>
                    ${hasBubbleBridge() ? '<button type="button" class="ll-btn-xs" id="ll-dy-cover">画封面</button>' : ''}
                    <button type="button" class="ll-btn-xs" id="ll-dy-prev">上一条</button>
                    <button type="button" class="ll-btn-xs" id="ll-dy-next">下一条</button>
                </div>
            </div>
        </div>
        <div class="ll-dy-cmts">
            <div class="ll-sec-title" style="margin:0 0 6px;">热评 (${(v.comments || []).length})</div>
            ${(v.comments || []).map((c) => `<div class="ll-dm-line"><b>${escapeHtml(c.author)}：</b><span>${escapeHtml(c.text)}</span></div>`).join('')}
            <div style="display:flex; gap:6px; margin-top:8px;">
                <input class="ll-input" id="ll-dy-cin" placeholder="发条评论…" />
                <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-dy-csend">评论</button>
            </div>
        </div>
    `;
    body.querySelector('#ll-dy-prev').onclick = () => { dy.activeIdx = (idx - 1 + list.length) % list.length; saveChatState(); rerender(); };
    body.querySelector('#ll-dy-next').onclick = () => { dy.activeIdx = (idx + 1) % list.length; saveChatState(); rerender(); };
    body.querySelector('#ll-dy-like').onclick = () => { v.liked = !v.liked; v.likes += v.liked ? 1 : -1; saveChatState(); rerender(); };
    body.querySelector('#ll-dy-fol').onclick = () => {
        v.followed = !v.followed;
        if (v.followed) { recordPendingStoryEvent(`你在抖音关注了博主「${v.author}」`, { type: 'douyin' }); syncPromptInjectionToST(); }
        saveChatState(); rerender();
    };
    const covBtn = body.querySelector('#ll-dy-cover');
    if (covBtn) {
        covBtn.onclick = async () => {
            covBtn.disabled = true; covBtn.textContent = '绘制中…';
            try { v.coverUrl = await generateCoverViaBridge(`竖屏电影质感封面，${v.sceneDesc}`); saveChatState(); rerender(); }
            catch (err) { notify(`生图失败：${err.message}`, 'error'); covBtn.disabled = false; covBtn.textContent = '画封面'; }
        };
    }
    body.querySelector('#ll-dy-csend').onclick = () => {
        const inp = body.querySelector('#ll-dy-cin');
        if (!inp.value.trim()) return;
        v.comments.push({ author: userName, text: inp.value.trim() });
        recordPendingStoryEvent(`你在抖音给「${v.author}」的视频评论：「${inp.value.trim().slice(0, 45)}」`, { type: 'douyin' });
        saveChatState(); syncPromptInjectionToST(); rerender();
    };
}
