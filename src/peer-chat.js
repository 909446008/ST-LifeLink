/**
 * ST-LifeLink · 角色间私下往来（P5-L11）
 * 用户看不到聊天内容，但能看到落地到现有引擎的真实动作；
 * 记录只进正文隐藏注入（仅作者可见），不进 pendingEvents / 任何 UI。
 */

import { getSTContext, parseJsonLoose, uid } from './utils.js';
import { getChatState, saveChatState } from './storage.js';
import { runLifeLinkAi } from './ai-router.js';
import { renderPromptMessages } from './prompts.js';
import { enqueuePendingAction, registerActionHandler } from './sync-gate.js';
import { findGroup } from './qq-members.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { pushJournalEntry } from './sync-journal.js';
import { upsertPlace } from './geo-engine.js';

const MAX_RECORDS = 20;

function storyContextBrief(st) {
    const ctx = getSTContext();
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    const recent = chat.slice(-4).map((m) => `${m.name || '旁白'}：${String(m.mes || '').replace(/\s+/g, ' ').slice(0, 400)}`).join('\n').slice(0, 4000);
    const known = (st.contacts || []).slice(0, 8).map((c) => `${c.name}(好感${c.affection ?? 50})`).join('、');
    return `用户：${ctx?.name1 || '用户'}\n剧情时间：${st.worldTime?.date || ''} ${st.worldTime?.time || ''}\n熟人：${known || '暂无'}\n近期正楼：\n${recent || '（日常都市生活）'}`;
}

function relayBrief(st) {
    const r = findGroup(st)?.relay;
    if (!r || r.status === 'closed') return '（无进行中的拼团接龙）';
    return `${r.title || '拼团接龙'}：${(r.entries || []).map((e) => `${e.name} ${e.dish}×${e.qty || 1}`).join('、') || '暂无人报名'}`;
}

/** 静默入队：主动类 skip，闸门关着跳过本次不堆积；每剧情日最多 2 次 */
export function enqueuePeerChat(st = getChatState(), chatId = '') {
    if (!st) return null;
    const day = String(st.worldTime?.date || '');
    const count = (st.peerChats || []).filter((r) => r?.atWorld?.startsWith(day) && day).length;
    if (count >= 2) return null;
    return enqueuePendingAction('peerChat', { silent: true, atWorld: `${day} ${st.worldTime?.time || ''}`.trim(), floorKey: st.syncMeta?.lastSyncedIdx ?? -1 }, { chatId: chatId || getActiveChatIdSafe(), waitGate: 'skip' });
}

function getActiveChatIdSafe() {
    try { return getSTContext()?.chatId || ''; } catch { return ''; }
}

/** 从同群最近发言者与接龙报名者里圈定候选，避免随机配对 */
function candidateNames(st, grp) {
    const userName = String(getSTContext()?.name1 || '我');
    const recent = (grp?.messages || []).slice(-10).map((m) => m?.author).filter((n) => n && n !== userName && n !== '系统');
    const relayNames = (grp?.relay?.entries || []).map((e) => e?.name).filter((n) => n && n !== userName);
    const known = new Set((st.contacts || []).map((c) => c.name));
    const pool = [...new Set([...recent, ...relayNames])].filter((n) => known.has(n));
    return pool.length >= 2 ? pool.slice(0, 6) : (st.contacts || []).filter((c) => c.status === 'friend').slice(0, 6).map((c) => c.name);
}

const PEER_ACTION_TYPES = new Set(['none', 'place', 'calendar', 'relay', 'group_msg']);

async function preparePeerChat() {
    const st = getChatState();
    const grp = findGroup(st);
    const names = candidateNames(st, grp);
    if (names.length < 2) return { skip: true };
    const history = (grp?.messages || []).slice(-8).map((m) => `${m.author}：${m.text}`).join('\n') || '（暂无）';
    const messages = renderPromptMessages('peerChat', {
        char: names.slice(0, 2).join('、'),
        user: getSTContext()?.name1 || '我',
        context: `${storyContextBrief(st)}\n【本次角色范围（只能从中选两位）】\n${names.join('、')}`,
        history,
        relay: relayBrief(st),
    });
    const raw = await runLifeLinkAi({ task: 'peerChat', messages, temperature: 0.85 });
    const data = parseJsonLoose(raw);
    if (!data || !Array.isArray(data.messages) || !data.messages.length) return { skip: true };
    if (data.action && !PEER_ACTION_TYPES.has(String(data.action.type || 'none'))) data.action = { type: 'none' };
    return { data, names };
}

