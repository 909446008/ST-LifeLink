/**
 * ST-LifeLink · 日历应用 v2.3（月份切换 / 多选批量 AI 排程 / 单日详情时间轴 / 单日重 Roll / 待办联动）
 */

import { escapeHtml, uid, bindSoftConfirm } from './utils.js';
import { getChatState, saveChatState, recordPendingStoryEvent, registerSessionResetHook } from './storage.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { openFormDialog } from './ui-dialog.js';
import { advanceWorldDay, weekdayOf, deviceWorldTime, worldTimeSourceLabel } from './world-clock.js';
import { planDaysWithAI } from './calendar-engine.js';
import { clearAppBadge } from './badges.js';

let viewYear = 0;
let viewMonth = 0;
let detailDate = ''; // 非空时进入单日详情时间轴视图
let multiMode = false;
let pickedDates = new Set();

registerSessionResetHook(() => {
    viewYear = 0; viewMonth = 0; detailDate = ''; multiMode = false; pickedDates = new Set();
});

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
    const res = await openFormDialog({
        title: '新建日程',
        fields: [
            { name: 'title', label: '日程标题', required: true },
            { name: 'date', label: '日期 (YYYY-MM-DD)', value: defaultDate || st.worldTime.date, required: true },
            { name: 'time', label: '时间（可选）', placeholder: '如 19:30' },
            { name: 'rel', label: '相关人物（可选）' },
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
    st.calendar.push({
        id: uid('cal'), date: res.date, time: res.time || '', title: res.title,
        note: res.note || '', relatedName: res.rel || '', done: false, source: 'user',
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

function renderDayDetail(root, st, ds, { rerender, notify }) {
    const meta = st.dayMeta?.[ds] || {};
    const events = st.calendar.filter((e) => e.date === ds).sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
    const freeTodos = st.notes.filter((n) => !n.done && n.dueDate !== ds);
    const isToday = ds === st.worldTime.date;

    root.innerHTML = `
        <div class="ll-pane">
            <div class="ll-pane-head">
                <button type="button" class="ll-btn-xs" id="ll-day-back">‹ 月历</button>
                <div style="display:flex; gap:5px; flex-wrap:wrap; justify-content:flex-end;">
                    <button type="button" class="ll-btn-xs" id="ll-day-reroll">${events.some((e) => e.source === 'ai') ? '重 Roll 本日' : 'AI 排这一天'}</button>
                    <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-day-add">新建日程</button>
                </div>
            </div>
            <div class="ll-day-hero">
                <small>${isToday ? '今天 · ' : ''}${escapeHtml(weekdayOf(ds))}</small>
                <b>${escapeHtml(ds)}</b>
                <div class="ll-day-tagline">${meta.tagline ? escapeHtml(meta.tagline) : '点击「AI 排这一天」结合当前剧情与待办生成今日行程。'}</div>
            </div>
            <div class="ll-sec-title">日程时间轴 (${events.length})</div>
            <div class="ll-timeline" id="ll-day-tl"></div>
            ${freeTodos.length ? `<div class="ll-sec-title">可安排的备忘待办 (${freeTodos.length})</div><div class="ll-list" id="ll-day-todos"></div>` : ''}
        </div>
    `;

    root.querySelector('#ll-day-back').onclick = () => { detailDate = ''; rerender(); };
    root.querySelector('#ll-day-add').onclick = () => openNewEventDialog(st, ds, rerender);
    root.querySelector('#ll-day-reroll').onclick = async (e) => {
        const b = e.currentTarget; const orig = b.textContent;
        b.disabled = true; b.textContent = '排程中…';
        try {
            const r = await planDaysWithAI({ dates: [ds], replaceAi: true, includeTodos: true });
            notify(`已为 ${ds} 安排 ${r.addedCount} 项日程`);
            rerender();
        } catch (err) {
            notify(`排程失败：${err.message}`, 'error');
            b.disabled = false; b.textContent = orig;
        }
    };

    const tl = root.querySelector('#ll-day-tl');
    if (!events.length) {
        tl.innerHTML = '<div class="ll-empty-sm">这一天还是空的，点右上角「AI 排这一天」或「新建日程」</div>';
    } else {
        events.forEach((ev) => {
            const item = document.createElement('div');
            item.className = `ll-tl-item ${ev.source === 'ai' ? 'is-ai' : ''} ${ev.done ? 'is-done' : ''}`;
            const srcLabel = ev.source === 'ai' ? '<em class="ll-src-tag">AI 排程</em>' : (ev.source === 'story' ? '<em class="ll-src-tag">正楼</em>' : '');
            item.innerHTML = `
                <div class="ll-tl-time">${escapeHtml(ev.time || '全天')}</div>
                <div class="ll-tl-rail"><i></i></div>
                <div class="ll-tl-card">
                    <input type="checkbox" ${ev.done ? 'checked' : ''} />
                    <div class="ll-row-main">
                        <div class="ll-row-title"><b>${escapeHtml(ev.title)}</b>${srcLabel}</div>
                        ${ev.relatedName ? `<small>相关：${escapeHtml(ev.relatedName)}</small>` : ''}
                        ${ev.note ? `<small>${escapeHtml(ev.note)}</small>` : ''}
                    </div>
                    <button type="button" class="ll-btn-xs ll-btn-danger">删</button>
                </div>
            `;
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
                saveChatState(); notify(`已将「${n.title}」排入 ${ds}`); rerender();
            };
            todoBox.appendChild(row);
        });
    }
}

export function renderCalendarApp(root, { rerender, notify }) {
    clearAppBadge('calendar');
    const st = getChatState();
    ensureViewMonth(st.worldTime.date);
    if (detailDate) { renderDayDetail(root, st, detailDate, { rerender, notify }); return; }

    const monthPrefix = `${viewYear}-${String(viewMonth).padStart(2, '0')}`;
    const monthEvents = st.calendar.filter((e) => String(e.date || '').startsWith(monthPrefix));

    root.innerHTML = `
        <div class="ll-pane">
            <div class="ll-pane-head">
                <div><b>日历</b><button type="button" class="ll-chip" id="ll-cal-clk" style="margin-left:6px;cursor:pointer;" title="点击校准时间">${escapeHtml(st.worldTime.date)} · ${worldTimeSourceLabel(st.worldTime)}</button></div>
                <div style="display:flex; gap:5px; flex-wrap:wrap; justify-content:flex-end;">
                    <button type="button" class="ll-btn-xs ${multiMode ? 'll-btn-pri' : ''}" id="ll-cal-multi">${multiMode ? '退出多选' : 'AI 排程'}</button>
                    <button type="button" class="ll-btn-xs" id="ll-cal-next">推进一天</button>
                    <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-cal-add">新建</button>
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
            <div class="ll-sec-title">本月日程 (${monthEvents.length}) · 点上方任意日期看日详情</div>
            <div class="ll-list" id="ll-cal-list"></div>
        </div>
    `;

    root.querySelector('#ll-cal-clk').onclick = () => openClockDialog(st, rerender, notify);
    root.querySelector('#ll-cal-multi').onclick = () => { multiMode = !multiMode; if (!multiMode) pickedDates.clear(); rerender(); };
    root.querySelector('#ll-cal-prev').onclick = () => { viewMonth--; if (viewMonth < 1) { viewMonth = 12; viewYear--; } rerender(); };
    root.querySelector('#ll-cal-nextm').onclick = () => { viewMonth++; if (viewMonth > 12) { viewMonth = 1; viewYear++; } rerender(); };
    root.querySelector('#ll-cal-today').onclick = () => { viewYear = 0; viewMonth = 0; ensureViewMonth(st.worldTime.date); rerender(); };
    root.querySelector('#ll-cal-next').onclick = () => {
        const r = advanceWorldDay(st, 1);
        viewYear = 0; viewMonth = 0;
        saveChatState(); rerender();
        if (r?.notes?.length) notify(r.notes.join('；'));
    };
    root.querySelector('#ll-cal-add').onclick = () => openNewEventDialog(st, st.worldTime.date, rerender);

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
        planBtn.disabled = true; planBtn.textContent = '排程中…';
        try {
            const r = await planDaysWithAI({ dates, focus: res.focus, includeTodos: res.todos !== 'no', replaceAi: res.mode === 'replace' });
            multiMode = false; pickedDates.clear();
            if (dates.length === 1) detailDate = dates[0];
            notify(`已为 ${r.days} 天生成 ${r.addedCount} 项日程`);
            rerender();
        } catch (err) {
            notify(`排程失败：${err.message}`, 'error');
            planBtn.disabled = false; planBtn.textContent = '开始安排';
        }
    };

    const listEl = root.querySelector('#ll-cal-list');
    if (!monthEvents.length) { listEl.innerHTML = '<div class="ll-empty-sm">本月暂无日程，点「AI 排程」选中几天即可一键规划</div>'; return; }
    monthEvents.forEach((ev) => {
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
}
