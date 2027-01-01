/**
 * ST-LifeLink · 日历（Apple HIG 三端原生结构）
 * macOS：分类侧栏 + Unified Toolbar + 日/周/月/年主区时间网格 + 可选 Inspector
 * iPadOS：可折叠分类侧栏 + 主区网格（无 Inspector）
 * iOS：Navigation Bar 压栈单栏 + 日/周列表与月历切换
 * 数据完全由 st.calendar / st.notes / st.worldTime 与 AI 排程、跨模块行程驱动。
 */

import { escapeHtml, uid, bindSoftConfirm, getActiveChatId } from './utils.js';
import { getChatState, saveChatState, recordPendingStoryEvent, registerSessionResetHook } from './storage.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { registerActionHandler, enqueuePendingAction, notifyUi, refreshUi } from './sync-gate.js';
import { openFormDialog } from './ui-dialog.js';
import { advanceWorldDay, weekdayOf, deviceWorldTime, worldTimeSourceLabel } from './world-clock.js';
import { planDaysWithAI } from './calendar-engine.js';
import { clearAppBadge } from './badges.js';
import { higTier, attachHigDividers } from './ui-hig-kit.js';
import { ensureGeo, currentPlace } from './geo-engine.js';
import { openQuickRideDialog } from './ui-ride.js';
import { getActiveRide } from './ride-engine.js';
import {
    cnIcon, cnPad, cnDateStr, cnTodayStr, cnParseDate, cnAddDays, cnWeekdayCn,
    cnWeekDates, cnMinutesOf, cnCategoryOf, cnSourceLabel, CN_COLORS,
    cnCheckbox, installCalNotesStyles,
} from './ui-calnotes-kit.js';
import { higToolbar, higSearch, higBtn, higSegmented, openHigMenu, attachHigContextMenu } from './ui-hig-kit.js';

const HOUR_START = 7;
const HOUR_END = 23;
const HOUR_H = 52;
const HEAD_H = 42;
const GRID_H = (HOUR_END - HOUR_START + 1) * HOUR_H;

const CATEGORIES = [
    { id: 'mine', name: '我的日历', color: CN_COLORS.mine },
    { id: 'meet', name: '行程与赴约', color: CN_COLORS.meet },
    { id: 'ai', name: 'AI 排程', color: CN_COLORS.ai },
    { id: 'todo', name: '待办排程', color: CN_COLORS.todo },
    { id: 'story', name: '正楼记录', color: CN_COLORS.story },
];

const state = {
    viewMode: 'week',
    anchorDate: '',
    selectedEventId: '',
    visible: new Set(CATEGORIES.map((c) => c.id)),
    inspector: true,
    search: '',
    phoneStage: 'list',
    multiMode: false,
    pickedDates: new Set(),
};

registerSessionResetHook(() => {
    state.viewMode = 'week';
    state.anchorDate = '';
    state.selectedEventId = '';
    state.visible = new Set(CATEGORIES.map((c) => c.id));
    state.inspector = true;
    state.search = '';
    state.phoneStage = 'list';
    state.multiMode = false;
    state.pickedDates = new Set();
});

/** 赴约地点：结构化 placeId / placeName 优先，旧日程保留文本匹配兜底 */
export function resolveEventPlace(st, ev) {
    const places = ensureGeo(st).places || [];
    if (ev.placeId) {
        const hit = places.find((p) => p.id === ev.placeId);
        if (hit) return hit;
    }
    if (ev.placeName) {
        const hit = places.find((p) => p.name === ev.placeName);
        if (hit) return hit;
    }
    if (!places.length) return null;
    const text = `${ev.title || ''} ${ev.relatedName || ''} ${ev.note || ''}`;
    return places.find((p) => text.includes(p.name)) || null;
}

/** 头像快调「约到某地点」落结构化日历赴约条目（不自动发消息、不叫车） */
export function addMeetupEvent({ peerName = '', placeId = '', placeName = '', date = '', time = '', note = '' } = {}) {
    const st = getChatState();
    const p = (ensureGeo(st).places || []).find((x) => x.id === placeId || x.name === placeName);
    if (!p) return { ok: false, reason: '地点不在地点表中' };
    const ds = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? String(date) : st.worldTime?.date || '';
    if (!ds) return { ok: false, reason: '缺少剧情日期' };
    const ev = {
        id: uid('cal'), date: ds, time: String(time || '').slice(0, 10),
        title: peerName ? `与${peerName}赴约 · ${p.name}` : `赴约 · ${p.name}`,
        note: String(note || '').slice(0, 120), relatedName: String(peerName || '').slice(0, 40),
        placeId: p.id, placeName: p.name, done: false, source: 'user',
    };
    st.calendar.push(ev);
    st.calendar.sort((a, b) => `${a.date} ${a.time || '99:99'}`.localeCompare(`${b.date} ${b.time || '99:99'}`));
    saveChatState();
    return { ok: true, event: ev };
}

async function prepareCalendarPlan(action) {
    const p = action.payload || {};
    const r = await planDaysWithAI({
        dates: Array.isArray(p.dates) ? p.dates : [],
        focus: String(p.focus || ''),
        includeTodos: p.includeTodos !== false,
        replaceAi: Boolean(p.replaceAi),
    });
    return { r };
}

