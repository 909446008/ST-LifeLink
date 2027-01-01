/**
 * ST-LifeLink · 模型调用日志（单装本地记录；双装统一转发到 BubbleSkin 日志中心）
 */

const STORAGE_KEY = 'stll_ai_call_log';
const MAX_RECORDS = 200;
const SENSITIVE = /(api[_-]?key|bearer|token|secret|password)/i;

export function estimateTokens(text) {
    const s = String(text || '');
    if (!s) return 0;
    const cjk = (s.match(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
    const other = s.length - cjk;
    return Math.max(1, Math.ceil(cjk * 0.7 + other / 4));
}

function sanitizeMessages(messages) {
    if (Array.isArray(messages)) {
        return messages.map((m) => {
            if (!m || typeof m !== 'object') return { role: 'user', content: String(m || '') };
            if (typeof m.content === 'string') return { role: m.role || 'user', content: m.content.replace(SENSITIVE, '$1=***') };
            if (Array.isArray(m.content)) {
                return {
                    role: m.role || 'user',
                    content: m.content.map((part) => part?.type === 'image_url'
                        ? { type: 'image', text: '[图片]' }
                        : { type: part?.type || 'text', text: String(part?.text || '') }),
                };
            }
            return { role: m.role || 'user', content: String(m.content || '') };
        });
    }
    const flat = String(messages || '');
    return flat ? [{ role: 'user', content: flat.replace(SENSITIVE, '$1=***') }] : [];
}

export function recordAiCall(entry = {}) {
    const bridge = typeof window !== 'undefined' ? window.STBubbleSkinBridge : null;
    const payload = { ...entry, source: 'LifeLink' };
    if (bridge?.ready && typeof bridge.recordLinkAiCall === 'function') {
        try { bridge.recordLinkAiCall(payload); return null; } catch { /* fall through */ }
    }
    const prompt = sanitizeMessages(entry.prompt || entry.messages || []);
    const response = String(entry.response || '').slice(0, 60000);
    const rec = {
        id: String(entry.id || `ll_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`),
        at: Date.now(),
        source: 'LifeLink',
        task: String(entry.task || ''),
        model: String(entry.model || ''),
        durationMs: Math.max(0, Math.round(Number(entry.durationMs) || 0)),
        inputTokens: Number(entry.inputTokens) || 0,
        outputTokens: Number(entry.outputTokens) || estimateTokens(response),
        status: entry.status === 'error' ? 'error' : 'ok',
        error: String(entry.error || '').slice(0, 1000),
        prompt,
        response,
    };
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        (Array.isArray(arr) ? arr : []).push(rec);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(arr.slice(-MAX_RECORDS)));
    } catch { /* ignore quota */ }
    return rec;
}

export function listLocalAiCalls() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return (Array.isArray(arr) ? arr : []).reverse();
    } catch { return []; }
}

export function clearLocalAiCalls() {
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}
