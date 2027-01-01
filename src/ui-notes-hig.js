/**
 * ST-LifeLink · 备忘录（Apple HIG 三端原生结构）
 * macOS：文件夹侧栏 + 备忘录列表 + edge-to-edge 正文编辑器（三栏）
 * iPadOS：侧栏合并文件夹与列表 + 右侧编辑器（双栏）
 * iOS：Navigation Bar 压栈单栏，底部 Tab 由壳层保留
 * 数据完全由 st.notes 动态驱动，支持置顶、待办、排入日历、AI 摘要与来源标注。
 */

import { escapeHtml, uid, bindSoftConfirm, getActiveChatId } from './utils.js';
import { getChatState, saveChatState, recordPendingStoryEvent, registerSessionResetHook } from './storage.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { openFormDialog } from './ui-dialog.js';
import { higTier, higToolbar, higSearch, higBtn, openHigMenu, attachHigContextMenu, attachHigDividers } from './ui-hig-kit.js';
import { cnIcon, cnTodayStr, cnCheckbox, installCalNotesStyles } from './ui-calnotes-kit.js';
import { runLifeLinkAi } from './ai-router.js';

const FOLDERS = [
    { id: 'all', name: '全部备忘录', icon: 'note' },
    { id: 'todo', name: '待办', icon: 'checklist' },
    { id: 'pinned', name: '置顶', icon: 'pinNote' },
    { id: 'due', name: '已排期', icon: 'calendar' },
    { id: 'ai', name: 'AI 与剧情笔记', icon: 'sparkleAi' },
    { id: 'done', name: '已完成', icon: 'checkmark' },
];

const state = {
    folder: 'all',
    selectedId: '',
    phoneStage: 'list',
    search: '',
};

let saveTimer = null;
let focusNoteId = '';

registerSessionResetHook(() => {
    state.folder = 'all';
    state.selectedId = '';
    state.phoneStage = 'list';
    state.search = '';
    focusNoteId = '';
});

export function focusNotesApp(noteId = '') {
    focusNoteId = String(noteId || '');
    if (focusNoteId) {
        state.folder = 'all';
        state.selectedId = focusNoteId;
        state.phoneStage = 'detail';
    }
    try {
        import('./ui-shell.js').then((m) => m.openLifeLinkApp?.('notes')).catch(() => {});
    } catch { /* ignore */ }
}

function inFolder(n, folder) {
    if (folder === 'todo') return !n.done;
    if (folder === 'done') return Boolean(n.done);
    if (folder === 'pinned') return Boolean(n.pinned);
    if (folder === 'due') return Boolean(n.dueDate);
    if (folder === 'ai') return n.source === 'ai' || n.source === 'story';
    return true;
}

function notesOf(st) {
    const q = state.search.trim().toLowerCase();
    return (st.notes || []).filter((n) => {
        if (!inFolder(n, state.folder)) return false;
        if (!q) return true;
        return `${n.title || ''} ${n.content || ''}`.toLowerCase().includes(q);
    }).slice().sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return Number(b.updatedAt || 0) - Number(a.updatedAt || 0);
    });
}

function fmtDate(ts) {
    if (!ts) return '';
    const d = new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function debouncedSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; saveChatState(); syncPromptInjectionToST(); }, 400);
}

async function createNote(st, rerender, notify) {
    const res = await openFormDialog({
        title: '新建备忘录',
        fields: [
            { name: 'title', label: '标题', required: true },
            { name: 'content', label: '内容（可选）', type: 'textarea', rows: 3 },
            { name: 'todo', label: '类型', type: 'select', value: 'todo', options: [{ value: 'todo', label: '待办' }, { value: 'note', label: '笔记' }] },
        ],
        submitText: '创建',
    });
    if (!res?.title) return;
    const created = {
        id: uid('nt'), title: String(res.title).trim().slice(0, 80), content: String(res.content || '').slice(0, 4000),
        isTodo: res.todo !== 'note', done: false, pinned: false, updatedAt: Date.now(), source: 'user',
    };
    st.notes.unshift(created);
    state.selectedId = created.id;
    state.phoneStage = 'detail';
    recordPendingStoryEvent(`你在备忘录记下：「${created.title}」`, { type: 'note' });
    saveChatState(); syncPromptInjectionToST();
    notify?.('已创建');
    rerender();
}