async function applyCalendarPlan(action, prepared) {
    const r = prepared?.r || {};
    const p = action.payload || {};
    const msg = p.singleDate
        ? `已为 ${p.singleDate} 安排 ${r.addedCount || 0} 项日程`
        : `已为 ${r.days || 0} 天生成 ${r.addedCount || 0} 项日程`;
    notifyUi('日历排程', msg, 'calendar');
    refreshUi();
    return { addedCount: r.addedCount || 0 };
}

registerActionHandler('calendar.plan', { prepare: prepareCalendarPlan, apply: applyCalendarPlan });

function normalizeDateInput(raw) {
    const m = String(raw || '').trim().match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (!m) return '';
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (y < 1000 || y > 9999 || mo < 1 || mo > 12 || d < 1 || d > 31) return '';
    const dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return '';
    return cnDateStr(y, mo, d);
}

function normalizeTimeInput(raw) {
    const m = String(raw || '').trim().match(/^([01]?\d|2[0-3])[:：]([0-5]\d)$/);
    return m ? `${cnPad(Number(m[1]))}:${m[2]}` : '';
}

function anchorOf(st) {
    return cnParseDate(state.anchorDate) ? state.anchorDate : cnTodayStr(st);
}

function eventsOf(st) {
    const q = state.search.trim().toLowerCase();
    return (st.calendar || []).filter((e) => {
        if (!state.visible.has(cnCategoryOf(e))) return false;
        if (!q) return true;
        return `${e.title || ''} ${e.note || ''} ${e.relatedName || ''} ${e.placeName || ''} ${cnSourceLabel(e)}`.toLowerCase().includes(q);
    });
}

function sortedEvents(st) {
    return eventsOf(st).slice().sort((a, b) => `${a.date} ${a.time || '99:99'}`.localeCompare(`${b.date} ${b.time || '99:99'}`));
}

function shiftAnchor(delta) {
    const d = cnParseDate(state.anchorDate);
    const cur = d ? cnDateStr(d.y, d.mo, d.d) : state.anchorDate;
    if (state.viewMode === 'month' || state.viewMode === 'year') {
        const step = state.viewMode === 'year' ? delta * 12 : delta;
        const dt = new Date(d.y, d.mo - 1 + step, Math.min(d.d, 28));
        state.anchorDate = cnDateStr(dt.getFullYear(), dt.getMonth() + 1, 1);
    } else {
        state.anchorDate = cnAddDays(cur, delta * (state.viewMode === 'week' ? 7 : 1));
    }
    state.phoneStage = 'list';
}

function spanTitle(st) {
    const a = anchorOf(st);
    const d = cnParseDate(a);
    if (!d) return '日历';
    if (state.viewMode === 'year') return `${d.y} 年`;
    if (state.viewMode === 'month') return `${d.y} 年 ${d.mo} 月`;
    if (state.viewMode === 'day') return `${d.mo} 月 ${d.d} 日 · 周${cnWeekdayCn(a)}`;
    const days = cnWeekDates(a);
    const p1 = cnParseDate(days[0]), p2 = cnParseDate(days[6]);
    return `${p1.y} 年 ${p1.mo} 月 ${p1.d} 日 – ${p2.mo} 月 ${p2.d} 日`;
}

async function openNewEventDialog(st, defaultDate, defaultTime, rerender, notify) {
    const places = ensureGeo(st).places || [];
    const res = await openFormDialog({
        title: '新建日程',
        fields: [
            { name: 'title', label: '标题', required: true },
            { name: 'date', label: '日期 (YYYY-MM-DD)', value: defaultDate || anchorOf(st), required: true },
            { name: 'time', label: '时间（可选）', value: defaultTime || '', placeholder: '如 19:30' },
            { name: 'rel', label: '参与人（可选）' },
            { name: 'place', label: '地点（可选）', type: 'select', value: '', options: [{ value: '', label: '不指定' }, ...places.map((p) => ({ value: p.id, label: p.name }))] },
            { name: 'note', label: '备注（可选）', type: 'textarea', rows: 2 },
        ],
        submitText: '添加',
        onSubmit: (vals) => {
            vals.date = normalizeDateInput(vals.date);
            if (!vals.date) throw new Error('日期格式无效，请使用如 2026-10-12');
            vals.time = normalizeTimeInput(vals.time);
            if (vals.time === null) throw new Error('时间格式无效，请使用如 19:30');
        },
    });
    if (!res?.title) return;
    const chosen = places.find((p) => p.id === res.place);
    const ev = {
        id: uid('cal'), date: res.date, time: res.time || '', title: String(res.title).trim().slice(0, 60),
        note: String(res.note || '').trim().slice(0, 200), relatedName: String(res.rel || '').trim().slice(0, 40),
        placeId: chosen?.id || '', placeName: chosen?.name || '',
        done: false, source: 'user',
    };
    st.calendar.push(ev);
    st.calendar.sort((a, b) => `${a.date} ${a.time || '99:99'}`.localeCompare(`${b.date} ${b.time || '99:99'}`));
    state.selectedEventId = ev.id;
    state.anchorDate = ev.date;
    recordPendingStoryEvent(`在日历新增日程：${ev.date}「${ev.title}」`, { type: 'calendar' });
    saveChatState(); syncPromptInjectionToST();
    notify?.(`已添加「${ev.title}」`);
    rerender();
}