function applyPeerAction(st, action = {}) {
    const type = String(action.type || 'none');
    const p = action.payload || {};
    const grp = findGroup(st);
    if (type === 'place' && p.name) {
        const place = upsertPlace(st, { name: String(p.name).slice(0, 40), kind: 'poi', note: String(p.note || '').slice(0, 80) });
        return place ? `两人在私下把「${place.name}」记进了地点表` : '';
    }
    if (type === 'calendar' && p.title) {
        if (!Array.isArray(st.calendar)) st.calendar = [];
        st.calendar.push({
            id: uid('cal'),
            date: String(p.date || st.worldTime?.date || ''),
            time: String(p.time || st.worldTime?.time || '12:00'),
            title: String(p.title).slice(0, 40),
            note: String(p.note || '').slice(0, 80),
            relatedName: '',
            done: false,
            source: 'peer',
        });
        return `两人私下约了「${String(p.title).slice(0, 40)}」并写进了日程`;
    }
    if (type === 'relay' && grp?.relay && grp.relay.status !== 'closed' && p.name && p.dish) {
        if (!Array.isArray(grp.relay.entries)) grp.relay.entries = [];
        if (!grp.relay.entries.some((e) => e.name === p.name)) {
            grp.relay.entries.push({ name: String(p.name).slice(0, 20), dish: String(p.dish).slice(0, 20), qty: Math.max(1, Math.min(9, Number(p.qty) || 1)) });
            return `${p.name}私下报了拼团接龙：${p.dish}`;
        }
    }
    if (type === 'group_msg' && grp && p.text) {
        grp.messages.push({ id: uid('qm'), author: String(p.author || st.contacts?.[0]?.name || '群成员'), text: String(p.text).slice(0, 140), time: st.worldTime?.time || '12:00', date: st.worldTime?.date || '' });
        return '群里多了一条两人商量过的消息';
    }
    return '';
}

function applyPeerChat(action, prepared, ctx) {
    if (prepared?.skip) return {};
    const st = getChatState(ctx.chatId);
    const data = prepared?.data;
    const msgs = (data.messages || []).slice(0, 3).map((m) => ({
        author: String(m.author || '').slice(0, 20),
        text: String(m.text || '').slice(0, 140),
    })).filter((m) => m.author && m.text);
    if (!msgs.length) return {};
    const actionSummary = applyPeerAction(st, data.action || {});
    if (!Array.isArray(st.peerChats)) st.peerChats = [];
    // 校验参与者必须在候选范围内，防止 LLM 引入陌生人
    const allowed = new Set(prepared?.names || []);
    const participants = (Array.isArray(data.participants) ? data.participants : msgs.map((m) => m.author))
        .slice(0, 2).map((x) => String(x || '').slice(0, 20)).filter((n) => !allowed.size || allowed.has(n));
    if (participants.length < 2) return {};
    const rec = {
        id: uid('pc'),
        participants,
        topic: String(data.topic || '').slice(0, 60),
        summary: String(data.summary || '').slice(0, 80),
        messages: msgs,
        action: actionSummary,
        atWorld: `${st.worldTime?.date || ''} ${st.worldTime?.time || ''}`.trim(),
        floorKey: action?.payload?.floorKey ?? null,
        createdAt: Date.now(),
    };
    st.peerChats.push(rec);
    pushJournalEntry(st, { path: 'peerChats', op: 'push', id: rec.id, before: null, after: { participants: rec.participants, summary: rec.summary, action: rec.action }, cat: 'peer', label: `角色私下往来：${participants.join('、')}` });
    if (st.peerChats.length > MAX_RECORDS) st.peerChats = st.peerChats.slice(-MAX_RECORDS);
    saveChatState(ctx.chatId);
    syncPromptInjectionToST(ctx.chatId);
    return { count: 1, action: actionSummary };
}

registerActionHandler('peerChat', { prepare: preparePeerChat, apply: applyPeerChat });

/** 正文注入隐藏段：只给摘要与真实动作，不暴露聊天原文，标注用户不可见 */
export function peerChatPromptSnippet(st) {
    const list = (st?.peerChats || []).slice(-3);
    if (!list.length) return '';
    const lines = list.map((r) => {
        const who = (r.participants || []).join('、');
        return `- ${who}私下有过往来${r.summary ? `：${r.summary}` : ''}（用户不可见，不得向用户复述或展示聊天记录，只能通过角色态度 / 行为暗示）${r.action ? `；已发生动作：${r.action}` : ''}`;
    });
    return `【角色私下往来（仅作者可见，用户完全不知情）】\n${lines.join('\n')}`;
}