async function planNote(st, n, rerender, notify) {
    const res = await openFormDialog({
        title: `排入日历 · ${n.title}`,
        fields: [
            { name: 'date', label: '日期 (YYYY-MM-DD)', value: n.dueDate || cnTodayStr(st), required: true },
            { name: 'time', label: '时间（可选）', placeholder: '如 14:00' },
        ],
        submitText: '排入日历',
    });
    if (!res?.date) return;
    const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(String(res.date).trim());
    if (!m) { notify?.('日期格式无效'); return; }
    const ds = `${m[1]}-${String(Number(m[2])).padStart(2, '0')}-${String(Number(m[3])).padStart(2, '0')}`;
    const tm = /^([01]?\d|2[0-3])[:：]([0-5]\d)$/.exec(String(res.time || '').trim());
    n.dueDate = ds;
    st.calendar.push({
        id: uid('cal'), date: ds, time: tm ? `${String(Number(tm[1])).padStart(2, '0')}:${tm[2]}` : '',
        title: n.title, note: n.content || '', relatedName: '', noteId: n.id, done: false, source: 'user',
    });
    st.calendar.sort((a, b) => `${a.date} ${a.time || '99:99'}`.localeCompare(`${b.date} ${b.time || '99:99'}`));
    saveChatState(); syncPromptInjectionToST();
    notify?.(`已安排到 ${ds}`);
    rerender();
}

function noteMenu(st, n, rerender, notify, x, y, forcedId = '') {
    openHigMenu({
        x, y,
        items: [
            { id: 'pin', label: n.pinned ? '取消置顶' : '置顶', icon: 'pinNote' },
            { id: 'plan', label: '排入日历', icon: 'calendar' },
            { id: 'done', label: n.done ? '标为未完成' : '标为已完成', icon: 'checkmark' },
            { id: 'del', label: '删除', icon: 'trash', danger: true },
        ],
        onPick: (id) => runPick(forcedId || id),
    });
    const runPick = (id) => {
            if (id === 'pin') { n.pinned = !n.pinned; n.updatedAt = Date.now(); saveChatState(); rerender(); }
            if (id === 'plan') planNote(st, n, rerender, notify);
            if (id === 'done') { n.done = !n.done; saveChatState(); syncPromptInjectionToST(); rerender(); }
            if (id === 'del') {
                st.notes = st.notes.filter((x) => x.id !== n.id);
                st.calendar = st.calendar.filter((x) => x.noteId !== n.id);
                saveChatState();
                if (state.selectedId === n.id) { state.selectedId = ''; state.phoneStage = 'list'; }
                rerender();
            }
    };
}

function renderFolderRows(box, st, notes, rerender, { iconOnly = false } = {}) {
    const counts = new Map(FOLDERS.map((f) => [f.id, 0]));
    for (const n of st.notes || []) {
        for (const f of FOLDERS) if (inFolder(n, f.id)) counts.set(f.id, (counts.get(f.id) || 0) + 1);
    }
    box.innerHTML = `<div class="ll-cn-grp">文件夹</div>${FOLDERS.map((f) => `
        <button type="button" class="ll-cn-folder${state.folder === f.id ? ' is-on' : ''}" data-folder="${f.id}" title="${iconOnly ? escapeHtml(f.name) : ''}">
            ${cnIcon(f.icon, 15)}<span class="ll-cn-cat-name">${escapeHtml(f.name)}</span><span class="ll-cn-cat-n">${counts.get(f.id) || 0}</span>
        </button>`).join('')}`;
    box.querySelectorAll('[data-folder]').forEach((b) => {
        b.onclick = () => { state.folder = b.dataset.folder; state.phoneStage = 'list'; rerender(); };
    });
}

