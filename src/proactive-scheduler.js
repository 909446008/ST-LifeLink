/**
 * ST-LifeLink · 主动生态定时调度引擎
 * - 支持全开/全关、三种驱动（仅手动 / 随剧情 / 定时活跃）、全局统一与按应用分项节奏
 * - 三道防烧钱保险丝全部做成可开关、可配具体数值（关闭则不锁，支持放手挂机演戏）
 */

import { getSettings } from './settings.js';
import { getChatState } from './storage.js';
import { getActiveChatId } from './utils.js';
import { runProactiveAppAction } from './life-engine.js';
import { enqueuePendingAction, registerActionHandler, isGateOpen } from './sync-gate.js';
import { isContactFrozen } from './social-relations.js';

const APP_KEYS = ['wechat', 'quest', 'moments', 'community', 'commerce'];
const lastRunAt = {};
let tickTimer = null;
let running = false;
let lastActivityAt = Date.now();
let notifyHandler = null;
let rerenderHandler = null;

function countPendingForApp(appKey) {
    const st = getChatState();
    if (appKey === 'wechat') {
        let n = 0;
        for (const list of Object.values(st.chats || {})) {
            for (const m of (list || [])) if (m.unread) n++;
        }
        return n;
    }
    if (appKey === 'quest') return (st.quests || []).filter((q) => q.status === 'active').length;
    if (appKey === 'moments') return Math.min(3, (st.moments || []).filter((m) => Date.now() - (m.createdAt || 0) < 3600000).length);
    return 0;
}

export function resolveEffectiveAppPolicy(appKey) {
    const p = getSettings().proactive;
    if (!p?.enabled) return { mode: 'off', intervalMin: 5 };
    const baseMode = p.driveMode || 'story';
    const baseMin = Math.max(1, Number(p.globalIntervalMin) || 5);
    // 全局统一模式下严格遵循全局驱动与周期，不受隐藏的分项旧 off 残留静默屏蔽
    if (p.scheduleMode !== 'per_app') {
        return { mode: baseMode, intervalMin: baseMin };
    }
    const cfg = p.apps?.[appKey] || { mode: 'follow', intervalMin: baseMin };
    const mode = cfg.mode === 'follow' ? baseMode : cfg.mode;
    return { mode, intervalMin: Math.max(1, Number(cfg.intervalMin) || baseMin) };
}

function checkGuards(appKey, { ignoreGuards = false } = {}) {
    if (ignoreGuards) return { ok: true };
    const g = getSettings().proactive?.guards || {};
    if (g.pauseWhenHidden && typeof document !== 'undefined' && document.hidden) {
        return { ok: false, reason: '页面在后台已暂停' };
    }
    if (g.idleSleepEnabled) {
        const idleMin = Math.max(1, Number(g.idleSleepMinutes) || 15);
        if (Date.now() - lastActivityAt > idleMin * 60000) {
            return { ok: false, reason: `无操作超过 ${idleMin} 分钟已休眠` };
        }
    }
    if (g.unreadCapEnabled) {
        const cap = Math.max(1, Number(g.unreadCapCount) || 3);
        if (countPendingForApp(appKey) >= cap) {
            return { ok: false, reason: `待看项已达上限 (${cap})` };
        }
    }
    return { ok: true };
}

function collectMessageIds() {
    const ids = [];
    const st = getChatState();
    for (const list of Object.values(st.chats || {})) {
        for (const m of (list || [])) if (m?.id) ids.push(m.id);
    }
    return ids;
}