async function openClockDialog(st, rerender, notify) {
    const res = await openFormDialog({
        title: '校准时钟',
        fields: [
            { name: 'date', label: '剧情日期 (YYYY-MM-DD)', value: st.worldTime.date, required: true },
            { name: 'time', label: '剧情时间 (HH:MM)', value: st.worldTime.time || '09:00', required: true },
            {
                name: 'mode', label: '时钟模式', type: 'select', value: st.worldTime.source === 'device' ? 'device' : 'manual',
                options: [
                    { value: 'manual', label: '锁定为剧情时间' },
                    { value: 'device', label: '跟随设备实时时间' },
                ],
            },
        ],
        submitText: '应用',
        onSubmit: (vals) => {
            if (vals.mode === 'device') return;
            vals.date = normalizeDateInput(vals.date);
            if (!vals.date) throw new Error('日期格式无效，请使用如 2026-10-12');
            vals.time = normalizeTimeInput(vals.time);
            if (!vals.time) throw new Error('时间格式无效，请使用如 09:30');
        },
    });
    if (!res) return;
    if (res.mode === 'device') {
        st.worldTime = { ...deviceWorldTime(), dayCount: st.worldTime.dayCount || 1, source: 'device' };
        notify?.('已切回设备实时时间');
    } else {
        st.worldTime.date = res.date;
        st.worldTime.weekday = weekdayOf(res.date) || st.worldTime.weekday;
        st.worldTime.time = res.time;
        st.worldTime.source = 'manual';
        state.anchorDate = res.date;
        notify?.(`时钟已设为 ${res.date} ${res.time}`);
    }
    saveChatState(); rerender();
}

function runAiPlan(dates, st, rerender, notify, { focus = '', includeTodos = true, replaceAi = false, singleDate = '' } = {}) {
    if (!dates.length) return;
    enqueuePendingAction('calendar.plan', { dates, focus, includeTodos, replaceAi, singleDate }, { chatId: getActiveChatId() });
    notify?.('已排入队列，等待正文同步完成后生成');
    rerender();
}

function aiPlanToday(st, rerender, notify) {
    const ds = anchorOf(st);
    runAiPlan([ds], st, rerender, notify, {
        replaceAi: st.calendar.some((e) => e.date === ds && e.source === 'ai'),
        singleDate: ds,
    });
}

async function aiPlanMulti(st, rerender, notify) {
    const res = await openFormDialog({
        title: 'AI 安排多日日程',
        fields: [
            { name: 'count', label: '安排天数', type: 'select', value: '3', options: [{ value: '2', label: '2 天' }, { value: '3', label: '3 天' }, { value: '5', label: '5 天' }, { value: '7', label: '7 天' }] },
            { name: 'focus', label: '安排倾向（可选）', placeholder: '如：推进约会剧情、轻松日常' },
            { name: 'mode', label: '已有 AI 日程', type: 'select', value: 'keep', options: [{ value: 'keep', label: '保留并增量补充' }, { value: 'replace', label: '覆盖重 Roll' }] },
        ],
        submitText: '开始排程',
    });
    if (!res) return;
    const start = anchorOf(st);
    const dates = Array.from({ length: Number(res.count) || 3 }, (_, i) => cnAddDays(start, i));
    runAiPlan(dates, st, rerender, notify, { focus: res.focus || '', replaceAi: res.mode === 'replace' });
}

function nextWorldDay(st, rerender, notify) {
    const r = advanceWorldDay(st, 1);
    state.anchorDate = cnTodayStr(st);
    saveChatState(); rerender();
    if (r?.notes?.length) notify?.(r.notes.join('；'));
}

function renderSidebar(root, st, evs, rerender, notify) {
    const aside = root.querySelector('.ll-cn-sidebar');
    if (!aside) return;
    const byCat = new Map(CATEGORIES.map((c) => [c.id, 0]));
    for (const e of evs) {
        const c = cnCategoryOf(e);
        byCat.set(c, (byCat.get(c) || 0) + 1);
    }
    const openNotes = st.notes.filter((n) => !n.done).length;
    aside.innerHTML = `
        <div class="ll-cn-grp">日历分类</div>
        <button type="button" class="ll-cn-cat ${state.visible.size === CATEGORIES.length ? 'is-on' : ''}" id="ll-cn-cat-all">${cnIcon('calendar', 15)}<span class="ll-cn-cat-name">全部日历</span><span class="ll-cn-cat-n">${evs.length}</span></button>
        ${CATEGORIES.map((c) => `
            <div class="ll-cn-cat ${state.visible.has(c.id) ? 'is-on' : ''}" data-cat="${c.id}">
                <span class="ll-cn-dot" style="background:${c.color}"></span>
                <span class="ll-cn-cat-name">${c.name}</span>
                <span class="ll-cn-cat-n">${byCat.get(c.id) || 0}</span>
                ${cnCheckbox(state.visible.has(c.id), '', { title: `显示或隐藏「${c.name}」` })}
            </div>
        `).join('')}
        <div class="ll-cn-grp">剧情时间</div>
        <button type="button" class="ll-cn-cat" id="ll-cn-today-clock" title="点击校准剧情时钟">
            ${cnIcon('clock', 15)}<span class="ll-cn-cat-name">${escapeHtml(st.worldTime.date)} ${escapeHtml(st.worldTime.time || '')}</span>
        </button>
        <div class="ll-cn-grp">待办</div>
        <button type="button" class="ll-cn-cat" id="ll-cn-open-notes" title="打开备忘录">
            ${cnIcon('note', 15)}<span class="ll-cn-cat-name">未完成待办</span><span class="ll-cn-cat-n">${openNotes}</span>
        </button>
    `;
    aside.querySelector('#ll-cn-cat-all').onclick = () => { state.visible = new Set(CATEGORIES.map((c) => c.id)); rerender(); };
    aside.querySelectorAll('[data-cat]').forEach((row) => {
        row.querySelector('.ll-cn-cbox').onclick = (e) => {
            e.preventDefault(); e.stopPropagation();
            const id = row.dataset.cat;
            if (state.visible.has(id)) state.visible.delete(id); else state.visible.add(id);
            rerender();
        };
        row.onclick = () => {
            const id = row.dataset.cat;
            state.visible = new Set([id]);
            rerender();
        };
    });
    aside.querySelector('#ll-cn-today-clock').onclick = () => openClockDialog(st, rerender, notify);
    aside.querySelector('#ll-cn-open-notes').onclick = () => import('./ui-notes-hig.js').then((m) => m.focusNotesApp?.()).catch(() => {});
}