function renderNoteRows(box, st, notes, rerender, notify, { compact = false } = {}) {
    box.innerHTML = `<div class="ll-cn-list-scroll">${notes.length ? notes.map((n) => `
        <div class="ll-cn-ntrow${state.selectedId === n.id ? ' is-on' : ''}" data-id="${escapeHtml(n.id)}" role="button" tabindex="0">
            <div class="ll-cn-nt-title">${n.pinned ? cnIcon('pinNote', 12) : ''}<span>${escapeHtml(n.title || '无标题')}</span></div>
            <div class="ll-cn-nt-sub">${escapeHtml((n.content || '').slice(0, 56))}</div>
            <div class="ll-cn-nt-meta">
                ${fmtDate(n.updatedAt) ? `<span>${fmtDate(n.updatedAt)}</span>` : ''}
                ${n.dueDate ? `<span>已排 ${escapeHtml(n.dueDate)}</span>` : ''}
                ${n.source === 'ai' || n.source === 'story' ? '<span class="ll-cn-nt-ai">AI 生成</span>' : ''}
                ${n.done ? '<span>已完成</span>' : ''}
            </div>
        </div>`).join('') : `<div class="ll-cn-empty"><span>此文件夹还没有备忘录</span><small>点击 + 新建，或切换文件夹</small></div>`}</div>`;
    box.querySelectorAll('.ll-cn-ntrow').forEach((row) => {
        const n = notes.find((x) => x.id === row.dataset.id);
        if (!n) return;
        row.onclick = () => { state.selectedId = n.id; state.phoneStage = 'detail'; rerender(); };
        attachHigContextMenu(row, [
            { id: 'pin', label: n.pinned ? '取消置顶' : '置顶' },
            { id: 'plan', label: '排入日历' },
            { id: 'del', label: '删除', danger: true },
        ], (id) => noteMenu(st, n, rerender, notify, 0, 0, id));
        row.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            noteMenu(st, n, rerender, notify, e.clientX, e.clientY);
        });
        let sx = 0, sy = 0;
        row.addEventListener('pointerdown', (e) => { sx = e.clientX; sy = e.clientY; });
        row.addEventListener('pointerup', (e) => {
            if (sx - e.clientX > 48 && Math.abs(e.clientY - sy) < 24) {
                e.preventDefault();
                noteMenu(st, n, rerender, notify, e.clientX, e.clientY);
            }
        });
    });
}

