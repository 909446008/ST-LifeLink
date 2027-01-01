/**
 * ST-LifeLink · 抖音 APP v3（Apple HIG 三端原生布局）
 * macOS 窗口内模拟：侧边栏 + Unified Toolbar + 视频网格 / 播放器
 * iPadOS：NavigationSplitView 双栏；iOS：底部 Tab Bar + 全屏沉浸视频流
 */

import { escapeHtml, getSTContext } from './utils.js';
import { getSettings, saveSettings } from './settings.js';
import { getChatState, saveChatState, recordPendingStoryEvent, registerSessionResetHook } from './storage.js';
import { enqueueViaTts, stopTtsPlayback } from './bridge-client.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { enqueueDouyinFeed, enqueueLiveDanmaku } from './gate-wiring.js';
import { svgIcon } from './ui-icons.js';
import { enqueueSceneImage, resolveMediaRef } from './media-store.js';
import { openShareToWeChatDialog } from './share-to-wechat.js';
import { attachUniversalUpload, attachmentSummary } from './attachment-bridge.js';
import {
    installHigStyles, higTier, higIcon, higToolbar, higSearch, higBtn, higRailBtn,
    higNavBar, higEmpty, higSegmented, openHigMenu, attachHigContextMenu,
    attachHigDividers, setHigPhoneTabs,
} from './ui-hig-kit.js';

let dyMode = 'feed';            // feed | following | live | search | me
let cmtDrawerOpen = false;
let dyPlayerOpen = false;
let dyPaused = false;
let dyQuery = '';
let dySideCollapsed = false;
let dyMobileTab = 'home';       // home | friends | messages | me
let dyMobileLive = false;
let dyHomeScope = 'recommend';  // recommend | following
registerSessionResetHook(() => {
    dyMode = 'feed'; cmtDrawerOpen = false; dyPlayerOpen = false; dyPaused = false;
    dyQuery = ''; dySideCollapsed = false; dyMobileTab = 'home'; dyMobileLive = false; dyHomeScope = 'recommend';
});

function coverStyle(v) {
    if (v.coverUrl) return `background-image:url("${escapeHtml(v.coverUrl)}")`;
    const hue = Math.abs(String(v.author || '').length * 47 + String(v.title || '').length * 31) % 360;
    return `background-image:linear-gradient(155deg, hsl(${hue} 42% 26%), hsl(${(hue + 48) % 360} 40% 15%) 62%, #0b0d14)`;
}

