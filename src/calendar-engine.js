/**
 * ST-LifeLink · 日历 AI 排程引擎（多日排程 / 单日重 Roll / 待办智能分配 / 正楼同步）
 */

import { getSTContext, parseJsonLoose, uid } from './utils.js';
import { getChatState, saveChatState, recordPendingStoryEvent } from './storage.js';
import { runLifeLinkAi } from './ai-router.js';
import { renderPromptMessages } from './prompts.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { buildWorldContextSnippet } from './life-engine.js';
import { bumpAppBadge } from './badges.js';

function normalizeTimeStr(raw) {
    const m = String(raw || '').match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
    if (!m) return '';
    return `${String(Math.min(23, Number(m[1]))).padStart(2, '0')}:${m[2]}`;
}

/**
 * 为选定的一天或多天生成 AI 日程
 * @param {object} opts
 * @param {string[]} opts.dates - YYYY-MM-DD 数组
 * @param {string} [opts.focus] - 用户偏好（如「偏约会」「推进主线」「轻松日常」）
 * @param {boolean} [opts.includeTodos=true] - 是否顺便将未完成备忘录待办排入日程
 * @param {boolean} [opts.replaceAi=false] - 重 Roll 模式：清空这些日期的旧 AI 排程（保留用户手动与正楼日程）
 */
export async function planDaysWithAI({ dates = [], focus = '', includeTodos = true, replaceAi = false } = {}) {
    const cleanDates = Array.from(new Set((dates || []).map((d) => String(d || '').trim()).filter(Boolean))).sort();
    if (cleanDates.length === 0) throw new Error('请先选择至少一天');

    const st = getChatState();
    const ctx = getSTContext();
    const userName = ctx?.name1 || '我';
    const dateSet = new Set(cleanDates);

    const existing = st.calendar
        .filter((e) => dateSet.has(e.date) && (!replaceAi || e.source !== 'ai'))
        .map((e) => `${e.date} ${e.time || ''} ${e.title}`)
        .join('；') || '无';

    const pendingTodos = includeTodos
        ? st.notes.filter((n) => !n.done && !n.dueDate).slice(0, 12)
        : [];
    const todosText = pendingTodos.map((n) => `[${n.id}] ${n.title}${n.content ? `（${n.content.slice(0, 32)}）` : ''}`).join('\n') || '无';

    const contacts = st.contacts
        .filter((c) => c.status === 'friend')
        .slice(0, 10)
        .map((c) => `${c.name}(${c.relation || '熟人'},好感${c.affection ?? 50})`)
        .join('、') || '暂无';

    const messages = renderPromptMessages('calendarPlan', {
        user: userName,
        time: `${st.worldTime.date} ${st.worldTime.weekday || ''} ${st.worldTime.time || ''}`,
        dates: cleanDates.join('、'),
        focus: String(focus || '自然贴合当前剧情，日常与互动均衡').trim(),
        existing,
        todos: todosText,
        contacts,
        context: buildWorldContextSnippet() || '日常生活情境',
    });

    const raw = await runLifeLinkAi({
        task: 'calendarPlan',
        messages,
        maxTokens: Math.min(3200, 1600 + cleanDates.length * 240),
        temperature: 0.88,
    });
    const parsed = parseJsonLoose(raw);
    const daysArr = Array.isArray(parsed?.days) ? parsed.days : [];
    if (daysArr.length === 0) throw new Error('模型未返回有效日程，请重试');

    if (replaceAi) {
        st.calendar = st.calendar.filter((e) => !(dateSet.has(e.date) && e.source === 'ai'));
    }

    const planId = uid('pln');
    const todoById = new Map(pendingTodos.map((n) => [n.id, n]));
    let addedCount = 0;
    const summaryParts = [];

    for (const dayObj of daysArr) {
        const ds = String(dayObj?.date || '').trim();
        if (!ds || !dateSet.has(ds)) continue;
        if (!st.dayMeta || typeof st.dayMeta !== 'object') st.dayMeta = {};
        if (dayObj.tagline) {
            st.dayMeta[ds] = { tagline: String(dayObj.tagline).trim().slice(0, 48), plannedAt: Date.now() };
        }
        const evs = Array.isArray(dayObj.events) ? dayObj.events.slice(0, 5) : [];
        const titles = [];
        for (const ev of evs) {
            const title = String(ev?.title || '').trim().slice(0, 36);
            if (!title) continue;
            const time = normalizeTimeStr(ev.time);
            const noteId = String(ev.noteId || '').trim();
            if (noteId && todoById.has(noteId)) {
                todoById.get(noteId).dueDate = ds;
            }
            st.calendar.push({
                id: uid('cal'),
                date: ds,
                time,
                title,
                note: String(ev.note || '').trim().slice(0, 100),
                relatedName: String(ev.relatedName || '').trim().slice(0, 24),
                noteId: todoById.has(noteId) ? noteId : '',
                done: false,
                source: 'ai',
                planId,
            });
            addedCount++;
            titles.push(`${time ? `${time} ` : ''}${title}`);
        }
        if (titles.length) summaryParts.push(`${ds}：${titles.slice(0, 3).join('、')}`);
    }

    if (addedCount === 0) throw new Error('未能解析出可保存的日程条目');
    st.calendar.sort((a, b) => `${a.date} ${a.time || '99:99'}`.localeCompare(`${b.date} ${b.time || '99:99'}`));
    if (dateSet.has(st.worldTime?.date)) bumpAppBadge('calendar');
    recordPendingStoryEvent(`在日历安排了行程（${summaryParts.slice(0, 3).join('；')}）`, {
        type: 'calendar',
        tier: 'core',
    });
    saveChatState();
    syncPromptInjectionToST();
    return { addedCount, days: summaryParts.length };
}