function renderEditor(root, st, n, tier, rerender, notify) {
    const isPhone = tier === 'phone';
    const box = root.querySelector('.ll-cn-main');
    if (!box) return;
    if (!n) {
        const emptyFmt = [['h', 'textformat', '标题'], ['ul', 'listBullet', '列表'], ['table', 'table', '表格'], ['link', 'link', '链接'], ['todo', 'checklist', '待办清单']];
        box.innerHTML = `<div class="ll-cn-editor">${isPhone ? '' : `<div class="ll-cn-ed-bar">${emptyFmt.map(([k, ic, lb]) => `<button type="button" class="ll-hig-btn" data-fmt="${k}" disabled title="${lb}">${cnIcon(ic, 15)}</button>`).join('')}<span class="ll-cn-ed-date">备忘录</span></div>`}
            <div class="ll-cn-ed-body"><div class="ll-cn-empty"><span>从中间选择一条，或点击 + 新建</span><small>内容会自动保存</small></div></div></div>`;
        return;
    }
    const head = isPhone
        ? `<header class="ll-hig-navbar"><div class="ll-hig-nav-left"><button type="button" class="ll-hig-back" id="ll-nt-back">${cnIcon('chevLeft', 17)}<span>备忘录</span></button></div>
            <div class="ll-hig-nav-title">${escapeHtml(n.title || '无标题')}</div>
            <div class="ll-hig-nav-right">${higBtn('ll-nt-ed-more', 'ellipsis', '更多')}</div></header>`
        : '';
    const fmtBtns = [['h', 'textformat', '标题'], ['ul', 'listBullet', '列表'], ['table', 'table', '表格'], ['link', 'link', '链接'], ['todo', 'checklist', '待办清单']];
    box.innerHTML = `
        ${head}
        <div class="ll-cn-editor">
            ${!isPhone ? `<div class="ll-cn-ed-bar">
                ${fmtBtns.map(([k, ic, lb]) => `<button type="button" class="ll-hig-btn" data-fmt="${k}" title="${lb}" aria-label="${lb}">${cnIcon(ic, 15)}</button>`).join('')}
                <span class="ll-cn-ed-date">${fmtDate(n.updatedAt) || ''}${n.source === 'ai' || n.source === 'story' ? ' · AI 生成' : ''}</span>
                ${higBtn('ll-nt-ed-more', 'ellipsis', '更多')}
            </div>` : ''}
            <div class="ll-cn-ed-body">
                <input class="ll-cn-ed-title" data-ed="title" value="${escapeHtml(n.title || '')}" placeholder="标题" maxlength="80" />
                <textarea class="ll-cn-ed-text" data-ed="content" placeholder="开始记录…">${escapeHtml(n.content || '')}</textarea>
                <div class="ll-cn-ed-foot">
                    ${cnCheckbox(Boolean(n.done), '已完成')}
                    ${n.dueDate ? `<span>已排 ${escapeHtml(n.dueDate)}</span>` : ''}
                    ${!n.done ? '<button type="button" class="ll-btn-xs" id="ll-nt-plan">排入日历</button>' : ''}
                    <button type="button" class="ll-btn-xs ll-btn-danger" id="ll-nt-del">删除</button>
                </div>
            </div>
        </div>
    `;
    const back = box.querySelector('#ll-nt-back');
    if (back) back.onclick = () => { state.phoneStage = 'list'; rerender(); };
    const titleEl = box.querySelector('[data-ed="title"]');
    const bodyEl = box.querySelector('[data-ed="content"]');
    titleEl.oninput = () => { n.title = titleEl.value.slice(0, 80); n.updatedAt = Date.now(); debouncedSave(); };
    bodyEl.oninput = () => { n.content = bodyEl.value.slice(0, 4000); n.updatedAt = Date.now(); debouncedSave(); };
    box.querySelectorAll('[data-fmt]').forEach((b) => {
        b.onclick = () => {
            const map = { h: '\n## ', ul: '\n- ', table: '\n|  |  |\n| --- | --- |\n|  |  |\n', link: '[文字](链接)', todo: '\n- [ ] ' };
            const ins = map[b.dataset.fmt] || '';
            const s = bodyEl.selectionStart ?? bodyEl.value.length;
            const e = bodyEl.selectionEnd ?? s;
            bodyEl.value = bodyEl.value.slice(0, s) + ins + bodyEl.value.slice(e);
            bodyEl.focus();
            bodyEl.setSelectionRange(s + ins.length, s + ins.length);
            n.content = bodyEl.value.slice(0, 4000);
            n.updatedAt = Date.now();
            debouncedSave();
        };
    });
    const moreBtn = box.querySelector('#ll-nt-ed-more');
    if (moreBtn) moreBtn.onclick = (e) => openHigMenu({
        x: e.clientX, y: e.clientY,
        items: [
            { id: 'pin', label: n.pinned ? '取消置顶' : '置顶' },
            { id: 'aiSummary', label: 'AI 摘要', icon: 'sparkleAi' },
            { id: 'plan', label: '排入日历' },
            { id: 'del', label: '删除', danger: true },
        ],
        onPick: (id) => {
            if (id === 'pin') { n.pinned = !n.pinned; saveChatState(); rerender(); }
            if (id === 'plan') planNote(st, n, rerender, notify);
            if (id === 'del') noteMenu(st, n, rerender, notify, e.clientX, e.clientY, 'del');
            if (id === 'aiSummary') {
                if (!String(n.content || '').trim()) { notify?.('正文为空，无法摘要'); return; }
                notify?.('正在生成摘要…');
                runLifeLinkAi({
                    task: 'noteSummary',
                    messages: [
                        { role: 'system', content: '把用户备忘录内容提炼成 1~2 句客观摘要，不新增事实，不使用 Markdown。' },
                        { role: 'user', content: `${n.title}\n${String(n.content).slice(0, 3000)}` },
                    ],
                    temperature: 0.3,
                }).then((raw) => {
                    const txt = String(raw || '').trim().slice(0, 240);
                    if (!txt) return;
                    n.content = `${String(n.content || '').trim()}\n\n【AI 摘要】${txt}`.slice(0, 4000);
                    n.updatedAt = Date.now();
                    saveChatState(); syncPromptInjectionToST();
                    notify?.('已追加摘要');
                    rerender();
                }).catch(() => notify?.('摘要生成失败'));
            }
        },
    });
    box.querySelector('.ll-cn-cbox input').onchange = (e) => { n.done = e.target.checked; saveChatState(); syncPromptInjectionToST(); rerender(); };
    const planBtn = box.querySelector('#ll-nt-plan');
    if (planBtn) planBtn.onclick = () => planNote(st, n, rerender, notify);
    bindSoftConfirm(box.querySelector('#ll-nt-del'), () => {
        st.notes = st.notes.filter((x) => x.id !== n.id);
        st.calendar = st.calendar.filter((x) => x.noteId !== n.id);
        state.selectedId = '';
        state.phoneStage = 'list';
        saveChatState(); rerender();
    }, { confirmText: '删除' });
}

