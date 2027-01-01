/**
 * ST-LifeLink · 三档模型路由引擎
 * - unified : 全局一键统一
 * - split   : 主副分流（文笔主模型负责聊天与社区；轻量快模型负责正文扫描、摘要、估价）
 * - custom  : 按具体功能单配
 * 自动复用 ST-BubbleSkin 模型池，也支持独立配置 OpenAI 兼容接口或酒馆静默接口。
 */

import { getSTContext } from './utils.js';
import { getSettings, LIFELINK_TASKS } from './settings.js';
import { recordAiCall } from './ai-call-log.js';
import { getBridgeAiProfiles, callBridgeAi, hasBubbleBridge } from './bridge-client.js';

export const DEFAULT_MAX_TOKENS = 35000;
const MODEL_MAX_TOKENS_CAP = new Map();
const MAX_TOKENS_LADDER = [32768, 16384, 8192, 4096];

export function parseMaxTokensCapFromError(errText, currentBudget) {
    const t = String(errText || '');
    if (!/(max_tokens|max_completion_tokens|output[\s_-]*tokens?|token[\s_-]*limit|maximum.*token|valid range|range\s*\[)/i.test(t)) {
        return 0;
    }
    const patterns = [
        /\[\s*\d+\s*,\s*(\d{3,6})\s*\]/i,
        /(?:<=|=<|at most|maximum(?:\s+(?:allowed|value|output|completion|tokens?|limit))*(?:\s+(?:is|of))?|max(?:imum)?\s*(?:output|completion)?\s*tokens?(?:\s*(?:is|allowed))?|cannot exceed|exceeds?(?:\s+the)?(?:\s+maximum)?|limit(?:\s+of|\s+is)?)\s*[:=]?\s*(\d{3,6})/i,
    ];
    for (const re of patterns) {
        const m = t.match(re);
        if (m) {
            const n = Number(m[1]);
            if (Number.isFinite(n) && n >= 256 && n < currentBudget) return n;
        }
    }
    return MAX_TOKENS_LADDER.find((n) => n < currentBudget) || 0;
}

export function listAvailableModelChoices() {
    const out = [{ value: 'auto', label: '自动优先（BubbleSkin 默认 / 酒馆当前）' }];
    const bridgeProfiles = getBridgeAiProfiles();
    for (const bp of bridgeProfiles) {
        out.push({
            value: `bridge:${bp.id}`,
            label: `[BubbleSkin] ${bp.name}${bp.model ? ` · ${bp.model}` : ''}`,
        });
    }
    const localProfiles = getSettings().localAiProfiles || [];
    for (const lp of localProfiles) {
        out.push({
            value: `local:${lp.id}`,
            label: `[独立] ${lp.name}${lp.model ? ` · ${lp.model}` : ''}`,
        });
    }
    out.push({ value: 'st_quiet', label: '酒馆当前主聊天接口' });
    return out;
}

export function resolveModelRefForTask(taskId) {
    const s = getSettings();
    const mode = s.modelRoutingMode || 'split';
    if (mode === 'unified') return s.unifiedModelRef || 'auto';
    if (mode === 'custom' && s.taskModelRefs?.[taskId]) return s.taskModelRefs[taskId];
    const meta = LIFELINK_TASKS.find((t) => t.id === taskId);
    const tier = meta?.tier || 'lite';
    return tier === 'main' ? (s.mainModelRef || 'auto') : (s.liteModelRef || 'auto');
}

function resolveOpenAiUrl(rawUrl) {
    let u = String(rawUrl || '').trim().replace(/\/+$/, '');
    u = u.replace(/\/chat\/completions$/i, '').replace(/\/models$/i, '').replace(/\/+$/, '');
    if (!u) return '';
    return /\/v\d+(?:beta\d*)?$/i.test(u) ? `${u}/chat/completions` : `${u}/v1/chat/completions`;
}

function resolveModelsUrl(rawUrl) {
    const chatUrl = resolveOpenAiUrl(rawUrl);
    return chatUrl ? chatUrl.replace(/\/chat\/completions$/i, '/models') : '';
}

export async function fetchModelsForLocalProfile(profile) {
    const url = resolveModelsUrl(profile?.apiUrl || '');
    if (!url) throw new Error('请先填写接口地址');
    const headers = {};
    if ((profile.apiKey || '').trim()) headers.Authorization = `Bearer ${profile.apiKey.trim()}`;
    const res = await fetch(url, { method: 'GET', headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const list = Array.isArray(data?.data) ? data.data.map((x) => x.id).filter(Boolean) : [];
    if (list.length === 0) throw new Error('接口未返回模型列表');
    return Array.from(new Set(list)).sort();
}

export async function testLocalAiProfile(profile) {
    const t0 = performance.now();
    await callLocalOpenAi(profile, {
        systemPrompt: 'Reply OK only.',
        userPrompt: 'Ping',
        temperature: 0,
        maxTokens: 1024,
        timeoutMs: 20000,
    });
    return { ok: true, ms: Math.round(performance.now() - t0) };
}

function extractMessageText(msg) {
    const c = msg?.content;
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) return c.map((p) => (typeof p === 'string' ? p : (p?.text || ''))).join('');
    return '';
}

async function callLocalOpenAi(profile, { systemPrompt, userPrompt, messages, imageDataUrl, temperature, maxTokens, timeoutMs }) {
    const url = resolveOpenAiUrl(profile.apiUrl);
    if (!url || !profile.model) throw new Error(`独立模型「${profile.name}」未配置接口地址或模型名`);
    const headers = { 'Content-Type': 'application/json' };
    if (profile.apiKey) headers.Authorization = `Bearer ${profile.apiKey.trim()}`;
    const userMsg = imageDataUrl
        ? { role: 'user', content: [{ type: 'text', text: userPrompt }, { type: 'image_url', image_url: { url: imageDataUrl } }] }
        : { role: 'user', content: userPrompt };
    const bodyMsgs = Array.isArray(messages) && messages.length > 0
        ? messages
        : [...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []), userMsg];

    const cacheKey = `${url}::${profile.model}`;
    const effTimeout = Math.max(15000, Number(timeoutMs) || 120000);
    const doReq = async (budget) => {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), effTimeout);
        try {
            const res = await fetch(url, {
                method: 'POST',
                headers,
                signal: ctl.signal,
                body: JSON.stringify({ model: profile.model, temperature, max_tokens: budget, messages: bodyMsgs }),
            });
            if (!res.ok) {
                const errText = await res.text().catch(() => '');
                const err = new Error(`HTTP ${res.status}${errText ? ` (${errText.slice(0, 120)})` : ''}`);
                err.httpStatus = res.status;
                err.errText = errText;
                throw err;
            }
            const data = await res.json();
            const choice = data?.choices?.[0];
            return { text: extractMessageText(choice?.message), finish: choice?.finish_reason || '' };
        } catch (err) {
            if (err?.name === 'AbortError' || /aborted/i.test(String(err?.message || ''))) {
                throw new Error(`请求超时（超过 ${Math.round(effTimeout / 1000)} 秒），模型响应较慢，可重试或切换更快的模型`);
            }
            throw err;
        } finally {
            clearTimeout(timer);
        }
    };

    const cachedCap = MODEL_MAX_TOKENS_CAP.get(cacheKey) || 0;
    let budget = cachedCap > 0 ? Math.min(maxTokens, cachedCap) : maxTokens;
    let first = null;
    for (let attempt = 0; attempt < 4; attempt++) {
        try {
            first = await doReq(budget);
            break;
        } catch (err) {
            if (err?.httpStatus === 400) {
                const nextCap = parseMaxTokensCapFromError(err.errText || err.message, budget);
                if (nextCap > 0 && nextCap < budget) {
                    MODEL_MAX_TOKENS_CAP.set(cacheKey, nextCap);
                    budget = nextCap;
                    continue;
                }
            }
            throw err;
        }
    }
    // 兼容带思维链（reasoning_tokens）的模型：若因预算全耗在思考上导致正文为空，自动扩预算重试一次
    if (!first.text.trim() && first.finish === 'length' && budget < DEFAULT_MAX_TOKENS) {
        const nextBudget = cachedCap > 0 ? Math.min(cachedCap, DEFAULT_MAX_TOKENS) : DEFAULT_MAX_TOKENS;
        if (nextBudget > budget) {
            const retry = await doReq(nextBudget);
            return retry.text;
        }
    }
    return first.text;
}

