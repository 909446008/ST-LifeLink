/**
 * ST-LifeLink · 分期自动记忆摘要（基于 committedState 有效时间线）
 * - 每 20 楼 + 空闲 5 秒节流触发，只压缩当前 active swipe 的有效正文
 * - 带来源楼层范围 / swipe / 时间戳，按范围去重，支持重建与回退恢复
 * - 失败不破坏已有摘要；不阻塞正楼渲染
 */

import { getSTContext, uid } from './utils.js';
import { getSettings } from './settings.js';
import { getChatState, saveChatState } from './storage.js';
import { getCommittedState } from './timeline-store.js';
import { runLifeLinkAi } from './ai-router.js';
import { renderPromptMessages } from './prompts.js';
import { syncPromptInjectionToST } from './sync-inject.js';

const runtimes = new Map(); // chatId -> { timer, running }

function getRt(chatId) {
    if (!runtimes.has(chatId)) runtimes.set(chatId, { timer: null, running: false, idleTimer: null });
    return runtimes.get(chatId);
}

export function getDigestConfig() {
    const s = getSettings();
    const d = s.memoryDigest || {};
    return {
        enabled: d.enabled !== false,
        floorThreshold: Math.max(5, Number(d.floorThreshold) || 20),
        idleSec: Math.max(1, Number(d.idleSec) || 5),
        maxChars: Math.max(200, Number(d.maxChars) || 600),
    };
}

export function buildDigestInjectionText(st) {
    const list = (st?.memoryDigests || []).filter((x) => x && x.text).slice(-2);
    if (!list.length) return '';
    return '【有效时间线记忆摘要（仅作者可见，来源楼层已标，勿复述系统格式）】\n'
        + list.map((d) => `- [第 ${d.fromIdx}~${d.toIdx} 楼 · ${d.swipeKey || 'active'}] ${d.text}`).join('\n');
}

/** 回退时清除受影响楼层的摘要（保留更早摘要，可重建） */
export function rollbackDigestsFrom(st, fromIdx) {
    const before = (st.memoryDigests || []).length;
    st.memoryDigests = (st.memoryDigests || []).filter((d) => Number(d.toIdx) < Number(fromIdx));
    return before - st.memoryDigests.length;
}

function collectEffectiveText(chat, fromIdx, toIdx) {
    const out = [];
    for (let i = Math.max(0, fromIdx); i <= Math.min(chat.length - 1, toIdx); i++) {
        const m = chat[i];
        if (!m || m.is_system) continue;
        const txt = String(m.mes || '').trim();
        if (!txt) continue;
        out.push(`${m.name || (m.is_user ? '用户' : '旁白')}：${txt.slice(0, 1800)}`);
    }
    return out.join('\n').slice(0, 18000);
}

/** 生成一条摘要；force=true 忽略阈值立即重建最新区间 */
export async function runMemoryDigest(chatId = '', { force = false } = {}) {
    const cfg = getDigestConfig();
    if (!cfg.enabled) return { skipped: true };
    const st = getChatState(chatId);
    const committed = getCommittedState(chatId);
    const ctx = getSTContext();
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    const last = (st.memoryDigests || []).slice(-1)[0];
    const fromIdx = last ? Number(last.toIdx) + 1 : 0;
    const toIdx = Math.max(-1, committed.idx);
    if (toIdx < fromIdx) return { skipped: true };
    if (!force && toIdx - fromIdx + 1 < cfg.floorThreshold) return { skipped: true, pending: cfg.floorThreshold - (toIdx - fromIdx + 1) };
    if ((st.memoryDigests || []).some((d) => Number(d.fromIdx) === fromIdx && Number(d.toIdx) === toIdx && d.swipeKey === committed.key)) {
        return { skipped: true, duplicate: true };
    }
    const floorText = collectEffectiveText(chat, fromIdx, toIdx);
    if (!floorText.trim()) return { skipped: true };
    const rt = getRt(chatId);
    if (rt.running) return { skipped: true, busy: true };
    rt.running = true;
    try {
        const messages = renderPromptMessages('storyDigest', {
            time: `${st.worldTime?.date || ''} ${st.worldTime?.time || ''}`.trim(),
            fromIdx, toIdx, swipeKey: committed.key,
            floorText,
        });
        const raw = await runLifeLinkAi({ task: 'storyDigest', messages, temperature: 0.2, timeoutMs: 45000 });
        const parsed = (() => { try { return JSON.parse(String(raw || '').replace(/```json|```/g, '').trim()); } catch { return null; } })();
        let text = String(parsed?.text || raw || '').replace(/<UpdateVariable>[\s\S]*?<\/UpdateVariable>/g, '').trim();
        text = text.replace(/```[\s\S]*?```/g, '').trim().slice(0, cfg.maxChars);
        if (!text) return { ok: false, reason: 'empty' };
        st.memoryDigests = st.memoryDigests || [];
        st.memoryDigests.push({
            id: uid('dig'), fromIdx, toIdx, swipeKey: committed.key,
            text, at: Date.now(), source: 'ai',
        });
        if (st.memoryDigests.length > 24) st.memoryDigests.splice(0, st.memoryDigests.length - 24);
        saveChatState(chatId);
        return { ok: true, fromIdx, toIdx, text };
    } catch (err) {
        return { ok: false, error: String(err?.message || err) };
    } finally {
        rt.running = false;
    }
}

/** 事件触发：按空闲节流调度，不在生成中/隐藏页抢占 */
export function scheduleMemoryDigest(chatId = '', { force = false } = {}) {
    const cfg = getDigestConfig();
    if (!cfg.enabled) return;
    const rt = getRt(chatId);
    if (rt.timer || rt.running) return;
    rt.timer = setTimeout(() => {
        rt.timer = null;
        runMemoryDigest(chatId, { force }).then((r) => { if (r?.ok) { try { syncPromptInjectionToST(chatId); } catch {} } }).catch(() => {});
    }, cfg.idleSec * 1000);
}

export function resetDigestRuntime(chatId = '') {
    const rt = runtimes.get(chatId);
    if (!rt) return;
    if (rt.timer) clearTimeout(rt.timer);
    if (rt.idleTimer) clearTimeout(rt.idleTimer);
    runtimes.delete(chatId);
}

export function resetAllDigestRuntimes() {
    for (const id of [...runtimes.keys()]) resetDigestRuntime(id);
}