export function renderNotesApp(root, { rerender, notify, setPhoneTabs } = {}) {
    installCalNotesStyles();
    const st = getChatState();
    const tier = higTier(root);
    if (typeof setPhoneTabs === 'function') setPhoneTabs(null);
    if (focusNoteId && st.notes.some((n) => n.id === focusNoteId)) {
        state.selectedId = focusNoteId;
        state.folder = 'all';
        state.phoneStage = 'detail';
        focusNoteId = '';
    }
    if (state.selectedId && !st.notes.some((n) => n.id === state.selectedId)) state.selectedId = '';
    const notes = notesOf(st);
    const selected = st.notes.find((n) => n.id === state.selectedId) || null;
    const isPhone = tier === 'phone';
    const isTablet = tier === 'tablet';
    const folderLabel = FOLDERS.find((f) => f.id === state.folder)?.name || '备忘录';

    const toolbar = isPhone
        ? `<header class="ll-hig-navbar">
            <div class="ll-hig-nav-left">${state.phoneStage === 'detail' ? `<button type="button" class="ll-hig-back" id="ll-nt-back">${cnIcon('chevLeft', 17)}<span>备忘录</span></button>` : `<button type="button" class="ll-hig-btn" id="ll-nt-fpicker" title="切换文件夹">${cnIcon('folder', 16)}</button>`}</div>
            <div class="ll-hig-nav-title">${state.phoneStage === 'detail' ? escapeHtml(selected?.title || '备忘录') : escapeHtml(folderLabel)}</div>
            <div class="ll-hig-nav-right">${higBtn('ll-nt-add', 'squarePencil', '新建备忘录')}</div>
        </header>`
        : higToolbar({
            title: isTablet ? folderLabel : '',
            leading: `${higSearch('ll-nt-search', '搜索备忘录', state.search)}${isTablet ? higBtn('ll-nt-add', 'squarePencil', '新建备忘录') : ''}`,
            trailing: isTablet ? '' : `${higBtn('ll-nt-add', 'squarePencil', '新建备忘录')}${higBtn('ll-nt-more', 'ellipsis', '更多')}`,
        });

    root.innerHTML = `
        <div class="ll-hig-app ll-cn-app ll-cn-notes" data-hig="${tier}" data-stage="${isPhone ? state.phoneStage : 'main'}">
            ${toolbar}
            <div class="ll-cn-body">
                ${!isPhone ? `<aside class="ll-hig-rail ll-cn-sidebar" id="ll-nt-folders"></aside><div class="ll-hig-divider" data-resize="rail"></div>` : ''}
                <section class="ll-hig-listpane ll-cn-listpane" id="ll-nt-listpane">
                    ${!isPhone && !isTablet ? `<div class="ll-hig-subtoolbar"><b style="font-size:13px">${escapeHtml(folderLabel)}</b><span style="font-size:11px;color:var(--ll-muted)">${notes.length} 条</span></div>` : ''}
                    ${isTablet ? `<div class="ll-cn-grp">${escapeHtml(folderLabel)}</div>` : ''}
                    <div id="ll-nt-rows" style="flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:hidden"></div>
                </section>
                <div class="ll-hig-divider" data-resize="list"></div>
                <main class="ll-hig-detail ll-cn-main"></main>
            </div>
        </div>
    `;
    const addBtn = root.querySelector('#ll-nt-add');
    if (addBtn) addBtn.onclick = () => createNote(st, rerender, notify);
    const searchEl = root.querySelector('#ll-nt-search');
    if (searchEl) searchEl.oninput = () => { state.search = searchEl.value; rerender(); const again = root.querySelector('#ll-nt-search'); if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); } };
    const moreBtn = root.querySelector('.ll-hig-tb-trailing #ll-nt-more');
    if (moreBtn) moreBtn.onclick = (e) => openHigMenu({
        x: e.clientX, y: e.clientY,
        items: [
            { id: 'new', label: '新建备忘录', icon: 'squarePencil' },
            { id: 'folder', label: `当前：${folderLabel}`, icon: 'folder' },
        ],
        onPick: (id) => { if (id === 'new') createNote(st, rerender, notify); },
    });
    const fpicker = root.querySelector('#ll-nt-fpicker');
    if (fpicker) fpicker.onclick = (e) => openHigMenu({
        x: e.clientX, y: e.clientY,
        items: FOLDERS.map((f) => ({ id: f.id, label: f.name })),
        onPick: (id) => { state.folder = id; state.phoneStage = 'list'; rerender(); },
    });
    const backBtn = root.querySelector('#ll-nt-back');
    if (backBtn) backBtn.onclick = () => { state.phoneStage = 'list'; rerender(); };

    if (!isPhone) {
        const folderBox = root.querySelector('#ll-nt-folders');
        renderFolderRows(folderBox, st, notes, rerender, { iconOnly: false });
        if (isTablet) {
            // iPadOS NavigationSplitView：侧栏合并文件夹与当前文件夹列表，右侧编辑器
            const rows = root.querySelector('#ll-nt-rows');
            folderBox.appendChild(rows);
            renderNoteRows(rows, st, notes, rerender, notify, { compact: true });
            root.querySelector('#ll-nt-listpane').style.display = 'none';
            root.querySelector('.ll-hig-divider[data-resize="list"]').style.display = 'none';
        }
    }
    if (!isTablet) renderNoteRows(root.querySelector('#ll-nt-rows'), st, notes, rerender, notify);
    renderEditor(root, st, selected, tier, rerender, notify);

    const onKey = (e) => {
        if (!root.isConnected) return;
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
            e.preventDefault();
            createNote(st, rerender, notify);
        }
        if (e.key === 'Escape' && state.phoneStage === 'detail') {
            state.phoneStage = 'list';
            rerender();
        }
    };
    root.onkeydown = onKey;
    attachHigDividers(root.querySelector('.ll-cn-app'), { listMin: 240, listMax: 380, inspMin: 250, inspMax: 400 });
}