async function executeAppPush(appKey) {
    if (running) return null;
    // D32：被拉黑 / 删除的联系人不再产生主动消息
    const st = getChatState();
    const blockedPeers = new Set(
        (st.contacts || []).filter((c) => c && (c.social?.mine?.blocked || c.social?.mine?.deleted)).map((c) => c.norm),
    );
    // 委托派发不涉及联系人，不受限；微信主动私聊检查目标联系人是否被冻结
    if (appKey === 'wechat') {
        const frozenPeers = new Set(
            (st.contacts || []).filter((c) => c && (isContactFrozen(c) || isContactFrozen(c, 'qq'))).map((c) => c.norm),
        );
        if (frozenPeers.size > 0) {
            const candidates = (st.contacts || []).filter((c) => c && c.status === 'friend' && !blockedPeers.has(c.norm) && !frozenPeers.has(c.norm));
            if (candidates.length === 0) return null; // 所有好友都被冻结，跳过
        }
    }
    // 派生动作走闸门：等本会话扫描队列排空且无未确认重 roll 后才出队；结果由 handler 应用并通知
    const busy = (st.pendingActions || []).some((a) => a && a.type === 'proactive' && (a.status === 'queued' || a.status === 'running'));
    if (busy) return null;
    // 主动类：用户没在等，扫描进行中直接跳过本次，等下一次定时器；不占队列
    enqueuePendingAction('proactive', { appKey }, { chatId: getActiveChatId(), waitGate: 'skip' });
    return null;
}

registerActionHandler('proactive', {
    mode: 'inline',
    async prepare(action) {
        const appKey = String(action.payload?.appKey || '');
        if (!appKey) throw new Error('缺少主动事件类型');
        if (running) throw new Error('主动事件正在执行');
        running = true;
        try {
            const beforeIds = collectMessageIds();
            const res = await runProactiveAppAction(appKey);
            lastRunAt[appKey] = Date.now();
            const produced = collectMessageIds().filter((id) => !beforeIds.includes(id));
            return { res, producedMessageIds: produced };
        } finally {
            running = false;
        }
    },
    async apply(action, prepared) {
        const res = prepared?.res;
        if (res) {
            try { notifyHandler?.(res); } catch { /* ignore */ }
            try { rerenderHandler?.(); } catch { /* ignore */ }
        }
        return { result: res || null, producedMessageIds: prepared?.producedMessageIds || [] };
    },
});

export async function triggerStoryDrivenProactive() {
    const p = getSettings().proactive;
    if (!p?.enabled) return null;
    // 只能在滚动队列排空且状态追到最新楼之后触发
    if (!isGateOpen(getActiveChatId())) return null;
    const eligible = APP_KEYS.filter((k) => {
        const pol = resolveEffectiveAppPolicy(k);
        return (pol.mode === 'story' || pol.mode === 'timed') && checkGuards(k).ok;
    });
    if (eligible.length === 0) return null;
    const picked = eligible[Math.floor(Math.random() * eligible.length)];
    return executeAppPush(picked);
}

export async function runProactiveNow(preferredApp = '') {
    const p = getSettings().proactive;
    const candidates = preferredApp
        ? [preferredApp]
        : APP_KEYS.filter((k) => resolveEffectiveAppPolicy(k).mode !== 'off');
    if (!preferredApp && p?.enabled && candidates.length === 0) return null;
    const pool = candidates.length > 0 ? candidates : ['wechat', 'quest'];
    const picked = pool[Math.floor(Math.random() * pool.length)];
    return executeAppPush(picked);
}

async function onHeartbeat() {
    const p = getSettings().proactive;
    if (!p?.enabled || p.driveMode === 'manual' || running) return;
    if (p.guards?.pauseWhenHidden && typeof document !== 'undefined' && document.hidden) return;
    const now = Date.now();
    for (const key of APP_KEYS) {
        const pol = resolveEffectiveAppPolicy(key);
        if (pol.mode !== 'timed') continue;
        if (!checkGuards(key).ok) continue;
        const prev = lastRunAt[key] || 0;
        if (now - prev >= pol.intervalMin * 60000) {
            await executeAppPush(key);
            break;
        }
    }
}

export function startProactiveScheduler({ onPush, onRerender } = {}) {
    notifyHandler = onPush || notifyHandler;
    rerenderHandler = onRerender || rerenderHandler;
    if (typeof window !== 'undefined' && !tickTimer) {
        const markActive = () => { lastActivityAt = Date.now(); };
        window.addEventListener('pointerdown', markActive, { passive: true });
        window.addEventListener('keydown', markActive, { passive: true });
        tickTimer = setInterval(onHeartbeat, 15000);
    }
}

export function resetSchedulerSessionTimers() {
    for (const k of Object.keys(lastRunAt)) delete lastRunAt[k];
    lastActivityAt = Date.now();
}