function renderTimeGrid(root, st, evs, dates, rerender, notify) {
    const wrap = root.querySelector('.ll-cn-grid-wrap');
    if (!wrap) return;
    const today = cnTodayStr(st);
    const nowMin = cnMinutesOf(st.worldTime.time);
    const hours = Array.from({ length: HOUR_END - HOUR_START + 1 }, (_, i) => HOUR_START + i);
    const colPct = 100 / dates.length;
    const dayColsHtml = dates.map((ds, idx) => {
        const dayEvents = evs.filter((e) => e.date === ds && cnMinutesOf(e.time) !== null);
        const evHtml = dayEvents.map((e) => {
            const min = cnMinutesOf(e.time);
            const top = (min - HOUR_START * 60) / 60 * HOUR_H;
            const color = CN_COLORS[cnCategoryOf(e)];
            return `<div class="ll-cn-ev${state.selectedEventId === e.id ? ' is-sel' : ''}" draggable="true" data-id="${escapeHtml(e.id)}" style="top:${top}px;height:34px;--cn-ev-color:${color}" title="${escapeHtml(`${e.time || ''} ${e.title}`)}">
                <b>${escapeHtml(e.title)}</b><small>${escapeHtml(e.time || '')}${e.relatedName ? ` · ${escapeHtml(e.relatedName)}` : ''}</small>
            </div>`;
        }).join('');
        const slots = hours.map((h) => `<div class="ll-cn-slot" data-ds="${ds}" data-h="${h}" style="top:${(h - HOUR_START) * HOUR_H}px;height:${HOUR_H}px"></div>`).join('');
        const lines = hours.map((h) => `<div class="ll-cn-hourline" style="top:${(h - HOUR_START) * HOUR_H}px"></div>`).join('');
        const nowLine = ds === today && nowMin !== null && nowMin >= HOUR_START * 60 && nowMin <= (HOUR_END + 1) * 60
            ? `<div class="ll-cn-nowline" style="top:${(nowMin - HOUR_START * 60) / 60 * HOUR_H}px"></div>` : '';
        return `<section class="ll-cn-daycol" style="position:absolute;left:${(idx * colPct).toFixed(4)}%;width:${colPct.toFixed(4)}%;top:0;bottom:0">
            <div class="ll-cn-dayhead${ds === today ? ' is-today' : ''}"><small>周${cnWeekdayCn(ds)}</small><b>${Number(cnParseDate(ds).d)}</b></div>
            <div class="ll-cn-gridbody" style="position:absolute;top:${HEAD_H}px;left:0;right:0;height:${GRID_H}px">
                ${lines}${slots}${evHtml}${nowLine}
            </div>
        </section>`;
    }).join('');
    const labels = hours.map((h) => `<span class="ll-cn-hourlabel" style="top:${HEAD_H + (h - HOUR_START) * HOUR_H}px">${cnPad(h)}:00</span>`).join('');
    wrap.innerHTML = `<div class="ll-cn-timegrid" style="height:${HEAD_H + GRID_H}px;min-width:${dates.length === 1 ? '100%' : `${Math.max(420, dates.length * 118)}px`}">
        <div class="ll-cn-timegutter" style="height:${HEAD_H + GRID_H}px">${labels}</div>
        <div style="position:relative;flex:1 1 auto;height:${HEAD_H + GRID_H}px">${dayColsHtml}</div>
    </div>`;
    wrap.querySelectorAll('.ll-cn-slot').forEach((slot) => {
        slot.onclick = () => {
            state.anchorDate = slot.dataset.ds;
            const h = cnPad(Number(slot.dataset.h));
            openNewEventDialog(st, slot.dataset.ds, `${h}:00`, rerender, notify);
        };
        slot.addEventListener('dragover', (e) => e.preventDefault());
        slot.addEventListener('drop', (e) => {
            e.preventDefault();
            const id = e.dataTransfer?.getData('text/plain');
            const ev = st.calendar.find((x) => x.id === id);
            if (!ev) return;
            ev.date = slot.dataset.ds;
            ev.time = `${cnPad(Number(slot.dataset.h))}:00`;
            state.selectedEventId = ev.id;
            state.anchorDate = ev.date;
            saveChatState(); syncPromptInjectionToST();
            notify?.(`已移至 ${ev.date} ${ev.time}`);
            rerender();
        });
    });
    wrap.querySelectorAll('.ll-cn-ev').forEach((el) => {
        el.addEventListener('dragstart', (e) => {
            e.dataTransfer?.setData('text/plain', el.dataset.id);
            el.classList.add('is-dragging');
        });
        el.addEventListener('dragend', () => el.classList.remove('is-dragging'));
        el.onclick = (e) => {
            e.stopPropagation();
            state.selectedEventId = el.dataset.id;
            state.phoneStage = 'detail';
            rerender();
        };
        attachHigContextMenu(el, [
            { id: 'edit', label: '查看与编辑' },
            { id: 'done', label: '标记完成' },
            { id: 'del', label: '删除', danger: true },
        ], (id) => {
            const ev = st.calendar.find((x) => x.id === el.dataset.id);
            if (!ev) return;
            if (id === 'edit') { state.selectedEventId = ev.id; rerender(); }
            if (id === 'done') { ev.done = !ev.done; saveChatState(); rerender(); }
            if (id === 'del') { st.calendar = st.calendar.filter((x) => x.id !== ev.id); saveChatState(); rerender(); }
        });
    });
}

