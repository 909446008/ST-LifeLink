/**
 * ST-LifeLink · 贴吧 APP v3（Apple HIG 三端原生布局）
 * macOS 三栏 NSSplitView：吧侧边栏 + 帖子列表 + 帖子内容
 * iPadOS NavigationSplitView 双栏；iOS 底部 Tab Bar + 吧/帖子/详情三级压栈
 */

import { escapeHtml, getSTContext, uid } from './utils.js';
import { getSettings } from './settings.js';
import { getChatState, saveChatState, recordPendingStoryEvent, registerSessionResetHook } from './storage.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { enqueueTiebaFeed, enqueueTiebaReplies } from './gate-wiring.js';
import { openFormDialog, openImageLightbox } from './ui-dialog.js';
import { enqueueSceneImage, resolveMediaRef } from './media-store.js';
import { openShareToWeChatDialog } from './share-to-wechat.js';
import { attachUniversalUpload, attachmentSummary } from './attachment-bridge.js';
import {
    installHigStyles, higTier, higIcon, higToolbar, higSearch, higBtn,
    higNavBar, higEmpty, higSegmented, openHigMenu, attachHigContextMenu,
    attachHigDividers, setHigPhoneTabs,
} from './ui-hig-kit.js';

let activePostId = '';
let onlyAuthor = false;
let tbSort = 'latest';
let tbQuery = '';
let tbSidebarIconOnly = false;
let tbMobileTab = 'home';       // home | bars | messages | me
let tbMobileStage = 'bars';     // bars | posts | detail
const recentBars = [];
const signedBars = new Set();
const favPosts = new Set();

registerSessionResetHook(() => {
    activePostId = ''; onlyAuthor = false; tbSort = 'latest'; tbQuery = '';
    tbSidebarIconOnly = false; tbMobileTab = 'home'; tbMobileStage = 'bars';
    recentBars.length = 0; signedBars.clear(); favPosts.clear();
});

function mountPostPhoto(box, post, rerender, notify) {
    if (!box) return;
    if (post.imageRef) {
        const show = (u) => { box.innerHTML = `<img class="ll-mom-photo" src="${escapeHtml(u)}" alt="" />`; box.querySelector('img').onclick = () => openImageLightbox(u, post.title); };
        const imm = resolveMediaRef(post.imageRef, show); if (imm) show(imm);
    } else if (post.imagePrompt) {
        box.innerHTML = `<div class="ll-img-placeholder"><span>${escapeHtml(post.imagePrompt.slice(0, 50))}</span><button type="button" class="ll-btn-xs ll-btn-pri" data-gen>${higIcon('sparkle', 12)} 生成配图</button></div>`;
        box.querySelector('[data-gen]').onclick = (e) => {
            e.stopPropagation();
            const b = e.currentTarget; b.disabled = true; b.textContent = '生成中…';
            enqueueSceneImage({
                scene: 'tieba', prompt: post.imagePrompt,
                onDone: (ref) => { post.imageRef = ref; saveChatState(); rerender(); },
                onError: (err) => { notify(`生图失败：${err.message}`, 'error'); b.disabled = false; b.textContent = '生成配图'; },
            });
        };
    }
}

function barLevel(posts, bar) {
    return Math.max(1, 1 + Math.floor(posts.filter((p) => p.bar === bar).length / 5));
}

function sortedPosts(posts, bar) {
    const list = posts.filter((p) => p.bar === bar);
    return tbSort === 'hot'
        ? [...list].sort((a, b) => ((b.likes || 0) + (b.replies || []).length * 2) - ((a.likes || 0) + (a.replies || []).length * 2))
        : list;
}