export function renderDouyinApp(root, { rerender, notify, openWeChatWith, setPhoneTabs = null }) {
    installHigStyles();
    const st = getChatState();
    const s = getSettings();
    const dy = st.douyin;
    const userName = getSTContext()?.name1 || '我';
    const tier = higTier(root);
    const inPhoneShell = Boolean(root.closest?.('#ll-overlay')?.classList.contains('ll-mode-phone'));
    const list = dy.videos || [];
    const idx = Math.max(0, Math.min(list.length - 1, Number(dy.activeIdx) || 0));
    const v = list[idx] || null;
    const chatId = getChatState() ? (window.SillyTavern?.getContext?.()?.chatId || '') : '';

    const refreshFeed = async (btn) => {
        if (btn) btn.disabled = true;
        try {
            const batch = await enqueueDouyinFeed(chatId);
            dy.videos = [...batch, ...(dy.videos || [])].slice(0, 20);
            dy.activeIdx = 0; cmtDrawerOpen = false; dyPlayerOpen = false; dyPaused = false;
            saveChatState(); rerender();
            const lim = Number(getSettings().autoGenImageLimit ?? 1);
            batch.slice(0, lim).forEach((vid) => {
                enqueueSceneImage({ scene: 'douyin', prompt: vid.sceneDesc, onDone: (ref) => { vid.coverUrl = ref; saveChatState(); rerender(); } });
            });
        } catch (err) { notify(`刷新失败：${err.message}`, 'error'); }
        finally { if (btn) btn.disabled = false; }
    };
    const toggleLike = (vid) => { vid.liked = !vid.liked; vid.likes += vid.liked ? 1 : -1; saveChatState(); rerender(); };
    const toggleFollow = (vid) => {
        vid.followed = !vid.followed;
        if (vid.followed) { recordPendingStoryEvent(`你在抖音关注了博主「${vid.author}」`, { type: 'douyin' }); syncPromptInjectionToST(); }
        saveChatState(); rerender();
    };
    const genCover = (vid, btn) => {
        if (btn) btn.disabled = true;
        enqueueSceneImage({
            scene: 'douyin', prompt: vid.sceneDesc,
            onDone: (ref) => { vid.coverUrl = ref; saveChatState(); rerender(); },
            onError: (err) => { notify(`生图失败：${err.message}`, 'error'); if (btn) btn.disabled = false; },
        });
    };
    const shareVideo = (vid) => openShareToWeChatDialog({
        source: 'douyin', title: vid.title, subtitle: `@${vid.author} · ${vid.bgm || '原声'}`, desc: vid.sceneDesc,
        allowPayForMe: false, openWeChatWith, rerender, notify,
    });
    const videoMenuItems = (vid) => [
        { id: 'like', label: vid.liked ? '取消点赞' : '点赞', icon: 'heart' },
        { id: 'share', label: '转发给微信好友', icon: 'squareAndArrowUp' },
        { id: 'copy', label: '复制链接', icon: 'link' },
        { id: 'cover', label: '生成封面', icon: 'sparkle' },
    ];
    const handleVideoMenu = (vid, id, btn) => {
        if (id === 'like') toggleLike(vid);
        else if (id === 'share') shareVideo(vid);
        else if (id === 'copy') {
            const link = `douyin://video/${encodeURIComponent(vid.author)}/${encodeURIComponent(vid.title)}`;
            if (navigator.clipboard?.writeText) navigator.clipboard.writeText(link).then(() => notify?.('已复制链接')).catch(() => notify?.('复制失败', 'error'));
            else notify?.('复制失败', 'error');
        } else if (id === 'cover') genCover(vid, btn);
    };

    const commentSheet = (vid) => {
        if (!cmtDrawerOpen) return '';
        return `<div class="ll-dy-sheet">
            <div class="ll-pane-head" style="margin-bottom:6px;"><b>评论 (${(vid.comments || []).length})</b><button type="button" class="ll-hig-btn" id="ll-dy-cclose" title="关闭" aria-label="关闭">${higIcon('xmark', 15)}</button></div>
            <div class="ll-dy-slist">${(vid.comments || []).length ? (vid.comments || []).map((c) => `<div class="ll-dm-line"><b>${escapeHtml(c.author)}：</b><span>${escapeHtml(c.text)}</span></div>`).join('') : higEmpty('暂无评论')}</div>
            <div style="display:flex; gap:6px; margin-top:8px;"><input class="ll-input" id="ll-dy-cin" placeholder="发条评论…" /><button type="button" class="ll-hig-btn" id="ll-dy-csend" title="发送" aria-label="发送">${higIcon('squareAndArrowUp', 16)}</button></div>
        </div>`;
    };
    const bindCommentSheet = (host, vid) => {
        if (!cmtDrawerOpen) return;
        host.querySelector('#ll-dy-cclose').onclick = () => { cmtDrawerOpen = false; rerender(); };
        const sendCmt = () => {
            const inp = host.querySelector('#ll-dy-cin'); if (!inp.value.trim()) return;
            vid.comments.push({ author: userName, text: inp.value.trim() });
            recordPendingStoryEvent(`你在抖音给「${vid.author}」评论：「${inp.value.trim().slice(0, 45)}」`, { type: 'douyin', tier: 'ambient' });
            saveChatState(); syncPromptInjectionToST(); rerender();
        };
        host.querySelector('#ll-dy-csend').onclick = sendCmt;
        const cin = host.querySelector('#ll-dy-cin');
        cin.onkeydown = (e) => { if (e.key === 'Enter') sendCmt(); };
        attachUniversalUpload(cin, (att) => {
            const txt = attachmentSummary(att, '评论');
            vid.comments.push({ author: userName, text: txt });
            recordPendingStoryEvent(`你在抖音${txt.slice(0, 60)}`, { type: 'douyin', tier: 'ambient' });
            saveChatState(); syncPromptInjectionToST(); rerender();
        }, { container: cin.parentElement, label: '附件' });
    };

    const videoRail = (vid, { immersive = false } = {}) => `
        <div class="${immersive ? 'll-dy-rail' : 'll-hig-player-rail'}">
            <button type="button" class="ll-dy-act ${vid.followed ? 'is-on' : ''}" id="ll-dy-fol">${vid.followed ? '已关注' : '关注'}</button>
            <button type="button" class="ll-dy-act ${vid.liked ? 'is-liked' : ''}" id="ll-dy-like" title="点赞">${higIcon('heart', 20)}<span>${vid.likes}</span></button>
            <button type="button" class="ll-dy-act" id="ll-dy-cmtbtn" title="评论">${higIcon('comment', 20)}<span>${(vid.comments || []).length}</span></button>
            <button type="button" class="ll-dy-act" id="ll-dy-share" title="转发给微信好友">${higIcon('squareAndArrowUp', 19)}<span>转发</span></button>
            <button type="button" class="ll-dy-act" id="ll-dy-cover" title="生成封面">${higIcon('sparkle', 18)}<span>封面</span></button>
            <button type="button" class="ll-dy-act" id="ll-dy-prev" title="上一条">${higIcon('chevUp', 18)}</button>
            <button type="button" class="ll-dy-act" id="ll-dy-next" title="下一条">${higIcon('chevDown', 18)}</button>
        </div>`;
    const bindVideoRail = (host, vid) => {
        host.querySelector('#ll-dy-prev').onclick = () => { dy.activeIdx = (idx - 1 + list.length) % list.length; cmtDrawerOpen = false; dyPaused = false; saveChatState(); rerender(); };
        host.querySelector('#ll-dy-next').onclick = () => { dy.activeIdx = (idx + 1) % list.length; cmtDrawerOpen = false; dyPaused = false; saveChatState(); rerender(); };
        host.querySelector('#ll-dy-like').onclick = () => toggleLike(vid);
        host.querySelector('#ll-dy-fol').onclick = () => toggleFollow(vid);
        host.querySelector('#ll-dy-cmtbtn').onclick = () => { cmtDrawerOpen = !cmtDrawerOpen; rerender(); };
        host.querySelector('#ll-dy-share').onclick = () => shareVideo(vid);
        host.querySelector('#ll-dy-cover').onclick = (e) => genCover(vid, e.currentTarget);
    };

    const paintLive = (container, { stacked = false } = {}) => {
        const room = dy.liveRoom;
        const topBar = stacked
            ? higNavBar({ title: room.title || '直播间', backLabel: '首页', backId: 'll-dy-live-back', trailing: higBtn('ll-dy-tts', 'speaker', '弹幕朗读', { active: Boolean(s.liveDanmakuTts) }) })
            : higToolbar({
                leading: higBtn('ll-dy-side-toggle', 'sidebarLeft', '显示/隐藏侧边栏'),
                title: room.title || '直播间',
                subtitle: `${room.viewers || 128} 人在线`,
                trailing: higBtn('ll-dy-tts', 'speaker', '弹幕朗读', { active: Boolean(s.liveDanmakuTts) })
                    + higBtn('ll-dy-stop', 'xmark', '静音')
                    + higBtn('ll-dy-wave', 'arrowClockwise', '来一波弹幕'),
            });
        container.innerHTML = `${topBar}
            <div class="ll-dy-live-stage" style="flex:1 1 auto; min-height:0;">
                <div class="ll-dy-live-head">
                    <span class="ll-live-pill">${higIcon('radio', 12)} LIVE</span>
                    <b>${escapeHtml(room.title || '深夜直播间')}</b>
                    <span class="ll-chip">${room.viewers || 128} 在线</span>
                    ${stacked ? '' : ''}
                </div>
                <div class="ll-dy-danmaku" id="ll-dy-dm"></div>
            </div>
            <div class="ll-chat-composer" style="flex:0 0 auto; border-top:1px solid var(--ll-border-soft);">
                <input class="ll-input" id="ll-dy-dmin" placeholder="发送直播弹幕…" />
                <button type="button" class="ll-hig-btn" id="ll-dy-dmsend" title="发送" aria-label="发送">${higIcon('squareAndArrowUp', 16)}</button>
            </div>`;
        const dmBox = container.querySelector('#ll-dy-dm');
        if (!room.danmaku?.length) dmBox.innerHTML = higEmpty('暂无弹幕');
        else { dmBox.innerHTML = room.danmaku.slice(-30).map((d) => `<div class="ll-dm-line"><b>${escapeHtml(d.user)}：</b><span>${escapeHtml(d.text)}</span></div>`).join(''); dmBox.scrollTop = dmBox.scrollHeight; }
        const pushBatch = (items) => {
            room.danmaku = [...(room.danmaku || []), ...items].slice(-60);
            room.viewers = Math.max(20, (room.viewers || 128) + Math.floor(Math.random() * 19) - 5);
            saveChatState(); rerender();
            if (getSettings().liveDanmakuTts) items.forEach((d) => enqueueViaTts({ name: d.user, gender: d.gender || 'unknown', text: `${d.user}说：${d.text}` }, { maxQueue: 6 }));
        };
        container.querySelector('#ll-dy-stop')?.addEventListener('click', () => stopTtsPlayback());
        container.querySelector('#ll-dy-tts').onclick = () => { s.liveDanmakuTts = !s.liveDanmakuTts; if (!s.liveDanmakuTts) stopTtsPlayback(); saveSettings(); rerender(); };
        const wave = container.querySelector('#ll-dy-wave');
        if (wave) wave.onclick = async (e) => {
            const btn = e.currentTarget; btn.disabled = true;
            try { pushBatch(await enqueueLiveDanmaku(room.title, '', chatId)); } catch (err) { notify(`生成失败：${err.message}`, 'error'); }
            finally { btn.disabled = false; }
        };
        const sendDm = async () => {
            const inp = container.querySelector('#ll-dy-dmin'); const txt = inp.value.trim(); if (!txt) return;
            inp.value = ''; room.danmaku.push({ user: userName, gender: 'unknown', text: txt }); saveChatState(); rerender();
            try { pushBatch(await enqueueLiveDanmaku(room.title, txt, chatId)); } catch { /* ignore */ }
        };
        container.querySelector('#ll-dy-dmsend').onclick = sendDm;
        const dmin = container.querySelector('#ll-dy-dmin');
        dmin.onkeydown = (e) => { if (e.key === 'Enter') sendDm(); };
        attachUniversalUpload(dmin, async (att) => {
            const txt = attachmentSummary(att, '发了');
            room.danmaku.push({ user: userName, gender: 'unknown', text: txt }); saveChatState(); rerender();
            try { pushBatch(await enqueueLiveDanmaku(room.title, txt, chatId)); } catch { /* ignore */ }
        }, { container: dmin.parentElement, label: '附件' });
        container.querySelector('#ll-dy-live-back')?.addEventListener('click', () => { dyMobileLive = false; stopTtsPlayback(); rerender(); });
    };

    const paintVideoGrid = (container, items, { title = '推荐' } = {}) => {
        const grid = document.createElement('div');
        grid.className = 'll-hig-video-grid';
        if (!items.length) {
            container.innerHTML = higEmpty('暂无推荐视频', '点工具栏刷新');
            return;
        }
        items.forEach((vid) => {
            const card = document.createElement('div');
            card.className = 'll-hig-video-card';
            card.innerHTML = `<div class="ll-hig-video-poster" style="${coverStyle(vid)}">
                    <span class="ll-hig-video-play">${higIcon('play', 18)}</span>
                    <div class="ll-hig-video-caption">${escapeHtml(vid.title || vid.sceneDesc || '')}</div>
                </div>
                <div class="ll-hig-video-meta"><b>@${escapeHtml(vid.author)}</b><span>${higIcon('heart', 12)} ${vid.likes || 0}</span></div>`;
            const setBg = (u) => { card.querySelector('.ll-hig-video-poster').style.backgroundImage = `url("${u}")`; };
            if (vid.coverUrl) { const imm = resolveMediaRef(vid.coverUrl, setBg); if (imm) setBg(imm); }
            card.onclick = () => { dy.activeIdx = list.indexOf(vid); dyPlayerOpen = true; dyPaused = false; cmtDrawerOpen = false; rerender(); };
            card.ondblclick = () => toggleLike(vid);
            attachHigContextMenu(card, videoMenuItems(vid), (id) => handleVideoMenu(vid, id));
            grid.appendChild(card);
        });
        container.innerHTML = '';
        container.appendChild(grid);
    };

    const paintDesktopPlayer = (container, vid) => {
        const frame = document.createElement('div');
        frame.className = 'll-hig-player-frame';
        frame.style.cssText = `${coverStyle(vid)}; background-size:cover; background-position:center;`;
        const setBg = (u) => { frame.style.backgroundImage = `linear-gradient(180deg, rgba(0,0,0,0.22), rgba(0,0,0,0.82)), url("${u}")`; frame.style.backgroundSize = 'cover'; frame.style.backgroundPosition = 'center'; };
        if (vid.coverUrl) { const imm = resolveMediaRef(vid.coverUrl, setBg); if (imm) setBg(imm); }
        frame.innerHTML = `<div class="ll-hig-player-ctrl">
                <div class="ll-hig-nav-group">
                    <button type="button" class="ll-hig-btn" id="ll-dy-backgrid" title="返回视频列表" aria-label="返回视频列表">${higIcon('chevLeft', 16)}</button>
                    <button type="button" class="ll-hig-btn" id="ll-dy-pause" title="${dyPaused ? '播放' : '暂停'}" aria-label="${dyPaused ? '播放' : '暂停'}">${higIcon(dyPaused ? 'play' : 'pause', 16)}</button>
                </div>
                <span class="ll-chip">${idx + 1} / ${list.length}</span>
            </div>
            <div class="ll-hig-player-foot">
                <div class="ll-dy-meta"><b>@${escapeHtml(vid.author)}</b><p>${escapeHtml(vid.title)}</p><small>${higIcon('music', 12)} ${escapeHtml(vid.bgm || '')}</small></div>
                ${videoRail(vid)}
            </div>`;
        const stage = document.createElement('div');
        stage.className = 'll-hig-player-stage';
        stage.appendChild(frame);
        container.innerHTML = '';
        container.appendChild(stage);
        container.insertAdjacentHTML('beforeend', commentSheet(vid));
        frame.querySelector('#ll-dy-backgrid').onclick = () => { dyPlayerOpen = false; rerender(); };
        frame.querySelector('#ll-dy-pause').onclick = () => { dyPaused = !dyPaused; rerender(); };
        frame.addEventListener('click', (e) => {
            if (e.target.closest('button')) return;
            dyPaused = !dyPaused; rerender();
        });
        frame.addEventListener('dblclick', (e) => {
            if (e.target.closest('button')) return;
            toggleLike(vid);
        });
        attachHigContextMenu(frame, [
            ...videoMenuItems(vid),
            { id: 'pause', label: dyPaused ? '继续播放' : '暂停播放', icon: dyPaused ? 'play' : 'pause' },
        ], (id) => { if (id === 'pause') { dyPaused = !dyPaused; rerender(); } else handleVideoMenu(vid, id); });
        bindVideoRail(container, vid);
        bindCommentSheet(container, vid);
    };

    // ===== iOS：底部 Tab Bar + 全屏沉浸式视频 =====
    if (tier === 'phone') {
        root.innerHTML = `<div class="ll-hig-app ll-dy-hig" data-hig="phone"><div class="ll-hig-detail" id="ll-dy-phone"></div></div>`;
        const host = root.querySelector('#ll-dy-phone');
        if (dyMobileLive) {
            const wrap = document.createElement('div'); wrap.className = 'll-hig-pane is-current';
            paintLive(wrap, { stacked: true }); host.appendChild(wrap);
            if (inPhoneShell) setHigPhoneTabs(setPhoneTabs, { visible: false });
            return;
        }
        if (dyMobileTab === 'home') {
            host.innerHTML = `<div class="ll-hig-pane is-current" data-pane="home">
                ${higNavBar({
                    title: '首页',
                    trailing: higBtn('ll-dy-live-entry', 'radio', '直播间') + higBtn('ll-dy-refresh', 'arrowClockwise', '刷推荐'),
                })}
                <div style="display:flex; justify-content:center; padding:6px 10px;">${higSegmented('ll-dy-scope', [{ id: 'recommend', label: '推荐' }, { id: 'following', label: '关注' }], dyHomeScope)}</div>
                <div class="ll-hig-immersive" id="ll-dy-immersive"></div>
            </div>`;
            const scoped = dyHomeScope === 'following' ? list.filter((x) => x.followed) : list;
            const cur = scoped[Math.min(idx, Math.max(0, scoped.length - 1))] || null;
            const im = host.querySelector('#ll-dy-immersive');
            if (!cur) im.innerHTML = higEmpty('暂无视频', '点右上角刷新');
            else {
                const frame = document.createElement('div');
                frame.className = 'll-hig-player-frame';
                frame.style.cssText = `${coverStyle(cur)}; background-size:cover; background-position:center;`;
                const setBg = (u) => { frame.style.backgroundImage = `linear-gradient(180deg, rgba(0,0,0,0.22), rgba(0,0,0,0.82)), url("${u}")`; frame.style.backgroundSize = 'cover'; frame.style.backgroundPosition = 'center'; };
                if (cur.coverUrl) { const imm = resolveMediaRef(cur.coverUrl, setBg); if (imm) setBg(imm); }
                frame.innerHTML = `<div class="ll-hig-player-foot">
                    <div class="ll-dy-meta"><b>@${escapeHtml(cur.author)}</b><p>${escapeHtml(cur.title)}</p><small>${higIcon('music', 12)} ${escapeHtml(cur.bgm || '')}</small></div>
                    ${videoRail(cur, { immersive: true })}
                </div>`;
                im.appendChild(frame);
                im.insertAdjacentHTML('beforeend', commentSheet(cur));
                frame.addEventListener('click', (e) => { if (!e.target.closest('button')) { dyPaused = !dyPaused; rerender(); } });
                frame.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) toggleLike(cur); });
                attachHigContextMenu(frame, videoMenuItems(cur), (id) => handleVideoMenu(cur, id));
                bindVideoRail(im, cur);
                bindCommentSheet(im, cur);
                // 下拉刷新：在沉浸区顶部下滑触发
                let startY = null;
                im.addEventListener('touchstart', (e) => { startY = e.touches?.[0]?.clientY ?? null; }, { passive: true });
                im.addEventListener('touchend', (e) => {
                    if (startY == null) return;
                    const endY = e.changedTouches?.[0]?.clientY ?? startY;
                    startY = null;
                    if (endY - startY > 90) refreshFeed();
                }, { passive: true });
            }
            host.querySelector('#ll-dy-live-entry').onclick = () => { dyMobileLive = true; stopTtsPlayback(); rerender(); };
            host.querySelector('#ll-dy-refresh').onclick = (e) => refreshFeed(e.currentTarget);
            host.querySelectorAll('[data-seg]').forEach((b) => { b.onclick = () => { dyHomeScope = b.dataset.seg; rerender(); }; });
        } else if (dyMobileTab === 'friends') {
            const followed = list.filter((x) => x.followed);
            host.innerHTML = `<div class="ll-hig-pane is-current">${higNavBar({ title: '朋友' })}<div class="ll-hig-list-scroll" id="ll-dy-follow"></div></div>`;
            const box = host.querySelector('#ll-dy-follow');
            if (!followed.length) box.innerHTML = higEmpty('暂无关注', '在推荐流中关注感兴趣的博主');
            followed.forEach((vid) => {
                const row = document.createElement('button'); row.type = 'button'; row.className = 'll-hig-row';
                row.innerHTML = `<span class="ll-hig-row-av is-round"></span><span class="ll-hig-row-main"><span class="ll-hig-row-title">@${escapeHtml(vid.author)}</span><span class="ll-hig-row-sub">${escapeHtml(vid.title || '')}</span></span>`;
                row.onclick = () => { dy.activeIdx = list.indexOf(vid); dyHomeScope = 'following'; dyMobileTab = 'home'; rerender(); };
                box.appendChild(row);
            });
        } else if (dyMobileTab === 'messages') {
            host.innerHTML = `<div class="ll-hig-pane is-current">${higNavBar({ title: '消息' })}${higEmpty('暂无消息')}</div>`;
        } else {
            const liked = list.filter((x) => x.liked).length;
            const followed = list.filter((x) => x.followed).length;
            host.innerHTML = `<div class="ll-hig-pane is-current">${higNavBar({ title: '我', trailing: higBtn('ll-dy-me-refresh', 'arrowClockwise', '刷新') })}
                <div class="ll-me-pane" style="flex:1 1 auto;">
                    <div class="ll-me-card"><b>@${escapeHtml(userName)}</b><small>抖音用户</small></div>
                    <div class="ll-hig-insp-block"><div class="ll-hig-insp-kv"><span>关注</span><b>${followed}</b></div><div class="ll-hig-insp-kv"><span>喜欢</span><b>${liked}</b></div><div class="ll-hig-insp-kv"><span>作品</span><b>${list.length}</b></div></div>
                </div></div>`;
            host.querySelector('#ll-dy-me-refresh').onclick = (e) => refreshFeed(e.currentTarget);
        }
        if (inPhoneShell) {
            setHigPhoneTabs(setPhoneTabs, {
                visible: !dyMobileLive,
                tabs: [
                    { id: 'home', label: '首页', icon: 'houseFill' },
                    { id: 'friends', label: '朋友', icon: 'person2' },
                    { id: 'messages', label: '消息', icon: 'bubbleFill' },
                    { id: 'me', label: '我', icon: 'personCropCircle' },
                ],
                active: dyMobileTab,
                onSelect: (id) => { dyMobileTab = id; dyMobileLive = false; cmtDrawerOpen = false; rerender(); },
            });
        }
        return;
    }

    // ===== macOS 窗口内模拟 / iPadOS NavigationSplitView =====
    const desktop = tier === 'desktop';
    const navs = [
        ['feed', 'houseFill', '推荐'],
        ['following', 'person2', '关注'],
        ['live', 'radio', '直播间'],
        ['search', 'magnifyingglass', '搜索'],
        ['me', 'personCropCircle', '我'],
    ];
    const appEl = document.createElement('div');
    appEl.className = 'll-hig-app ll-dy-hig';
    appEl.dataset.hig = tier;
    const rail = document.createElement('aside');
    rail.className = `ll-hig-rail${dySideCollapsed ? ' is-collapsed' : ''}`;
    rail.innerHTML = navs.map(([id, icon, label]) => higRailBtn(`ll-dy-nav-${id}`, icon, label, { active: dyMode === id })).join('')
        + `<div class="ll-hig-rail-foot">${higBtn('ll-dy-rail-collapse', 'sidebarLeft', '折叠侧边栏')}</div>`;
    const detail = document.createElement('section');
    detail.className = 'll-hig-detail';
    appEl.appendChild(rail);
    const dyDiv = document.createElement('div'); dyDiv.className = 'll-hig-divider'; dyDiv.dataset.resize = 'rail';
    appEl.appendChild(dyDiv);
    appEl.appendChild(detail);
    root.innerHTML = '';
    root.appendChild(appEl);
    attachHigDividers(appEl);
    rail.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => { dyMode = String(b.dataset.nav || '').replace(/^ll-dy-nav-/, ''); dyPlayerOpen = false; cmtDrawerOpen = false; stopTtsPlayback(); rerender(); }; });
    rail.querySelector('#ll-dy-rail-collapse').onclick = () => { dySideCollapsed = !dySideCollapsed; rerender(); };

    const toolbarTrailing = higBtn('ll-dy-refresh', 'arrowClockwise', '刷推荐')
        + (desktop ? higBtn('ll-dy-desktop-more', 'ellipsis', '更多') : '')
        + higBtn('ll-dy-side-toggle', 'sidebarLeft', '显示/隐藏侧边栏');
    const toolbar = higToolbar({ leading: '', center: higSearch('ll-dy-search', '搜索视频', dyQuery), trailing: toolbarTrailing });

    if (dyMode === 'live') {
        paintLive(detail, { stacked: false });
    } else {
        detail.innerHTML = toolbar;
        const body = document.createElement('div');
        body.style.cssText = 'flex:1 1 auto; min-height:0; display:flex; flex-direction:column; overflow:hidden;';
        detail.appendChild(body);
        detail.querySelector('#ll-dy-refresh').onclick = (e) => refreshFeed(e.currentTarget);
        const bindSideToggle = (btn) => {
            if (!btn) return;
            btn.onclick = () => {
                rail.style.display = rail.style.display === 'none' ? '' : 'none';
                const div = appEl.querySelector('.ll-hig-divider[data-resize="rail"]');
                if (div) div.style.display = rail.style.display === 'none' ? 'none' : '';
            };
        };
        bindSideToggle(detail.querySelector('#ll-dy-side-toggle'));
        const qi = detail.querySelector('#ll-dy-search');
        qi.oninput = () => { dyQuery = qi.value.trim(); if (dyQuery) dyMode = 'search'; rerender(); };
        detail.querySelector('#ll-dy-desktop-more')?.addEventListener('click', (e) => openHigMenu({
            x: e.clientX, y: e.clientY,
            items: [{ id: 'coll', label: dySideCollapsed ? '展开侧边栏' : '收起侧边栏', icon: 'sidebarLeft' }, { id: 'refresh', label: '刷新推荐', icon: 'arrowClockwise' }],
            onPick: (id) => { if (id === 'coll') { dySideCollapsed = !dySideCollapsed; rerender(); } else refreshFeed(); },
        }));

        if (dyMode === 'me') {
            const liked = list.filter((x) => x.liked).length;
            const followed = list.filter((x) => x.followed).length;
            body.innerHTML = `<div class="ll-me-pane" style="flex:1 1 auto;">
                <div class="ll-me-card"><b>@${escapeHtml(userName)}</b><small>抖音用户</small></div>
                <div class="ll-hig-insp-block"><div class="ll-hig-insp-kv"><span>关注</span><b>${followed}</b></div><div class="ll-hig-insp-kv"><span>喜欢</span><b>${liked}</b></div><div class="ll-hig-insp-kv"><span>推荐视频</span><b>${list.length}</b></div></div>
            </div>`;
        } else {
            const items = dyMode === 'following' ? list.filter((x) => x.followed)
                : dyMode === 'search' ? list.filter((x) => !dyQuery || `${x.author} ${x.title} ${x.sceneDesc}`.includes(dyQuery))
                    : list;
            if (dyPlayerOpen && v && !dyQuery) paintDesktopPlayer(body, v);
            else paintVideoGrid(body, items, { title: dyMode === 'following' ? '关注' : '推荐' });
        }
    }
}