function renderMonthGrid(root, st, evs, rerender, notify) {
    const wrap = root.querySelector('.ll-cn-grid-wrap');
    if (!wrap) return;
    const d = cnParseDate(anchorOf(st));
    const y = d.y, mo = d.mo;
    const firstWk = (new Date(y, mo - 1, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(y, mo, 0).getDate();
    const today = cnTodayStr(st);
    const byDate = new Map();
    for (const e of evs) {
        const arr = byDate.get(e.date) || [];
        arr.push(e);
        byDate.set(e.date, arr);
    }
    const cells = [];
    for (let i = 0; i < firstWk; i++) cells.push('<div class="ll-cn-mcell is-empty"></div>');
    for (let day = 1; day <= daysInMonth; day++) {
        const ds = cnDateStr(y, mo, day);
        const list = (byDate.get(ds) || []).slice().sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
        cells.push(`<div class="ll-cn-mcell${ds === today ? ' is-today' : ''}" data-ds="${ds}">
            <div class="ll-cn-mday"><b>${day}</b></div>
            ${list.slice(0, 4).map((e) => `<div class="ll-cn-mev" data-id="${escapeHtml(e.id)}" style="--cn-ev-color:${CN_COLORS[cnCategoryOf(e)]}"><span>${escapeHtml(e.time ? `${e.time} ` : '')}${escapeHtml(e.title)}</span></div>`).join('')}
            ${list.length > 4 ? `<small style="font-size:10px;color:var(--ll-muted)">还有 ${list.length - 4} 项</small>` : ''}
        </div>`);
    }
    wrap.innerHTML = `<div class="ll-cn-month">
        <div class="ll-cn-month-wk">${['一', '二', '三', '四', '五', '六', '日'].map((w) => `<span>周${w}</span>`).join('')}</div>
        <div class="ll-cn-month-grid">${cells.join('')}</div>
    </div>`;
    wrap.querySelectorAll('.ll-cn-mcell[data-ds]').forEach((cell) => {
        cell.onclick = (e) => {
            const evEl = e.target.closest?.('.ll-cn-mev');
            if (evEl) {
                e.stopPropagation();
                state.selectedEventId = evEl.dataset.id;
                state.phoneStage = 'detail';
                rerender();
                return;
            }
            state.anchorDate = cell.dataset.ds;
            state.viewMode = 'day';
            state.phoneStage = 'detail';
            rerender();
        };
        attachHigContextMenu(cell, [
            { id: 'new', label: '在此日新建日程' },
            { id: 'ai', label: 'AI 排这一天' },
        ], (id) => {
            if (id === 'new') openNewEventDialog(st, cell.dataset.ds, '', rerender, notify);
            if (id === 'ai') runAiPlan([cell.dataset.ds], st, rerender, notify, { replaceAi: true, singleDate: cell.dataset.ds });
        });
    });
}

function renderYearGrid(root, st, evs, rerender) {
    const wrap = root.querySelector('.ll-cn-grid-wrap');
    if (!wrap) return;
    const y = cnParseDate(anchorOf(st)).y;
    const today = cnTodayStr(st);
    const months = Array.from({ length: 12 }, (_, i) => {
        const mo = i + 1;
        const firstWk = (new Date(y, mo - 1, 1).getDay() + 6) % 7;
        const days = new Date(y, mo, 0).getDate();
        const bySet = new Set(evs.filter((e) => String(e.date || '').startsWith(`${y}-${cnPad(mo)}-`)).map((e) => e.date));
        const cells = Array.from({ length: firstWk }, () => '<span></span>');
        for (let d = 1; d <= days; d++) {
            const ds = cnDateStr(y, mo, d);
            cells.push(`<span class="ll-cn-ym-d${ds === today ? ' is-today' : (bySet.has(ds) ? ' has-ev' : '')}">${d}</span>`);
        }
        return `<div class="ll-cn-ym" data-mo="${mo}"><b>${mo} 月</b><div class="ll-cn-ym-grid">${cells.join('')}</div></div>`;
    }).join('');
    wrap.innerHTML = `<div class="ll-cn-year">${months}</div>`;
    wrap.querySelectorAll('.ll-cn-ym').forEach((el) => {
        el.onclick = () => {
            state.anchorDate = cnDateStr(y, Number(el.dataset.mo), 1);
            state.viewMode = 'month';
            rerender();
        };
    });
}

function renderInspector(root, st, rerender, notify) {
    const insp = root.querySelector('.ll-cn-inspector');
    if (!insp) return;
    if (!state.inspector) { insp.style.display = 'none'; return; }
    insp.style.display = '';
    const ev = st.calendar.find((x) => x.id === state.selectedEventId);
    if (!ev) {
        insp.innerHTML = `<div class="ll-cn-insp-head">日程详情</div><div class="ll-cn-empty"><span>从时间网格选择一个日程</span><small>点击空白处可直接新建</small></div>`;
        return;
    }
    const places = ensureGeo(st).places || [];
    const evPlace = !ev.done && !getActiveRide(st) ? resolveEventPlace(st, ev) : null;
    insp.innerHTML = `
        <div class="ll-cn-insp-head"><span>日程详情</span><span class="ll-cn-src-chip">${cnSourceLabel(ev)}</span></div>
        <div class="ll-cn-form">
            <label class="ll-cn-field">标题<input data-f="title" value="${escapeHtml(ev.title || '')}" maxlength="60" /></label>
            <div class="ll-cn-field-row">
                <label class="ll-cn-field">日期<input data-f="date" type="date" value="${escapeHtml(ev.date || '')}" /></label>
                <label class="ll-cn-field">时间<input data-f="time" type="time" value="${escapeHtml(ev.time || '')}" /></label>
            </div>
            <label class="ll-cn-field">参与人<input data-f="rel" value="${escapeHtml(ev.relatedName || '')}" placeholder="相关角色" maxlength="40" /></label>
            <label class="ll-cn-field">地点<select data-f="place"><option value="">不指定</option>${places.map((p) => `<option value="${escapeHtml(p.id)}"${p.id === ev.placeId ? ' selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}</select></label>
            <label class="ll-cn-field">备注<textarea data-f="note" rows="3" maxlength="200">${escapeHtml(ev.note || '')}</textarea></label>
            <div style="padding:2px 0">${cnCheckbox(Boolean(ev.done), '已完成')}</div>
        </div>
        <div class="ll-cn-insp-acts">
            ${evPlace ? '<button type="button" class="ll-btn-xs ll-btn-pri" id="ll-cn-ride">叫车前往</button>' : ''}
            ${ev.noteId ? `<button type="button" class="ll-btn-xs" id="ll-cn-gonote">查看待办</button>` : ''}
            <button type="button" class="ll-btn-xs ll-btn-danger" id="ll-cn-delve">删除</button>
        </div>
    `;
    const bindField = (key, prop) => {
        const el = insp.querySelector(`[data-f="${key}"]`);
        if (!el) return;
        el.onchange = () => {
            let v = el.value;
            if (prop === 'date') { v = normalizeDateInput(v); if (!v) { notify?.('日期格式无效'); el.value = ev.date; return; } }
            if (prop === 'time') v = normalizeTimeInput(v) || '';
            if (prop === 'place') {
                const p = places.find((x) => x.id === v);
                ev.placeId = p?.id || '';
                ev.placeName = p?.name || '';
            } else ev[prop] = String(v || '').slice(0, prop === 'note' ? 200 : 60);
            if (prop === 'date') state.anchorDate = ev.date;
            saveChatState(); syncPromptInjectionToST();
            notify?.('已更新');
            rerender();
        };
    };
    bindField('title', 'title');
    bindField('date', 'date');
    bindField('time', 'time');
    bindField('rel', 'relatedName');
    bindField('place', 'placeId');
    bindField('note', 'note');
    insp.querySelector('.ll-cn-cbox input').onchange = (e) => {
        ev.done = e.target.checked;
        if (ev.noteId) {
            const nt = st.notes.find((x) => x.id === ev.noteId);
            if (nt) nt.done = ev.done;
        }
        if (ev.done) recordPendingStoryEvent(`完成了 ${ev.date} 的日程「${ev.title}」`, { type: 'calendar', tier: 'ambient' });
        saveChatState(); syncPromptInjectionToST(); rerender();
    };
    const rideBtn = insp.querySelector('#ll-cn-ride');
    if (rideBtn) rideBtn.onclick = () => openQuickRideDialog(st, evPlace.id, { rerender });
    const noteBtn = insp.querySelector('#ll-cn-gonote');
    if (noteBtn) noteBtn.onclick = () => import('./ui-notes-hig.js').then((m) => m.focusNotesApp?.(ev.noteId)).catch(() => {});
    bindSoftConfirm(insp.querySelector('#ll-cn-delve'), () => {
        st.calendar = st.calendar.filter((x) => x.id !== ev.id);
        state.selectedEventId = '';
        saveChatState(); rerender();
    }, { confirmText: '删除' });
}

function renderPhoneNav(root, st, rerender, notify) {
    const nav = root.querySelector('.ll-cn-phonelabel');
    if (!nav) return;
    const back = state.phoneStage === 'detail'
        ? `<button type="button" class="ll-hig-back" id="ll-cn-pback">${cnIcon('chevLeft', 17)}<span>日历</span></button>` : '';
    nav.innerHTML = `
        ${back}
        <div class="ll-hig-nav-title">${escapeHtml(spanTitle(st))}</div>
        <div class="ll-hig-nav-right">
            <button type="button" class="ll-hig-btn" id="ll-cn-ptoday" title="今天">今</button>
            <button type="button" class="ll-hig-btn" id="ll-cn-pseg" title="视图切换" aria-label="视图切换">${cnIcon('calendar', 16)}</button>
            ${higBtn('ll-cn-padd', 'plus', '新建日程')}
        </div>
    `;
    nav.querySelector('#ll-cn-ptoday').onclick = () => { state.anchorDate = cnTodayStr(st); state.phoneStage = 'list'; rerender(); };
    nav.querySelector('#ll-cn-pseg').onclick = (e) => {
        const order = ['day', 'week', 'month', 'year'];
        const labels = { day: '日', week: '周', month: '月', year: '年' };
        openHigMenu({
            x: e.clientX, y: e.clientY,
            items: order.map((id) => ({ id, label: `${labels[id]}视图`, icon: 'checkmark' })),
            onPick: (id) => { state.viewMode = id; rerender(); },
        });
    };
    nav.querySelector('#ll-cn-padd').onclick = () => openNewEventDialog(st, anchorOf(st), '', rerender, notify);
    const b = nav.querySelector('#ll-cn-pback');
    if (b) b.onclick = () => { state.phoneStage = 'list'; rerender(); };
}

function emptyHint(st, rerender, notify) {
    return `<div class="ll-cn-empty"><span>这一天还没有日程</span><small>新建日程，或让 AI 排今天</small>
        <div style="display:flex; gap:6px; margin-top:4px;">
            <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-cn-empty-add">新建日程</button>
            <button type="button" class="ll-btn-xs" id="ll-cn-empty-ai">AI 排今天</button>
        </div></div>`;
}

function bindEmpty(root, st, rerender, notify) {
    const a = root.querySelector('#ll-cn-empty-add');
    if (a) a.onclick = () => openNewEventDialog(st, anchorOf(st), '', rerender, notify);
    const b = root.querySelector('#ll-cn-empty-ai');
    if (b) b.onclick = () => aiPlanToday(st, rerender, notify);
}

export function renderCalendarApp(root, { rerender, notify, setPhoneTabs } = {}) {
    installCalNotesStyles();
    clearAppBadge('calendar');
    const st = getChatState();
    if (!anchorOf(st)) state.anchorDate = cnTodayStr(st);
    const tier = higTier(root);
    if (typeof setPhoneTabs === 'function') setPhoneTabs(null);
    const evs = eventsOf(st);
    const isPhone = tier === 'phone';
    const showInsp = state.inspector && tier === 'desktop';

    const title = spanTitle(st);
    const seg = higSegmented('ll-cn-seg', [{ id: 'day', label: '日' }, { id: 'week', label: '周' }, { id: 'month', label: '月' }, { id: 'year', label: '年' }], state.viewMode);
    const lead = tier === 'phone'
        ? ''
        : `<button type="button" class="ll-hig-btn" id="ll-cn-tb-side" title="显示或收起分类侧栏">${cnIcon('sidebarLeft', 16)}</button>
           <button type="button" class="ll-hig-btn" id="ll-cn-tb-today" title="今天">${cnIcon('calendar', 16)}</button>
           <button type="button" class="ll-hig-btn" id="ll-cn-tb-prev" title="上一页">${cnIcon('chevLeft', 16)}</button>
           <button type="button" class="ll-hig-btn" id="ll-cn-tb-next" title="下一页">${cnIcon('chevRight', 16)}</button>${seg}`;
    const trail = `${!isPhone ? higSearch('ll-cn-search', '搜索日程', state.search) : ''}
        ${tier === 'desktop' ? higBtn('ll-cn-tb-insp', 'infoCircle', '日程详情', { active: showInsp, title: '显示或收起日程详情' }) : ''}
        ${higBtn('ll-cn-tb-add', 'plus', '新建日程')}
        ${higBtn('ll-cn-tb-more', 'ellipsis', '更多')}`;

    root.innerHTML = `
        <div class="ll-hig-app ll-cn-app ll-cn-cal" data-hig="${tier}" data-stage="${isPhone ? state.phoneStage : 'main'}">
            ${isPhone
                ? `<header class="ll-hig-navbar ll-cn-phonelabel"></header>`
                : higToolbar({ title, subtitle: `${st.worldTime.date} · ${worldTimeSourceLabel(st.worldTime)}`, leading: lead, trailing: trail })}
            ${!isPhone ? `<div class="ll-cn-body">` : ''}
                ${!isPhone ? `<aside class="ll-hig-rail ll-cn-sidebar"></aside><div class="ll-hig-divider" data-resize="rail"></div>` : ''}
                <main class="ll-hig-detail ll-cn-main">
                    <div class="ll-cn-grid-wrap"></div>
                </main>
                ${showInsp ? '<div class="ll-hig-divider" data-resize="insp"></div>' : ''}<aside class="ll-hig-inspector ll-cn-inspector"${showInsp ? '' : ' style="display:none"'}></aside>
            ${!isPhone ? '</div>' : ''}
        </div>
    `;

    if (isPhone) renderPhoneNav(root, st, rerender, notify);
    else {
        const sideBtn = root.querySelector('#ll-cn-tb-side');
        let sideHidden = false;
        const sideEl = root.querySelector('.ll-cn-sidebar');
        const sideDiv = root.querySelector('.ll-hig-divider[data-resize="rail"]');
        if (sideBtn) sideBtn.onclick = () => {
            sideHidden = !sideHidden;
            sideEl.style.display = sideHidden ? 'none' : '';
            sideDiv.style.display = sideHidden ? 'none' : '';
        };
        const onTb = (id, fn) => { const b = root.querySelector(id); if (b) b.onclick = fn; };
        onTb('#ll-cn-tb-today', () => { state.anchorDate = cnTodayStr(st); rerender(); });
        onTb('#ll-cn-tb-prev', () => { shiftAnchor(-1); rerender(); });
        onTb('#ll-cn-tb-next', () => { shiftAnchor(1); rerender(); });
        onTb('#ll-cn-tb-add', () => openNewEventDialog(st, anchorOf(st), '', rerender, notify));
        onTb('#ll-cn-tb-insp', () => { state.inspector = !state.inspector; rerender(); });
        const searchEl = root.querySelector('#ll-cn-search');
        if (searchEl) searchEl.oninput = () => { state.search = searchEl.value; rerender(); const again = root.querySelector('#ll-cn-search'); if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); } };
        onTb('#ll-cn-tb-more', (e) => openHigMenu({
            x: e.clientX, y: e.clientY,
            items: [
                { id: 'aiDay', label: 'AI 排这一天', icon: 'sparkle' },
                { id: 'aiMulti', label: 'AI 排多日', icon: 'sparkle' },
                { id: 'nextDay', label: '推进一天', icon: 'clock' },
                { id: 'clock', label: '校准时钟', icon: 'clock' },
            ],
            onPick: (id) => {
                if (id === 'aiDay') aiPlanToday(st, rerender, notify);
                if (id === 'aiMulti') aiPlanMulti(st, rerender, notify);
                if (id === 'nextDay') nextWorldDay(st, rerender, notify);
                if (id === 'clock') openClockDialog(st, rerender, notify);
            },
        }));
        root.querySelectorAll('#ll-cn-seg [data-seg]').forEach((b) => {
            b.onclick = () => { state.viewMode = b.dataset.seg; rerender(); };
        });
        renderSidebar(root, st, evs, rerender, notify);
    }

    const wrap = root.querySelector('.ll-cn-grid-wrap');
    if (state.viewMode === 'day') {
        renderTimeGrid(root, st, evs, [anchorOf(st)], rerender, notify);
        if (isPhone && !evs.some((e) => e.date === anchorOf(st))) {
            wrap.insertAdjacentHTML('beforeend', emptyHint(st, rerender, notify));
            bindEmpty(root, st, rerender, notify);
        }
    } else if (state.viewMode === 'week') {
        if (isPhone) {
            // iOS 周视图用日程列表压栈，不横排七列
            const days = cnWeekDates(anchorOf(st));
            const list = evs.filter((e) => days.includes(e.date)).sort((a, b) => `${a.date} ${a.time || '99:99'}`.localeCompare(`${b.date} ${b.time || '99:99'}`));
            wrap.innerHTML = list.length ? `<div class="ll-cn-list-scroll">${list.map((e) => `<button type="button" class="ll-hig-row" data-id="${escapeHtml(e.id)}">
                <span class="ll-cn-dot" style="width:9px;height:9px;border-radius:50%;background:${CN_COLORS[cnCategoryOf(e)]};flex:0 0 9px"></span>
                <span class="ll-hig-row-main"><span class="ll-hig-row-title">${escapeHtml(e.title)}</span><span class="ll-hig-row-sub">${escapeHtml(e.date)} 周${cnWeekdayCn(e.date)} ${escapeHtml(e.time || '')} · ${cnSourceLabel(e)}</span></span>
            </button>`).join('')}</div>` : emptyHint(st, rerender, notify);
            wrap.querySelectorAll('[data-id]').forEach((b) => {
                b.onclick = () => { state.selectedEventId = b.dataset.id; state.phoneStage = 'detail'; rerender(); };
            });
            bindEmpty(root, st, rerender, notify);
        } else renderTimeGrid(root, st, evs, cnWeekDates(anchorOf(st)), rerender, notify);
    } else if (state.viewMode === 'month') renderMonthGrid(root, st, evs, rerender, notify);
    else renderYearGrid(root, st, evs, rerender);

    if (showInsp) renderInspector(root, st, rerender, notify);
    if (isPhone && state.phoneStage === 'detail') renderInspector(root, st, rerender, notify);
    attachHigDividers(root.querySelector('.ll-cn-app'), { listMin: 180, listMax: 280, inspMin: 250, inspMax: 400 });
}

/** 从跨模块行程 / 对话约定统一入口写入日历并标注来源（复用已有 placeId / source） */
export function addCrossModuleEvent({ title = '', date = '', time = '', note = '', relatedName = '', placeId = '', placeName = '', source = 'story' } = {}) {
    const st = getChatState();
    const ds = normalizeDateInput(date) || cnTodayStr(st);
    if (!title) return { ok: false };
    const ev = {
        id: uid('cal'), date: ds, time: normalizeTimeInput(time) || '', title: String(title).slice(0, 60),
        note: String(note || '').slice(0, 200), relatedName: String(relatedName || '').slice(0, 40),
        placeId, placeName, done: false, source,
    };
    st.calendar.push(ev);
    st.calendar.sort((a, b) => `${a.date} ${a.time || '99:99'}`.localeCompare(`${b.date} ${b.time || '99:99'}`));
    saveChatState();
    return { ok: true, event: ev };
}
