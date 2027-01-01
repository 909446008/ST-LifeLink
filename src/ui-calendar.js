/**
 * ST-LifeLink · 日历应用 v2.3（月份切换 / 多选批量 AI 排程 / 单日详情时间轴 / 单日重 Roll / 待办联动）
 */

import { escapeHtml, uid, bindSoftConfirm, getActiveChatId } from './utils.js';
import { getChatState, saveChatState, recordPendingStoryEvent, registerSessionResetHook } from './storage.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { registerActionHandler, enqueuePendingAction, notifyUi, refreshUi } from './sync-gate.js';
import { openFormDialog } from './ui-dialog.js';
import { advanceWorldDay, weekdayOf, deviceWorldTime, worldTimeSourceLabel } from './world-clock.js';
import { planDaysWithAI } from './calendar-engine.js';
import { clearAppBadge } from './badges.js';
import { getPaneSizeClass, getListLayout } from './ui-size-class.js';
import { openAnchorMenu } from './ui-controls.js';
import { ensureGeo, currentPlace } from './geo-engine.js';
import { openQuickRideDialog } from './ui-ride.js';
import { getActiveRide } from './ride-engine.js';

/** 赴约地点：结构化 placeId / placeName 优先，旧日程保留文本匹配兜底 */
function resolveEventPlace(st, ev) {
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

function bindOverflowMenu(anchor, items) {
    if (!anchor) return;
    anchor.onclick = (e) => {
        e.stopPropagation();
        openAnchorMenu({
            anchor,
            items: items.map((it) => ({ id: it.id, label: it.label })),
            onPick: (id) => {
                const hit = items.find((x) => x.id === id);
                if (hit?.run) hit.run();
            },
        });
    };
}

let viewYear = 0;
let viewMonth = 0;
let detailDate = ''; // 非空时进入单日详情时间轴视图
let multiMode = false;
let pickedDates = new Set();
let compactView = 'day'; // 矮容器优先显示当日时间轴，需要时切整月

registerSessionResetHook(() => {
    viewYear = 0; viewMonth = 0; detailDate = ''; multiMode = false; pickedDates = new Set(); compactView = 'day';
});

// AI 排程走派生动作闸门：等扫描队列排空且无未确认重 roll 后才出队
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

function ensureViewMonth(worldDate) {
    const m = String(worldDate || '').match(/^(\d{4})-(\d{1,2})/);
    const now = new Date();
    if (!viewYear || !viewMonth) {
        viewYear = m ? Number(m[1]) : now.getFullYear();
        viewMonth = m ? Number(m[2]) : (now.getMonth() + 1);
    }
}

function buildMonthGridHtml(y, mo, todayStr, events) {
    const firstWk = new Date(y, mo - 1, 1).getDay();
    const daysInMonth = new Date(y, mo, 0).getDate();
    const byDate = new Map();
    for (const e of (events || [])) {
        const list = byDate.get(e.date) || [];
        list.push(e);
        byDate.set(e.date, list);
    }
    const cells = [];
    for (let i = 0; i < firstWk; i++) cells.push('<span class="ll-cal-cell is-empty"></span>');
    for (let d = 1; d <= daysInMonth; d++) {
        const ds = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const list = byDate.get(ds) || [];
        const isToday = ds === todayStr;
        const isSel = multiMode && pickedDates.has(ds);
        const isPast = Boolean(todayStr && ds < todayStr);
        const dots = list.slice(0, 3).map((e) => `<i class="${e.done ? 'is-done' : (e.source === 'ai' ? 'is-ai' : '')}"></i>`).join('');
        cells.push(`<button type="button" class="ll-cal-cell ${isToday ? 'is-today' : ''} ${isSel ? 'is-sel' : ''} ${isPast ? 'is-past' : ''}" data-ds="${ds}"><span>${d}</span><span class="ll-cal-dots">${dots}</span></button>`);
    }
    return `
        <div class="ll-cal-box">
            <div class="ll-cal-nav">
                <button type="button" class="ll-cal-navbtn" id="ll-cal-prev" title="上个月">‹</button>
                <b>${y} 年 ${mo} 月</b>
                <div style="display:flex; gap:4px;">
                    <button type="button" class="ll-cal-navbtn" id="ll-cal-today" title="回到今天">今</button>
                    <button type="button" class="ll-cal-navbtn" id="ll-cal-nextm" title="下个月">›</button>
                </div>
            </div>
            <div class="ll-cal-wk"><span>日</span><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span></div>
            <div class="ll-cal-grid">${cells.join('')}</div>
        </div>
    `;
}

function normalizeDateInput(raw) {
    const m = String(raw || '').trim().match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (!m) return '';
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (y < 1000 || y > 9999 || mo < 1 || mo > 12 || d < 1 || d > 31) return '';
    const dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return '';
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

async function openNewEventDialog(st, defaultDate, rerender) {
    const places = ensureGeo(st).places || [];
    const res = await openFormDialog({
        title: '新建日程',
        fields: [
            { name: 'title', label: '日程标题', required: true },
            { name: 'date', label: '日期 (YYYY-MM-DD)', value: defaultDate || st.worldTime.date, required: true },
            { name: 'time', label: '时间（可选）', placeholder: '如 19:30' },
            { name: 'rel', label: '相关人物（可选）' },
            { name: 'place', label: '赴约地点（可选）', type: 'select', value: '', options: [{ value: '', label: '不指定' }, ...places.map((p) => ({ value: p.id, label: p.name }))] },
            { name: 'note', label: '备注（可选）', type: 'textarea', rows: 2 },
        ],
        submitText: '保存',
        onSubmit: (vals) => {
            const norm = normalizeDateInput(vals.date);
            if (!norm) throw new Error('日期格式无效，请使用如 2026-10-12');
            vals.date = norm;
        },
    });
    if (!res?.title) return;
    const chosen = places.find((p) => p.id === res.place);
    st.calendar.push({
        id: uid('cal'), date: res.date, time: res.time || '', title: res.title,
        note: res.note || '', relatedName: res.rel || '',
        placeId: chosen?.id || '', placeName: chosen?.name || '',
        done: false, source: 'user',
    });
    st.calendar.sort((a, b) => `${a.date} ${a.time || '99:99'}`.localeCompare(`${b.date} ${b.time || '99:99'}`));
    recordPendingStoryEvent(`在手机日历新增日程：${res.date}「${res.title}」`, { type: 'calendar' });
    saveChatState(); syncPromptInjectionToST(); rerender();
}

async function openClockDialog(st, rerender, notify) {
    const res = await openFormDialog({
        title: '校准时钟',
        fields: [
            { name: 'date', label: '日期 (YYYY-MM-DD)', value: st.worldTime.date, required: true },
            { name: 'time', label: '时间 (HH:MM)', value: st.worldTime.time || '09:00', required: true },
            {
                name: 'mode', label: '时钟模式', type: 'select', value: st.worldTime.source === 'device' ? 'device' : 'manual',
                options: [
                    { value: 'manual', label: '锁定为上方剧情时间' },
                    { value: 'device', label: '恢复跟随设备实时时间' },
                ],
            },
        ],
        submitText: '应用',
        onSubmit: (vals) => {
            if (vals.mode === 'device') return;
            const norm = normalizeDateInput(vals.date);
            if (!norm) throw new Error('日期格式无效，请使用如 2026-10-12');
            const tm = String(vals.time || '').trim().match(/^([01]?\d|2[0-3])[:：]([0-5]\d)$/);
            if (!tm) throw new Error('时间格式无效，请使用如 09:30');
            vals.date = norm;
            vals.time = `${String(Number(tm[1])).padStart(2, '0')}:${tm[2]}`;
        },
    });
    if (!res) return;
    if (res.mode === 'device') {
        const live = deviceWorldTime();
        st.worldTime = { ...live, dayCount: st.worldTime.dayCount || 1, source: 'device' };
        notify('已切回设备实时时间');
    } else {
        st.worldTime.date = res.date;
        st.worldTime.weekday = weekdayOf(res.date) || st.worldTime.weekday;
        st.worldTime.time = res.time;
        st.worldTime.source = 'manual';
        viewYear = 0; viewMonth = 0;
        notify(`时钟已设为 ${res.date} ${res.time}`);
    }
    saveChatState(); rerender();
}

function renderDayDetail(root, st, ds, { rerender, notify, compactMode = false, embedded = false }) {
    const sc = getPaneSizeClass(root);
    const compact = compactMode || sc.v === 'compact' || sc.h === 'compact';
    const meta = st.dayMeta?.[ds] || {};
    const events = st.calendar.filter((e) => e.date === ds).sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
    const freeTodos = st.notes.filter((n) => !n.done && n.dueDate !== ds);
    const isToday = ds === st.worldTime.date;

    root.innerHTML = `
        <div class="ll-pane ${compact ? 'is-compact-v' : ''}">
            <div class="ll-pane-head">
                ${compactMode
                    ? '<button type="button" class="ll-btn-xs" id="ll-day-month">查看整月 ›</button>'
                    : (embedded ? '' : '<button type="button" class="ll-btn-xs" id="ll-day-back">‹ 月历</button>')}
                <div style="display:flex; gap:5px; flex-wrap:wrap; justify-content:flex-end;">
                    ${compact
                        ? '<button type="button" class="ll-row-more" id="ll-day-more" title="更多操作">⋯</button>'
                        : `<button type="button" class="ll-btn-xs" id="ll-day-reroll">${events.some((e) => e.source === 'ai') ? '重 Roll 本日' : 'AI 排这一天'}</button>
                           <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-day-add">新建日程</button>`}
                </div>
            </div>
            <div class="ll-day-hero">
                <small>${isToday ? '今天 · ' : ''}${escapeHtml(weekdayOf(ds))}</small>
                <b>${escapeHtml(ds)}</b>
                <div class="ll-day-tagline">${meta.tagline ? escapeHtml(meta.tagline) : '暂无当日备注'}</div>
            </div>
            <div class="ll-sec-title">日程时间轴 (${events.length})</div>
            <div class="ll-timeline" id="ll-day-tl"></div>
            ${!compactMode && freeTodos.length ? `<div class="ll-sec-title">可安排的备忘待办 (${freeTodos.length})</div><div class="ll-list" id="ll-day-todos"></div>` : ''}
        </div>
    `;

    const backBtn = root.querySelector('#ll-day-back');
    if (backBtn) backBtn.onclick = () => { detailDate = ''; rerender(); };
    const monthBtn = root.querySelector('#ll-day-month');
    if (monthBtn) monthBtn.onclick = () => { compactView = 'month'; rerender(); };
    const addBtn = root.querySelector('#ll-day-add');
    if (addBtn) addBtn.onclick = () => openNewEventDialog(st, ds, rerender);
    const doReroll = () => {
        enqueuePendingAction('calendar.plan', { dates: [ds], replaceAi: true, includeTodos: true, singleDate: ds }, { chatId: getActiveChatId() });
        notify('已排入队列，等待正文同步完成后生成');
        rerender();
    };
    const rerollBtn = root.querySelector('#ll-day-reroll');
    if (rerollBtn) rerollBtn.onclick = doReroll;
    bindOverflowMenu(root.querySelector('#ll-day-more'), [
        { id: 'reroll', label: events.some((e) => e.source === 'ai') ? '重 Roll 本日' : 'AI 排这一天', run: doReroll },
        { id: 'add', label: '新建日程', run: () => openNewEventDialog(st, ds, rerender) },
    ]);

    const tl = root.querySelector('#ll-day-tl');
    if (!events.length) {
        tl.innerHTML = '<div class="ll-empty-sm">当日暂无日程</div>';
    } else {
        events.forEach((ev) => {
            const item = document.createElement('div');
            item.className = `ll-tl-item ${ev.source === 'ai' ? 'is-ai' : ''} ${ev.done ? 'is-done' : ''}`;
            const srcLabel = ev.source === 'ai' ? '<em class="ll-src-tag">AI 排程</em>' : (ev.source === 'story' ? '<em class="ll-src-tag">正楼</em>' : '');
            const evPlace = !ev.done && !getActiveRide(st) ? resolveEventPlace(st, ev) : null;
            const rideBtn = evPlace ? `<button type="button" class="ll-btn-xs" data-ride="${escapeHtml(evPlace.id)}" title="叫车前往「${escapeHtml(evPlace.name)}」">叫车</button>` : '';
            item.innerHTML = `
                <div class="ll-tl-time">${escapeHtml(ev.time || '全天')}</div>
                <div class="ll-tl-rail"><i></i></div>
                <div class="ll-tl-card">
                    <input type="checkbox" ${ev.done ? 'checked' : ''} />
                    <div class="ll-row-main">
                        <div class="ll-row-title"><b>${escapeHtml(ev.title)}</b>${srcLabel}</div>
                        ${ev.relatedName ? `<small>相关：${escapeHtml(ev.relatedName)}</small>` : ''}
                        ${evPlace ? `<small>地点：${escapeHtml(evPlace.name)}</small>` : ''}
                        ${ev.note ? `<small>${escapeHtml(ev.note)}</small>` : ''}
                    </div>
                    ${rideBtn}
                    <button type="button" class="ll-btn-xs ll-btn-danger">删</button>
                </div>
            `;
            const rideGo = item.querySelector('[data-ride]');
            if (rideGo) rideGo.onclick = (e) => {
                e.stopPropagation();
                openQuickRideDialog(st, rideGo.dataset.ride, { rerender });
            };
            item.querySelector('input').onchange = (e) => {
                ev.done = e.target.checked;
                if (ev.noteId) {
                    const nt = st.notes.find((x) => x.id === ev.noteId);
                    if (nt) nt.done = ev.done;
                }
                if (ev.done) {
                    recordPendingStoryEvent(`完成了 ${ds} 的日程「${ev.title}」`, { type: 'calendar', tier: 'ambient' });
                    syncPromptInjectionToST();
                }
                saveChatState(); rerender();
            };
            bindSoftConfirm(item.querySelector('.ll-btn-danger'), () => {
                st.calendar = st.calendar.filter((x) => x.id !== ev.id);
                saveChatState(); rerender();
            }, { confirmText: '确认' });
            tl.appendChild(item);
        });
    }

    const todoBox = root.querySelector('#ll-day-todos');
    if (todoBox) {
        freeTodos.slice(0, 6).forEach((n) => {
            const row = document.createElement('div'); row.className = 'll-card-row';
            row.innerHTML = `<div class="ll-row-main"><b>${escapeHtml(n.title)}</b>${n.content ? `<small>${escapeHtml(n.content)}</small>` : ''}</div><button type="button" class="ll-btn-xs">排到这天</button>`;
            row.querySelector('button').onclick = () => {
                n.dueDate = ds;
                st.calendar.push({ id: uid('cal'), date: ds, time: '', title: n.title, note: n.content || '', relatedName: '', noteId: n.id, done: false, source: 'user' });
                saveChatState(); notify(`已排入 ${ds}`); rerender();
            };
            todoBox.appendChild(row);
        });
    }
}

function renderMonthPane(root, st, { rerender, notify, compactV = false, compactH = false, split = false }) {
    const monthPrefix = `${viewYear}-${String(viewMonth).padStart(2, '0')}`;
    const monthEvents = st.calendar.filter((e) => String(e.date || '').startsWith(monthPrefix));
    const todayEvents = st.calendar.filter((e) => e.date === st.worldTime.date)
        .sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
    const listEvents = compactV ? todayEvents.slice(0, 3) : monthEvents;
    // 双栏月历列较窄：头部统一收进「⋯」，日期芯片只留日期，避免标题与按钮挤压换行
    const headCompact = compactV || compactH || split;
    const listTitle = compactV
        ? `当日日程 (${todayEvents.length}) · 点日期看日详情`
        : (split ? `本月日程 (${monthEvents.length})` : `本月日程 (${monthEvents.length}) · 点上方任意日期看日详情`);

    root.innerHTML = `
        <div class="ll-pane ${compactV ? 'is-compact-v' : ''} ${compactH ? 'is-compact-h' : ''}">
            <div class="ll-pane-head">
                <div style="display:flex; align-items:center; gap:6px;">
                    ${compactV ? '<button type="button" class="ll-btn-xs" id="ll-cal-dayview">‹ 今日</button>' : ''}
                    <b>日历</b><button type="button" class="ll-chip" id="ll-cal-clk" style="margin-left:2px;cursor:pointer;" title="点击校准时间">${escapeHtml(compactV || split ? st.worldTime.date : `${st.worldTime.date} · ${worldTimeSourceLabel(st.worldTime)}`)}</button>
                </div>
                <div style="display:flex; gap:5px; flex-wrap:wrap; justify-content:flex-end;">
                    ${headCompact
                        ? '<button type="button" class="ll-row-more" id="ll-cal-more" title="更多操作">⋯</button>'
                        : `<button type="button" class="ll-btn-xs ${multiMode ? 'll-btn-pri' : ''}" id="ll-cal-multi">${multiMode ? '退出多选' : 'AI 排程'}</button>
                           <button type="button" class="ll-btn-xs" id="ll-cal-next">推进一天</button>
                           <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-cal-add">新建</button>`}
                </div>
            </div>
            ${buildMonthGridHtml(viewYear, viewMonth, st.worldTime.date, st.calendar)}
            ${multiMode ? `
                <div class="ll-cal-selbar">
                    <span>已选 <b>${pickedDates.size}</b> 天（点日期可多选）</span>
                    <button type="button" class="ll-btn-xs" id="ll-cal-selclr">清空</button>
                    <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-cal-plan" ${pickedDates.size ? '' : 'disabled'}>开始安排</button>
                </div>
            ` : ''}
            <div class="ll-sec-title">${listTitle}</div>
            <div class="ll-list" id="ll-cal-list"></div>
        </div>
    `;

    root.querySelector('#ll-cal-clk').onclick = () => openClockDialog(st, rerender, notify);
    const dayViewBtn = root.querySelector('#ll-cal-dayview');
    if (dayViewBtn) dayViewBtn.onclick = () => { compactView = 'day'; rerender(); };
    const multiBtn = root.querySelector('#ll-cal-multi');
    if (multiBtn) multiBtn.onclick = () => { multiMode = !multiMode; if (!multiMode) pickedDates.clear(); rerender(); };
    root.querySelector('#ll-cal-prev').onclick = () => { viewMonth--; if (viewMonth < 1) { viewMonth = 12; viewYear--; } rerender(); };
    root.querySelector('#ll-cal-nextm').onclick = () => { viewMonth++; if (viewMonth > 12) { viewMonth = 1; viewYear++; } rerender(); };
    root.querySelector('#ll-cal-today').onclick = () => { viewYear = 0; viewMonth = 0; ensureViewMonth(st.worldTime.date); rerender(); };
    const doNextDay = () => {
        const r = advanceWorldDay(st, 1);
        viewYear = 0; viewMonth = 0;
        saveChatState(); rerender();
        if (r?.notes?.length) notify(r.notes.join('；'));
    };
    const nextBtn = root.querySelector('#ll-cal-next');
    if (nextBtn) nextBtn.onclick = doNextDay;
    const addBtn = root.querySelector('#ll-cal-add');
    if (addBtn) addBtn.onclick = () => openNewEventDialog(st, st.worldTime.date, rerender);
    bindOverflowMenu(root.querySelector('#ll-cal-more'), [
        { id: 'multi', label: multiMode ? '退出多选' : 'AI 排程', run: () => { multiMode = !multiMode; if (!multiMode) pickedDates.clear(); rerender(); } },
        { id: 'next', label: '推进一天', run: doNextDay },
        { id: 'add', label: '新建日程', run: () => openNewEventDialog(st, st.worldTime.date, rerender) },
    ]);

    root.querySelectorAll('.ll-cal-cell[data-ds]').forEach((b) => {
        b.onclick = () => {
            const ds = b.dataset.ds;
            if (multiMode) {
                if (pickedDates.has(ds)) pickedDates.delete(ds); else pickedDates.add(ds);
                rerender();
            } else {
                detailDate = ds;
                rerender();
            }
        };
    });

    const clrBtn = root.querySelector('#ll-cal-selclr');
    if (clrBtn) clrBtn.onclick = () => { pickedDates.clear(); rerender(); };
    const planBtn = root.querySelector('#ll-cal-plan');
    if (planBtn) planBtn.onclick = async () => {
        const dates = Array.from(pickedDates).sort();
        if (!dates.length) return;
        const res = await openFormDialog({
            title: `AI 安排 ${dates.length} 天日程`,
            fields: [
                { name: 'focus', label: '安排倾向（可选）', placeholder: '如：推进约会剧情、安排打工兼职、轻松日常' },
                { name: 'todos', label: '备忘录待办处理', type: 'select', value: 'yes', options: [{ value: 'yes', label: '顺便把未完成待办排进去' }, { value: 'no', label: '仅按剧情自由安排' }] },
                { name: 'mode', label: '已有 AI 日程处理', type: 'select', value: 'keep', options: [{ value: 'keep', label: '保留原有，增量补充' }, { value: 'replace', label: '覆盖重 Roll 选中日期的 AI 日程' }] },
            ],
            submitText: '开始排程',
        });
        if (!res) return;
        enqueuePendingAction('calendar.plan', {
            dates,
            focus: res.focus || '',
            includeTodos: res.todos !== 'no',
            replaceAi: res.mode === 'replace',
        }, { chatId: getActiveChatId() });
        multiMode = false;
        pickedDates.clear();
        if (dates.length === 1) detailDate = dates[0];
        notify('已排入队列，等待正文同步完成后生成');
        rerender();
    };

    const listEl = root.querySelector('#ll-cal-list');
    if (!listEvents.length) { listEl.innerHTML = `<div class="ll-empty-sm">${compactV ? '当日暂无日程，点上方日期查看' : '本月暂无日程'}</div>`; return; }
    listEvents.forEach((ev) => {
        const row = document.createElement('div');
        row.className = `ll-card-row ${ev.done ? 'is-done' : ''}`;
        row.style.cursor = 'pointer';
        row.innerHTML = `<input type="checkbox" ${ev.done ? 'checked' : ''} /><div class="ll-row-main"><b>${escapeHtml(ev.title)}</b><small>${escapeHtml(ev.date)} ${escapeHtml(ev.time || '')}${ev.relatedName ? ` · ${escapeHtml(ev.relatedName)}` : ''}</small></div><button type="button" class="ll-btn-xs ll-btn-danger">删除</button>`;
        row.querySelector('input').onclick = (e) => e.stopPropagation();
        row.querySelector('input').onchange = (e) => { ev.done = e.target.checked; saveChatState(); rerender(); };
        row.onclick = () => { detailDate = ev.date; rerender(); };
        bindSoftConfirm(row.querySelector('.ll-btn-danger'), () => { st.calendar = st.calendar.filter((x) => x.id !== ev.id); saveChatState(); rerender(); });
        listEl.appendChild(row);
    });
    if (compactV && todayEvents.length > 3) {
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'll-btn-xs ll-cal-day-all';
        more.textContent = `查看当日全部 ${todayEvents.length} 项 ›`;
        more.onclick = () => { detailDate = st.worldTime.date; rerender(); };
        listEl.appendChild(more);
    }
}

export function renderCalendarApp(root, { rerender, notify }) {
    clearAppBadge('calendar');
    const st = getChatState();
    ensureViewMonth(st.worldTime.date);
    const layout = getListLayout(root);

    // P4c：容器 ≥760 左月历 + 右日详情双栏（≥1080 多列）；<760 单列栈（月历 ⇄ 日详情）
    if (layout.dual) {
        const ds = detailDate || st.worldTime.date;
        root.innerHTML = `
            <div class="ll-cal-wrap" data-layout="${layout.mode}">
                <section class="ll-cal-monthpane" id="ll-cal-monthpane"></section>
                <section class="ll-cal-daypane" id="ll-cal-daypane"></section>
            </div>
        `;
        renderMonthPane(root.querySelector('#ll-cal-monthpane'), st, { rerender, notify, compactV: false, compactH: false, split: true });
        renderDayDetail(root.querySelector('#ll-cal-daypane'), st, ds, { rerender, notify, embedded: true });
        return;
    }

    if (detailDate) { renderDayDetail(root, st, detailDate, { rerender, notify }); return; }

    const sc = getPaneSizeClass(root);
    const compactV = sc.v === 'compact';
    const compactH = sc.h === 'compact';
    // Apple HIG：矮容器优先展示当日时间轴，整月按月视图主动切换，避免整月网格被裁切
    if (compactV && compactView === 'day') {
        renderDayDetail(root, st, st.worldTime.date, { rerender, notify, compactMode: true });
        return;
    }
    renderMonthPane(root, st, { rerender, notify, compactV, compactH, split: false });
}
