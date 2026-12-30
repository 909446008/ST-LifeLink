/**
 * ST-LifeLink · 贴吧 APP（世界观热帖、路人吃瓜、只看楼主、发帖与楼中楼回帖）
 */

import { escapeHtml, getSTContext, uid } from './utils.js';
import { getChatState, saveChatState, recordPendingStoryEvent } from './storage.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { generateTiebaFeed, generateTiebaReplies } from './community-engine.js';

let activePostId = '';
let onlyAuthor = false;

export function renderTiebaApp(root, { rerender, notify }) {
    const st = getChatState();
    const tb = st.tieba;
    const userName = getSTContext()?.name1 || '我';
    const curPost = tb.posts.find((p) => p.id === activePostId) || null;

    if (curPost) {
        const shownReplies = onlyAuthor ? curPost.replies.filter((r) => r.author === curPost.author) : curPost.replies;
        root.innerHTML = `
            <div class="ll-pane" style="padding:0; gap:0; overflow:hidden;">
                <div class="ll-chat-head">
                    <div style="display:flex; align-items:center; gap:8px; min-width:0;">
                        <button type="button" class="ll-btn-xs" id="ll-tb-back">返回</button>
                        <b style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(curPost.title)}</b>
                    </div>
                    <button type="button" class="ll-btn-xs ${onlyAuthor ? 'll-btn-pri' : ''}" id="ll-tb-only">只看楼主</button>
                </div>
                <div class="ll-pane" id="ll-tb-thread">
                    <div class="ll-mom-card">
                        <div class="ll-mom-top"><b>${escapeHtml(curPost.author)} <span class="ll-chip">楼主</span></b><span>1楼 · ${escapeHtml(curPost.time || '')}</span></div>
                        <div class="ll-mom-txt">${escapeHtml(curPost.content)}</div>
                    </div>
                    ${shownReplies.map((r, i) => `
                        <div class="ll-mom-card">
                            <div class="ll-mom-top"><b>${escapeHtml(r.author)}${r.isNpc ? ' <span class="ll-chip">熟人</span>' : ''}</b><span>${i + 2}楼 · ${escapeHtml(r.time || '')}</span></div>
                            <div class="ll-mom-txt">${escapeHtml(r.text)}</div>
                        </div>
                    `).join('')}
                </div>
                <div class="ll-chat-composer">
                    <input class="ll-input" id="ll-tb-rin" placeholder="回复帖子…" />
                    <button type="button" class="ll-btn-pri" id="ll-tb-rsend">回帖</button>
                </div>
            </div>
        `;
        root.querySelector('#ll-tb-back').onclick = () => { activePostId = ''; onlyAuthor = false; rerender(); };
        root.querySelector('#ll-tb-only').onclick = () => { onlyAuthor = !onlyAuthor; rerender(); };
        const sendRep = async () => {
            const inp = root.querySelector('#ll-tb-rin');
            const txt = inp.value.trim();
            if (!txt) return;
            inp.value = '';
            curPost.replies.push({ id: uid('tbr'), author: userName, text: txt, time: st.worldTime.time });
            saveChatState(); rerender();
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
            <div class="ll-pane-head">
                <div style="display:flex; gap:5px; flex-wrap:wrap;" id="ll-tb-bars">
                    ${tb.bars.map((b) => `<button type="button" class="ll-btn-xs ${b === tb.activeBar ? 'll-btn-pri' : ''}" data-b="${escapeHtml(b)}">${escapeHtml(b)}</button>`).join('')}
                    <button type="button" class="ll-btn-xs" id="ll-tb-addbar">＋吧</button>
                </div>
                <div style="display:flex; gap:6px;">
                    <button type="button" class="ll-btn-xs" id="ll-tb-refresh">刷热帖</button>
                    <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-tb-new">发帖</button>
                </div>
            </div>
            <div class="ll-list" id="ll-tb-list"></div>
        </div>
    `;
    root.querySelectorAll('[data-b]').forEach((b) => { b.onclick = () => { tb.activeBar = b.dataset.b; saveChatState(); rerender(); }; });
    root.querySelector('#ll-tb-addbar').onclick = () => {
        const name = window.prompt('输入新贴吧名称（如 校园表白吧、赛博暗网吧）：', '');
        if (!name?.trim()) return;
        const clean = name.trim();
        if (!tb.bars.includes(clean)) tb.bars.push(clean);
        tb.activeBar = clean; saveChatState(); rerender();
    };
    root.querySelector('#ll-tb-new').onclick = () => {
        const title = window.prompt(`在「${tb.activeBar}」发新帖标题：`, '');
        if (!title?.trim()) return;
        const content = window.prompt('1楼正文：', '') || title.trim();
        const post = { id: uid('tb'), bar: tb.activeBar, author: userName, title: title.trim(), content: content.trim(), time: st.worldTime.time, likes: 1, replies: [] };
        tb.posts.unshift(post);
        activePostId = post.id;
        recordPendingStoryEvent(`你在贴吧「${tb.activeBar}」发帖《${post.title}》`, { type: 'tieba' });
        saveChatState(); syncPromptInjectionToST(); rerender();
    };
    root.querySelector('#ll-tb-refresh').onclick = async (e) => {
        const btn = e.currentTarget; btn.disabled = true; btn.textContent = '刷帖中…';
        try {
            const items = await generateTiebaFeed(tb.activeBar);
            tb.posts = [...items, ...tb.posts].slice(0, 40);
            saveChatState(); rerender();
        } catch (err) { notify(`刷帖失败：${err.message}`, 'error'); }
        finally { btn.disabled = false; btn.textContent = '刷热帖'; }
    };

    const listEl = root.querySelector('#ll-tb-list');
    if (barPosts.length === 0) {
        listEl.innerHTML = '<div class="ll-empty-sm">本吧暂无帖子，点「刷热帖」生成世界观吃瓜帖</div>';
        return;
    }
    barPosts.forEach((p) => {
        const card = document.createElement('div');
        card.className = 'll-mom-card';
        card.style.cursor = 'pointer';
        card.innerHTML = `
            <div class="ll-mom-top"><b>${escapeHtml(p.title)}</b><span>${(p.replies || []).length} 回帖</span></div>
            <div class="ll-mom-txt" style="color:var(--ll-muted); font-size:12px;">${escapeHtml(p.content.slice(0, 80))}</div>
            <div class="ll-mom-top"><span>${escapeHtml(p.author)}</span><span>赞 ${p.likes || 0}</span></div>
        `;
        card.onclick = () => { activePostId = p.id; rerender(); };
        listEl.appendChild(card);
    });
}
