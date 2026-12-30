/**
 * ST-LifeLink · 贴吧 APP v2.1（吧头横幅 + 自动/手动场景生图 + 内置表单，零 window.prompt）
 */

import { escapeHtml, getSTContext, uid } from './utils.js';
import { getSettings } from './settings.js';
import { getChatState, saveChatState, recordPendingStoryEvent, registerSessionResetHook } from './storage.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { generateTiebaFeed, generateTiebaReplies } from './community-engine.js';
import { openFormDialog, openImageLightbox } from './ui-dialog.js';
import { svgIcon } from './ui-icons.js';
import { enqueueSceneImage, resolveMediaRef } from './media-store.js';
import { openShareToWeChatDialog } from './share-to-wechat.js';

let activePostId = '';
let onlyAuthor = false;
registerSessionResetHook(() => { activePostId = ''; onlyAuthor = false; });

function mountPostPhoto(box, post, rerender, notify) {
    if (!box) return;
    if (post.imageRef) {
        const show = (u) => { box.innerHTML = `<img class="ll-mom-photo" src="${escapeHtml(u)}" alt="" />`; box.querySelector('img').onclick = () => openImageLightbox(u, post.title); };
        const imm = resolveMediaRef(post.imageRef, show); if (imm) show(imm);
    } else if (post.imagePrompt) {
        box.innerHTML = `<div class="ll-img-placeholder"><span>${escapeHtml(post.imagePrompt.slice(0, 50))}</span><button type="button" class="ll-btn-xs ll-btn-pri" data-gen>${svgIcon('sparkle', 12)} 生成配图</button></div>`;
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

export function renderTiebaApp(root, { rerender, notify, openWeChatWith }) {
    const st = getChatState();
    const tb = st.tieba;
    const userName = getSTContext()?.name1 || '我';
    const curPost = tb.posts.find((p) => p.id === activePostId) || null;

    if (curPost) {
        const shown = onlyAuthor ? curPost.replies.filter((r) => r.author === curPost.author) : curPost.replies;
        root.innerHTML = `
            <div class="ll-pane" style="padding:0; gap:0; overflow:hidden;">
                <div class="ll-chat-head">
                    <div style="display:flex; align-items:center; gap:8px; min-width:0;">
                        <button type="button" class="ll-btn-xs" id="ll-tb-back">${svgIcon('chevLeft', 14)}返回</button>
                        <b style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(curPost.title)}</b>
                    </div>
                    <div style="display:flex; gap:5px; flex:0 0 auto;">
                        <button type="button" class="ll-btn-xs" id="ll-tb-share">转发</button>
                        <button type="button" class="ll-btn-xs ${onlyAuthor ? 'll-btn-pri' : ''}" id="ll-tb-only">只看楼主</button>
                    </div>
                </div>
                <div class="ll-pane">
                    <div class="ll-mom-card">
                        <div class="ll-mom-top"><b>${escapeHtml(curPost.author)} <span class="ll-chip">楼主</span></b><span>1楼 · ${escapeHtml(curPost.time || '')}</span></div>
                        <div class="ll-mom-txt">${escapeHtml(curPost.content)}</div>
                        <div id="ll-tb-pimg"></div>
                    </div>
                    ${shown.map((r, i) => `<div class="ll-mom-card"><div class="ll-mom-top"><b>${escapeHtml(r.author)}${r.isNpc ? ' <span class="ll-chip">熟人</span>' : ''}</b><span>${i + 2}楼 · ${escapeHtml(r.time || '')}</span></div><div class="ll-mom-txt">${escapeHtml(r.text)}</div></div>`).join('')}
                </div>
                <div class="ll-chat-composer">
                    <input class="ll-input" id="ll-tb-rin" placeholder="发表回帖…" />
                    <button type="button" class="ll-btn-pri" id="ll-tb-rsend">回帖</button>
                </div>
            </div>
        `;
        mountPostPhoto(root.querySelector('#ll-tb-pimg'), curPost, rerender, notify);
        root.querySelector('#ll-tb-back').onclick = () => { activePostId = ''; onlyAuthor = false; rerender(); };
        root.querySelector('#ll-tb-only').onclick = () => { onlyAuthor = !onlyAuthor; rerender(); };
        root.querySelector('#ll-tb-share').onclick = () => openShareToWeChatDialog({
            source: 'tieba', title: curPost.title, subtitle: `${curPost.bar} · ${curPost.author}`, desc: curPost.content,
            allowPayForMe: false, openWeChatWith, rerender, notify,
        });
        const sendRep = async () => {
            const inp = root.querySelector('#ll-tb-rin'); const txt = inp.value.trim(); if (!txt) return;
            inp.value = ''; curPost.replies.push({ id: uid('tbr'), author: userName, text: txt, time: st.worldTime.time }); saveChatState(); rerender();
            try {
                const more = await generateTiebaReplies(curPost, txt);
                more.forEach((m) => curPost.replies.push({ id: uid('tbr'), author: m.author, text: m.text, time: st.worldTime.time }));
                recordPendingStoryEvent(`你在贴吧《${curPost.title}》回帖：「${txt.slice(0, 45)}」`, { type: 'tieba' });
                saveChatState(); syncPromptInjectionToST(); rerender();
            } catch (err) { notify(`生成回帖失败：${err.message}`, 'error'); }
        };
        root.querySelector('#ll-tb-rsend').onclick = sendRep;
        root.querySelector('#ll-tb-rin').onkeydown = (e) => { if (e.key === 'Enter') sendRep(); };
        return;
    }

    const barPosts = tb.posts.filter((p) => p.bar === tb.activeBar);
    root.innerHTML = `
        <div class="ll-pane">
            <div class="ll-tb-banner">
                <div class="ll-tb-bico">${escapeHtml(tb.activeBar.slice(0, 1))}</div>
                <div class="ll-row-main"><b>${escapeHtml(tb.activeBar)}</b><small>帖子 ${barPosts.length} · 吃瓜热议中</small></div>
                <div style="display:flex; gap:6px;"><button type="button" class="ll-btn-xs" id="ll-tb-refresh">刷热帖</button><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-tb-new">发帖</button></div>
            </div>
            <div style="display:flex; gap:5px; flex-wrap:wrap;">
                ${tb.bars.map((b) => `<button type="button" class="ll-btn-xs ${b === tb.activeBar ? 'll-btn-pri' : ''}" data-b="${escapeHtml(b)}">${escapeHtml(b)}</button>`).join('')}
                <button type="button" class="ll-btn-xs" id="ll-tb-addbar">${svgIcon('plus', 12)} 建吧</button>
            </div>
            <div class="ll-list" id="ll-tb-list"></div>
        </div>
    `;
    root.querySelectorAll('[data-b]').forEach((b) => { b.onclick = () => { tb.activeBar = b.dataset.b; saveChatState(); rerender(); }; });
    root.querySelector('#ll-tb-addbar').onclick = async () => {
        const res = await openFormDialog({ title: '新建贴吧', fields: [{ name: 'n', label: '贴吧名称', placeholder: '如 校园表白吧、暗网交易吧', required: true }], submitText: '创建' });
        if (!res?.n) return;
        if (!tb.bars.includes(res.n)) tb.bars.push(res.n);
        tb.activeBar = res.n; saveChatState(); rerender();
    };
    root.querySelector('#ll-tb-new').onclick = async () => {
        const res = await openFormDialog({
            title: `在「${tb.activeBar}」发帖`,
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
    root.querySelector('#ll-tb-refresh').onclick = async (e) => {
        const btn = e.currentTarget; btn.disabled = true; btn.textContent = '刷帖中…';
        try {
            const items = await generateTiebaFeed(tb.activeBar);
            tb.posts = [...items, ...tb.posts].slice(0, 40);
            saveChatState(); rerender();
            const lim = Number(getSettings().autoGenImageLimit ?? 1);
            items.filter((x) => x.imagePrompt).slice(0, lim).forEach((p) => {
                enqueueSceneImage({ scene: 'tieba', prompt: p.imagePrompt, onDone: (ref) => { p.imageRef = ref; saveChatState(); rerender(); } });
            });
        } catch (err) { notify(`刷帖失败：${err.message}`, 'error'); }
        finally { btn.disabled = false; btn.textContent = '刷热帖'; }
    };

    const listEl = root.querySelector('#ll-tb-list');
    if (!barPosts.length) { listEl.innerHTML = '<div class="ll-empty-sm">本吧暂无帖子，点「刷热帖」生成世界观吃瓜帖</div>'; return; }
    barPosts.forEach((p) => {
        const card = document.createElement('div'); card.className = 'll-mom-card'; card.style.cursor = 'pointer';
        card.innerHTML = `<div class="ll-mom-top"><b>${escapeHtml(p.title)}</b><span>${(p.replies || []).length} 回帖</span></div><div class="ll-mom-txt" style="color:var(--ll-muted); font-size:12px;">${escapeHtml(p.content.slice(0, 80))}</div><div data-media></div><div class="ll-mom-top"><span>${escapeHtml(p.author)}</span><span>赞 ${p.likes || 0}</span></div>`;
        mountPostPhoto(card.querySelector('[data-media]'), p, rerender, notify);
        card.onclick = () => { activePostId = p.id; rerender(); };
        listEl.appendChild(card);
    });
}