export function renderTiebaApp(root, { rerender, notify, openWeChatWith, setPhoneTabs = null }) {
    installHigStyles();
    const st = getChatState();
    const tb = st.tieba;
    const userName = getSTContext()?.name1 || '我';
    const tier = higTier(root);
    const inPhoneShell = Boolean(root.closest?.('#ll-overlay')?.classList.contains('ll-mode-phone'));

    if (!Array.isArray(tb.bars) || !tb.bars.length) tb.bars = ['都市吃瓜吧'];
    if (!tb.bars.includes(tb.activeBar)) tb.activeBar = tb.bars[0];
    if (!recentBars.includes(tb.activeBar)) { recentBars.unshift(tb.activeBar); if (recentBars.length > 5) recentBars.pop(); }

    const curPost = tb.posts.find((p) => p.id === activePostId) || null;
    const barPosts = sortedPosts(tb.posts, tb.activeBar);
    const filteredPosts = barPosts.filter((p) => !tbQuery || p.title.includes(tbQuery) || p.content.includes(tbQuery) || p.author.includes(tbQuery));

    const openCreateBar = async () => {
        const res = await openFormDialog({ title: '新建贴吧', fields: [{ name: 'n', label: '贴吧名称', placeholder: '如：校园表白吧', required: true }], submitText: '创建' });
        if (!res?.n) return;
        if (!tb.bars.includes(res.n)) tb.bars.push(res.n);
        tb.activeBar = res.n; activePostId = ''; saveChatState(); rerender();
    };
    const openCreatePost = async () => {
        const res = await openFormDialog({
            title: `发帖 · ${tb.activeBar}`,
            fields: [
                { name: 't', label: '帖子标题', required: true },
                { name: 'c', label: '1楼正文', type: 'textarea', rows: 3, required: true },
                { name: 'img', label: '配图描述（可选）', placeholder: '如：昏暗走廊尽头的一扇铁门' },
            ],
            submitText: '发布',
        });
        if (!res?.t) return;
        const post = { id: uid('tb'), bar: tb.activeBar, author: userName, title: res.t, content: res.c, imagePrompt: res.img || '', imageRef: '', time: st.worldTime.time, likes: 1, replies: [] };
        tb.posts.unshift(post); activePostId = post.id;
        recordPendingStoryEvent(`你在贴吧「${tb.activeBar}」发帖《${post.title}》`, { type: 'tieba' });
        saveChatState(); syncPromptInjectionToST(); rerender();
    };
    const refreshPosts = async (btn) => {
        if (btn) btn.disabled = true;
        try {
            const items = await enqueueTiebaFeed(tb.activeBar, 'c1');
            tb.posts = [...items, ...tb.posts].slice(0, 40);
            saveChatState(); rerender();
            const lim = Number(getSettings().autoGenImageLimit ?? 1);
            items.filter((x) => x.imagePrompt).slice(0, lim).forEach((p) => {
                enqueueSceneImage({ scene: 'tieba', prompt: p.imagePrompt, onDone: (ref) => { p.imageRef = ref; saveChatState(); rerender(); } });
            });
        } catch (err) { notify(`刷帖失败：${err.message}`, 'error'); }
        finally { if (btn) btn.disabled = false; }
    };
    const pickBar = (bar) => {
        tb.activeBar = bar; activePostId = '';
        if (!recentBars.includes(bar)) { recentBars.unshift(bar); if (recentBars.length > 5) recentBars.pop(); }
        saveChatState(); rerender();
    };
    const sharePost = (post) => openShareToWeChatDialog({
        source: 'tieba', title: post.title, subtitle: `${post.bar} · ${post.author}`, desc: post.content,
        allowPayForMe: false, openWeChatWith, rerender, notify,
    });
    const copyPostLink = (post) => {
        const link = `tieba://post/${encodeURIComponent(post.bar)}/${encodeURIComponent(post.title)}`;
        if (navigator.clipboard?.writeText) navigator.clipboard.writeText(link).then(() => notify?.('已复制链接')).catch(() => notify?.('复制失败', 'error'));
        else notify?.('复制失败', 'error');
    };
    const postContextItems = (p) => [
        { id: 'fav', label: favPosts.has(p.id) ? '取消收藏' : '收藏帖子', icon: 'bookmark' },
        { id: 'share', label: '转发到微信', icon: 'squareAndArrowUp' },
        { id: 'copy', label: '复制链接', icon: 'link' },
    ];
    const handlePostMenu = (p, id) => {
        if (id === 'fav') { favPosts.has(p.id) ? favPosts.delete(p.id) : favPosts.add(p.id); notify?.(favPosts.has(p.id) ? '已收藏' : '已取消收藏'); }
        else if (id === 'share') sharePost(p);
        else if (id === 'copy') copyPostLink(p);
    };

    const makePostRow = (p, selected = false, { compact = false } = {}) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `ll-hig-row${selected ? ' is-on' : ''}`;
        btn.title = p.title;
        btn.innerHTML = `<span class="ll-hig-row-main">
                <span class="ll-hig-row-title">${escapeHtml(p.title)}</span>
                <span class="ll-hig-row-sub">${escapeHtml(p.author)} · ${(p.replies || []).length} 回复 · ${escapeHtml(p.time || '')}</span>
            </span>${compact ? '' : `<span class="ll-hig-row-meta"><span>赞 ${p.likes || 0}</span></span>`}`;
        btn.onclick = () => {
            activePostId = p.id; onlyAuthor = false;
            if (tier === 'phone') {
                if (tbMobileTab === 'home') { tbMobileTab = 'bars'; tbMobileStage = 'detail'; }
                else if (tbMobileTab === 'bars') tbMobileStage = 'detail';
            }
            rerender();
        };
        attachHigContextMenu(btn, postContextItems(p), (id) => handlePostMenu(p, id));
        return btn;
    };

    const paintDetail = (container, post, { stacked = false, backLabel = '' } = {}) => {
        const shown = onlyAuthor ? post.replies.filter((r) => r.author === post.author) : post.replies;
        const bar = higNavBar({
            title: post.title, backLabel, backId: 'll-tb-back',
            trailing: higBtn('ll-tb-share', 'squareAndArrowUp', '转发') + higBtn('ll-tb-only', 'person', '只看楼主', { active: onlyAuthor }),
        });
        const desktopBar = higToolbar({
            leading: higBtn('ll-tb-toggle-list', 'sidebarLeft', '显示/隐藏列表'),
            title: post.title,
            subtitle: `${post.bar} · ${post.author}`,
            trailing: higBtn('ll-tb-only', 'person', '只看楼主', { active: onlyAuthor })
                + higBtn('ll-tb-share', 'squareAndArrowUp', '转发')
                + higBtn('ll-tb-detail-more', 'ellipsis', '更多'),
        });
        container.innerHTML = `${stacked ? bar : desktopBar}
            <div class="ll-hig-chat-scroll" style="padding:12px 16px;">
                <div class="ll-mom-card">
                    <div class="ll-mom-top"><b>${escapeHtml(post.author)} <span class="ll-chip">楼主</span></b><span>1楼 · ${escapeHtml(post.time || '')}</span></div>
                    <div class="ll-mom-txt" data-dynamic-text>${escapeHtml(post.content)}</div>
                    <div id="ll-tb-pimg"></div>
                </div>
                ${shown.map((r, i) => `<div class="ll-mom-card"><div class="ll-mom-top"><b>${escapeHtml(r.author)}${r.isNpc ? ' <span class="ll-chip">熟人</span>' : ''}</b><span>${i + 2}楼 · ${escapeHtml(r.time || '')}</span></div><div class="ll-mom-txt" data-dynamic-text>${escapeHtml(r.text)}</div></div>`).join('')}
            </div>
            <div class="ll-chat-composer" style="flex:0 0 auto; border-top:1px solid var(--ll-border-soft);">
                <input class="ll-input" id="ll-tb-rin" placeholder="发表回帖…" />
                <button type="button" class="ll-hig-btn" id="ll-tb-rsend" title="发送" aria-label="发送">${higIcon('squareAndArrowUp', 16)}</button>
            </div>`;
        mountPostPhoto(container.querySelector('#ll-tb-pimg'), post, rerender, notify);
        const backBtn = container.querySelector('#ll-tb-back');
        if (backBtn) backBtn.onclick = () => { activePostId = ''; onlyAuthor = false; rerender(); };
        container.querySelector('#ll-tb-only').onclick = () => { onlyAuthor = !onlyAuthor; rerender(); };
        container.querySelector('#ll-tb-share').onclick = () => sharePost(post);
        container.querySelector('#ll-tb-detail-more')?.addEventListener('click', (e) => openHigMenu({
            x: e.clientX, y: e.clientY, items: postContextItems(post), onPick: (id) => handlePostMenu(post, id),
        }));
        const sendRep = async () => {
            const inp = container.querySelector('#ll-tb-rin'); const txt = inp.value.trim(); if (!txt) return;
            inp.value = ''; post.replies.push({ id: uid('tbr'), author: userName, text: txt, time: st.worldTime.time }); saveChatState(); rerender();
            try {
                const more = await enqueueTiebaReplies(post, txt);
                more.forEach((m) => post.replies.push({ id: uid('tbr'), author: m.author, text: m.text, time: st.worldTime.time }));
                recordPendingStoryEvent(`你在贴吧《${post.title}》回帖：「${txt.slice(0, 45)}」`, { type: 'tieba' });
                saveChatState(); syncPromptInjectionToST(); rerender();
            } catch (err) { notify(`生成回帖失败：${err.message}`, 'error'); }
        };
        container.querySelector('#ll-tb-rsend').onclick = sendRep;
        const rin = container.querySelector('#ll-tb-rin');
        rin.onkeydown = (e) => { if (e.key === 'Enter') sendRep(); };
        attachUniversalUpload(rin, async (att) => {
            const txt = attachmentSummary(att, '回帖');
            post.replies.push({ id: uid('tbr'), author: userName, text: txt, time: st.worldTime.time });
            saveChatState(); rerender();
            try {
                const more = await enqueueTiebaReplies(post, txt);
                more.forEach((m) => post.replies.push({ id: uid('tbr'), author: m.author, text: m.text, time: st.worldTime.time }));
                recordPendingStoryEvent(`你在贴吧《${post.title}》${txt.slice(0, 60)}`, { type: 'tieba' });
                saveChatState(); syncPromptInjectionToST(); rerender();
            } catch (err) { notify(`发送失败：${err.message}`, 'error'); }
        }, { container: rin.parentElement, label: '附件' });
    };

    const makeBarRow = (bar, { iconOnly = false } = {}) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `ll-hig-sidebar-item${bar === tb.activeBar ? ' is-on' : ''}${iconOnly ? ' is-icon-only' : ''}`;
        btn.innerHTML = `<span class="ll-hig-bar-av">${escapeHtml(bar.slice(0, 1))}</span>
            <span class="ll-hig-row-main"><span class="ll-hig-row-title">${escapeHtml(bar)}</span><span class="ll-hig-row-sub">${signedBars.has(bar) ? '已签到' : '未签到'} · Lv.${barLevel(tb.posts, bar)}</span></span>
            <span class="ll-hig-row-meta">${signedBars.has(bar) ? higIcon('checkmark', 12) : ''}</span>`;
        btn.onclick = () => pickBar(bar);
        attachHigContextMenu(btn, [
            { id: 'sign', label: signedBars.has(bar) ? '取消签到' : '签到', icon: 'checkmark' },
            { id: 'create', label: '在该吧发帖', icon: 'squarePencil' },
        ], (id) => {
            if (id === 'sign') { signedBars.has(bar) ? signedBars.delete(bar) : signedBars.add(bar); rerender(); }
            else { pickBar(bar); openCreatePost(); }
        });
        return btn;
    };

    const makePostListContent = (host, { search = true, refreshBtn = true } = {}) => {
        const top = higToolbar({
            leading: refreshBtn ? higBtn('ll-tb-refresh', 'arrowClockwise', '刷热帖') : '',
            title: tb.activeBar,
            trailing: higBtn('ll-tb-new', 'squarePencil', '发帖') + higBtn('ll-tb-addbar', 'plusBubble', '新建贴吧'),
        });
        const segRow = `<div style="display:flex; align-items:center; justify-content:space-between; gap:6px; padding:6px 8px;">
            ${higSegmented('ll-tb-sort', [{ id: 'latest', label: '最新' }, { id: 'hot', label: '热门' }], tbSort)}
            ${search ? higSearch('ll-tb-post-q', '搜索帖子', tbQuery) : ''}
        </div>`;
        host.innerHTML = top + segRow + '<div class="ll-hig-list-scroll" id="ll-tb-posts"></div>';
        const list = host.querySelector('#ll-tb-posts');
        if (!filteredPosts.length) list.innerHTML = higEmpty('暂无帖子', '点工具栏刷新或发帖');
        filteredPosts.forEach((p) => list.appendChild(makePostRow(p, activePostId === p.id)));
        host.querySelector('#ll-tb-refresh')?.addEventListener('click', (e) => refreshPosts(e.currentTarget));
        host.querySelector('#ll-tb-new').onclick = openCreatePost;
        host.querySelector('#ll-tb-addbar').onclick = openCreateBar;
        host.querySelectorAll('[data-seg]').forEach((b) => { b.onclick = () => { tbSort = b.dataset.seg; rerender(); }; });
        const qi = host.querySelector('#ll-tb-post-q');
        if (qi) qi.oninput = () => { tbQuery = qi.value.trim(); rerender(); };
    };

    // ===== iOS：底部 Tab Bar + 三级压栈（吧 → 帖子列表 → 帖子详情） =====
    if (tier === 'phone') {
        root.innerHTML = `<div class="ll-hig-app ll-tb-hig" data-hig="phone"><div class="ll-hig-detail" id="ll-tb-phone"></div></div>`;
        const host = root.querySelector('#ll-tb-phone');
        if (tbMobileTab === 'home') {
            const feed = tbSort === 'hot'
                ? [...tb.posts].sort((a, b) => (b.likes || 0) - (a.likes || 0))
                : tb.posts;
            host.innerHTML = `<div class="ll-hig-pane is-current" data-pane="home">${higNavBar({
                title: '首页', trailing: higBtn('ll-tb-ph-refresh', 'arrowClockwise', '刷帖') + higBtn('ll-tb-ph-new', 'squarePencil', '发帖'),
            })}<div style="padding:6px 10px;">${higSegmented('ll-tb-ph-sort', [{ id: 'latest', label: '关注' }, { id: 'hot', label: '热门' }], tbSort)}</div>
                <div class="ll-hig-list-scroll" id="ll-tb-ph-feed"></div></div>`;
            const list = host.querySelector('#ll-tb-ph-feed');
            if (!feed.length) list.innerHTML = higEmpty('暂无帖子', '可点右上角刷帖或发帖');
            feed.forEach((p) => list.appendChild(makePostRow(p, false, { compact: true })));
            host.querySelector('#ll-tb-ph-refresh').onclick = (e) => refreshPosts(e.currentTarget);
            host.querySelector('#ll-tb-ph-new').onclick = openCreatePost;
            host.querySelectorAll('[data-seg]').forEach((b) => { b.onclick = () => { tbSort = b.dataset.seg; rerender(); }; });
        } else if (tbMobileTab === 'bars') {
            const detailOpen = tbMobileStage === 'detail' && curPost;
            const postsPane = document.createElement('div');
            postsPane.className = `ll-hig-pane${tbMobileStage === 'posts' ? ' is-current' : ''}`; postsPane.dataset.pane = 'posts';
            makePostListContent(postsPane, { search: true, refreshBtn: true });
            postsPane.insertAdjacentHTML('afterbegin', higNavBar({ title: tb.activeBar, backLabel: '进吧', backId: 'll-tb-ph-barsback', trailing: higBtn('ll-tb-ph-bnew', 'squarePencil', '发帖') }));
            postsPane.querySelector('#ll-tb-ph-barsback').onclick = () => { tbMobileStage = 'bars'; rerender(); };
            postsPane.querySelector('#ll-tb-ph-bnew').onclick = openCreatePost;
            host.appendChild(postsPane);
            if (detailOpen) {
                const d = document.createElement('div');
                d.className = 'll-hig-pane is-current'; d.dataset.pane = 'detail';
                paintDetail(d, curPost, { stacked: true, backLabel: tb.activeBar });
                host.appendChild(d);
            }
            const barsPane = document.createElement('div');
            barsPane.className = `ll-hig-pane${tbMobileStage === 'bars' ? ' is-current' : ''}`; barsPane.dataset.pane = 'bars';
            barsPane.innerHTML = higNavBar({ title: '进吧', trailing: higBtn('ll-tb-ph-addbar', 'plusBubble', '建吧') })
                + `<div class="ll-hig-list-scroll" id="ll-tb-ph-bars"></div>`;
            const bl = barsPane.querySelector('#ll-tb-ph-bars');
            bl.innerHTML = '<div class="ll-hig-group-title">我的关注</div>';
            const bwrap = document.createElement('div'); bl.appendChild(bwrap);
            tb.bars.forEach((b) => bwrap.appendChild(makeBarRow(b)));
            if (recentBars.filter((b) => !tb.bars.includes(b)).length) {
                bl.innerHTML += '<div class="ll-hig-group-title">最近访问</div>';
                const rw = document.createElement('div'); bl.appendChild(rw);
                recentBars.filter((b) => !tb.bars.includes(b)).forEach((b) => rw.appendChild(makeBarRow(b)));
            }
            barsPane.querySelector('#ll-tb-ph-addbar').onclick = openCreateBar;
            host.appendChild(barsPane);
            barsPane.querySelectorAll('.ll-hig-sidebar-item').forEach((el, i) => {
                const bar = [...tb.bars, ...recentBars.filter((b) => !tb.bars.includes(b))][i];
                el.addEventListener('click', () => { pickBar(bar); tbMobileStage = 'posts'; rerender(); });
            });
        } else if (tbMobileTab === 'messages') {
            host.innerHTML = `<div class="ll-hig-pane is-current">${higNavBar({ title: '消息' })}${higEmpty('暂无消息')}</div>`;
        } else {
            const favList = tb.posts.filter((p) => favPosts.has(p.id));
            host.innerHTML = `<div class="ll-hig-pane is-current">${higNavBar({ title: '我', trailing: higBtn('ll-tb-ph-addbar', 'plusBubble', '建吧') })}
                <div class="ll-me-pane" style="flex:1 1 auto;">
                    <div class="ll-me-card"><b>${escapeHtml(userName)}</b><small>贴吧用户</small></div>
                    <div class="ll-hig-group-title">收藏的帖子</div>
                    <div id="ll-tb-ph-fav" class="ll-hig-list-scroll"></div>
                </div></div>`;
            const fb = host.querySelector('#ll-tb-ph-fav');
            if (!favList.length) fb.innerHTML = higEmpty('暂无收藏');
            else favList.forEach((p) => fb.appendChild(makePostRow(p, false, { compact: true })));
            host.querySelector('#ll-tb-ph-addbar').onclick = openCreateBar;
        }
        if (inPhoneShell) {
            setHigPhoneTabs(setPhoneTabs, {
                visible: !(tbMobileTab === 'bars' && tbMobileStage !== 'bars'),
                tabs: [
                    { id: 'home', label: '首页', icon: 'houseFill' },
                    { id: 'bars', label: '进吧', icon: 'bubbleFill' },
                    { id: 'messages', label: '消息', icon: 'bubbleFill' },
                    { id: 'me', label: '我', icon: 'personCropCircle' },
                ],
                active: tbMobileTab,
                onSelect: (id) => { tbMobileTab = id; tbMobileStage = 'bars'; activePostId = ''; rerender(); },
            });
        }
        return;
    }

    const makeDivider = (resize) => { const d = document.createElement('div'); d.className = 'll-hig-divider'; if (resize) d.dataset.resize = resize; return d; };
    const appEl = document.createElement('div');
    appEl.className = 'll-hig-app ll-tb-hig';
    appEl.dataset.hig = tier;

    if (tier === 'desktop') {
        // macOS：吧侧边栏（220–260）+ 帖子列表（300–360）+ 帖子内容（flexible）
        const sidebar = document.createElement('aside');
        sidebar.className = 'll-hig-listpane';
        sidebar.style.flex = '0 0 236px';
        sidebar.innerHTML = higToolbar({
            leading: higBtn('ll-tb-side-collapse', 'sidebarLeft', '折叠侧边栏'),
            center: higSearch('ll-tb-bar-q', '搜索贴吧', tbQuery),
            trailing: higBtn('ll-tb-addbar', 'plusBubble', '创建贴吧'),
        }) + '<div class="ll-hig-list-scroll" id="ll-tb-sidebars"></div>';
        const sb = sidebar.querySelector('#ll-tb-sidebars');
        const q = tbQuery.trim();
        const bars = tb.bars.filter((b) => !q || b.includes(q));
        sb.innerHTML = '<div class="ll-hig-group-title">我的关注</div>';
        const myBox = document.createElement('div'); myBox.className = 'll-hig-sidebar-section'; sb.appendChild(myBox);
        bars.forEach((b) => myBox.appendChild(makeBarRow(b, { iconOnly: tbSidebarIconOnly })));
        if (!bars.length) myBox.innerHTML = higEmpty('未找到贴吧');
        const recent = recentBars.filter((b) => !tb.bars.includes(b) && (!q || b.includes(q)));
        if (recent.length) {
            sb.innerHTML += '<div class="ll-hig-group-title">最近访问</div>';
            const rBox = document.createElement('div'); rBox.className = 'll-hig-sidebar-section'; sb.appendChild(rBox);
            recent.forEach((b) => rBox.appendChild(makeBarRow(b, { iconOnly: tbSidebarIconOnly })));
        }
        sb.innerHTML += '<div class="ll-hig-group-title">推荐吧</div>';
        sb.innerHTML += `<div style="padding:2px 8px 6px; font-size:11px; color:var(--ll-muted);">暂无推荐${tbSidebarIconOnly ? '' : ' · 点右上角建吧'}</div>`;
        sidebar.querySelector('#ll-tb-addbar').onclick = openCreateBar;
        sidebar.querySelector('#ll-tb-side-collapse').onclick = () => { tbSidebarIconOnly = !tbSidebarIconOnly; rerender(); };
        sidebar.querySelector('#ll-tb-bar-q').oninput = (e) => { tbQuery = e.target.value.trim(); rerender(); };

        const listPane = document.createElement('nav');
        listPane.className = 'll-hig-listpane';
        listPane.style.flex = '0 0 328px';
        makePostListContent(listPane);

        const detail = document.createElement('section');
        detail.className = 'll-hig-detail';
        if (curPost) paintDetail(detail, curPost);
        else detail.innerHTML = higToolbar({ leading: higBtn('ll-tb-toggle-list', 'sidebarLeft', '显示/隐藏列表'), title: '贴吧' })
            + higEmpty('从中间选择帖子查看内容');

        appEl.appendChild(sidebar);
        appEl.appendChild(makeDivider('list'));
        appEl.appendChild(listPane);
        appEl.appendChild(makeDivider());
        appEl.appendChild(detail);
        root.innerHTML = '';
        root.appendChild(appEl);
        attachHigDividers(appEl, { listMin: 280, listMax: 400 });
        appEl.addEventListener('click', (e) => {
            if (e.target.closest('#ll-tb-toggle-list')) {
                listPane.style.display = listPane.style.display === 'none' ? '' : 'none';
            }
        });
        return;
    }

    // iPadOS：NavigationSplitView 双栏，侧栏 = 吧横向导航 + 帖子列表，右侧内容
    const sidebar = document.createElement('nav');
    sidebar.className = 'll-hig-listpane';
    sidebar.style.flex = '0 0 272px';
    const barStrip = document.createElement('div');
    barStrip.style.cssText = 'flex:0 0 auto; display:flex; align-items:center; gap:6px; padding:8px; border-bottom:1px solid var(--ll-border-soft); overflow-x:auto;';
    barStrip.innerHTML = higBtn('ll-tb-ipad-addbar', 'plusBubble', '创建贴吧') + higBtn('ll-tb-ipad-collapse', 'sidebarLeft', '折叠吧导航');
    tb.bars.forEach((b) => {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = `ll-hig-bar-av${b === tb.activeBar ? ' is-on' : ''}`;
        btn.textContent = b.slice(0, 1); btn.title = b;
        btn.style.cssText = 'width:34px; height:34px; flex:0 0 auto; cursor:pointer; border:1px solid var(--ll-border-soft);';
        if (b === tb.activeBar) btn.style.background = 'var(--ll-acc)';
        btn.onclick = () => pickBar(b);
        barStrip.appendChild(btn);
    });
    sidebar.appendChild(barStrip);
    barStrip.querySelector('#ll-tb-ipad-addbar').onclick = openCreateBar;
    barStrip.querySelector('#ll-tb-ipad-collapse').onclick = () => { tbSidebarIconOnly = !tbSidebarIconOnly; barStrip.querySelectorAll('.ll-hig-bar-av').forEach((el) => { el.style.display = tbSidebarIconOnly ? 'none' : ''; }); };
    makePostListContent(sidebar, { search: true });

    const detail = document.createElement('section');
    detail.className = 'll-hig-detail';
    if (curPost) paintDetail(detail, curPost);
    else detail.innerHTML = higToolbar({ title: '贴吧' }) + higEmpty('从左侧选择帖子查看内容');

    appEl.appendChild(sidebar);
    appEl.appendChild(makeDivider());
    appEl.appendChild(detail);
    root.innerHTML = '';
    root.appendChild(appEl);
    attachHigDividers(appEl, { listMin: 240, listMax: 340 });
}