async function callStQuiet({ systemPrompt, userPrompt, messages, maxTokens }) {
    const ctx = getSTContext();
    if (!ctx || typeof ctx.generateQuietPrompt !== 'function') {
        throw new Error('当前环境未提供酒馆静默接口，请在设置中绑定 BubbleSkin 或独立模型');
    }
    const text = Array.isArray(messages) && messages.length > 0
        ? messages.map((m) => m.content).join('\n\n')
        : (systemPrompt ? `${systemPrompt}\n\n${userPrompt}` : userPrompt);
    const out = await ctx.generateQuietPrompt({
        quietPrompt: text,
        quietToLoud: false,
        skipWIAN: true,
        responseLength: maxTokens,
    });
    return String(out || '');
}

async function runLifeLinkAiImpl({
    task = 'storyScan',
    systemPrompt = '',
    userPrompt = '',
    messages = null,
    imageDataUrl = '',
    temperature = 0.7,
    maxTokens = DEFAULT_MAX_TOKENS,
    timeoutMs = 120000,
}) {
    // 双装时可在 BubbleSkin 把某任务设为「不启用模型」：直接跳过本次模型调用
    if (resolveModelRefForTask(task) === '__disabled__') return '';
    // 默认放开输出上限至 35000，超时保底 120 秒以适配推理/思考模型
    const safeMaxTokens = Math.max(DEFAULT_MAX_TOKENS, Number(maxTokens) || DEFAULT_MAX_TOKENS);
    const safeTimeoutMs = Math.max(120000, Number(timeoutMs) || 120000);
    const multimodalMsgs = (!messages && imageDataUrl)
        ? [
            ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
            { role: 'user', content: [{ type: 'text', text: userPrompt }, { type: 'image_url', image_url: { url: imageDataUrl } }] },
        ]
        : messages;
    const ref = resolveModelRefForTask(task);
    if (ref.startsWith('bridge:')) {
        const profileId = ref.slice(7);
        return await callBridgeAi({ systemPrompt, userPrompt, messages: multimodalMsgs, temperature, maxTokens: safeMaxTokens, timeoutMs: safeTimeoutMs, profileId });
    }
    if (ref.startsWith('local:')) {
        const lid = ref.slice(6);
        const lp = (getSettings().localAiProfiles || []).find((x) => x.id === lid);
        if (!lp) throw new Error('所选独立模型已被删除，请重新指定');
        return await callLocalOpenAi(lp, { systemPrompt, userPrompt, messages, imageDataUrl, temperature, maxTokens: safeMaxTokens, timeoutMs: safeTimeoutMs });
    }
    if (ref === 'st_quiet') {
        return await callStQuiet({ systemPrompt, userPrompt, messages, maxTokens: safeMaxTokens });
    }
    if (hasBubbleBridge()) {
        const bps = getBridgeAiProfiles();
        const preferred = bps.find((p) => p.provider === 'custom_openai' && p.model) || bps[0];
        if (preferred) {
            return await callBridgeAi({ systemPrompt, userPrompt, messages: multimodalMsgs, temperature, maxTokens: safeMaxTokens, timeoutMs: safeTimeoutMs, profileId: preferred.id });
        }
    }
    const firstLocal = (getSettings().localAiProfiles || []).find((p) => p.apiUrl && p.model);
    if (firstLocal) {
        return await callLocalOpenAi(firstLocal, { systemPrompt, userPrompt, messages, imageDataUrl, temperature, maxTokens: safeMaxTokens, timeoutMs: safeTimeoutMs });
    }
    return await callStQuiet({ systemPrompt, userPrompt, messages, maxTokens: safeMaxTokens });
}

export async function runLifeLinkAi(args = {}) {
    const t0 = Date.now();
    const prompt = Array.isArray(args.messages) && args.messages.length
        ? args.messages
        : [...(args.systemPrompt ? [{ role: 'system', content: args.systemPrompt }] : []), { role: 'user', content: args.userPrompt || '' }];
    try {
        const out = await runLifeLinkAiImpl(args);
        try {
            recordAiCall({ source: 'LifeLink', task: args.task || '', prompt, response: out, durationMs: Date.now() - t0, temperature: args.temperature, maxTokens: args.maxTokens, status: 'ok' });
        } catch { /* ignore */ }
        return out;
    } catch (err) {
        try {
            recordAiCall({ source: 'LifeLink', task: args.task || '', prompt, response: '', durationMs: Date.now() - t0, temperature: args.temperature, maxTokens: args.maxTokens, status: 'error', error: String(err?.message || err) });
        } catch { /* ignore */ }
        throw err;
    }
}
