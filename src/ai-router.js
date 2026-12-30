/**
 * ST-LifeLink · 三档模型路由引擎
 * - unified : 全局一键统一
 * - split   : 主副分流（文笔主模型负责聊天与社区；轻量快模型负责正文扫描、摘要、估价）
 * - custom  : 按具体功能单配
 * 自动复用 ST-BubbleSkin 模型池，也支持独立配置 OpenAI 兼容接口或酒馆静默接口。
 */

import { getSTContext } from './utils.js';
import { getSettings, LIFELINK_TASKS } from './settings.js';
import { getBridgeAiProfiles, callBridgeAi, hasBubbleBridge } from './bridge-client.js';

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
        maxTokens: 12,
        timeoutMs: 15000,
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

    const doReq = async (budget) => {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), timeoutMs);
        try {
            const res = await fetch(url, {
                method: 'POST',
                headers,
                signal: ctl.signal,
                body: JSON.stringify({ model: profile.model, temperature, max_tokens: budget, messages: bodyMsgs }),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            const choice = data?.choices?.[0];
            return { text: extractMessageText(choice?.message), finish: choice?.finish_reason || '' };
        } finally {
            clearTimeout(timer);
        }
    };

    const first = await doReq(maxTokens);
    // 兼容带思维链（reasoning_tokens）的模型：若因预算全耗在思考上导致正文为空，自动扩预算重试一次
    if (!first.text.trim() && first.finish === 'length' && maxTokens < 3600) {
        const retry = await doReq(Math.min(4096, Math.max(2400, maxTokens * 2)));
        return retry.text;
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

export async function runLifeLinkAi({
    task = 'storyScan',
    systemPrompt = '',
    userPrompt = '',
    messages = null,
    imageDataUrl = '',
    temperature = 0.7,
    maxTokens = 1600,
    timeoutMs = 45000,
}) {
    // 思考模型（如 DeepSeek/GLM 推理档）会将 reasoning_tokens 计入 max_tokens，设定安全下限防止正文被截空
    const safeMaxTokens = Math.max(1600, Number(maxTokens) || 1600);
    const multimodalMsgs = (!messages && imageDataUrl)
        ? [
            ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
            { role: 'user', content: [{ type: 'text', text: userPrompt }, { type: 'image_url', image_url: { url: imageDataUrl } }] },
        ]
        : messages;
    const ref = resolveModelRefForTask(task);
    if (ref.startsWith('bridge:')) {
        const profileId = ref.slice(7);
        return await callBridgeAi({ systemPrompt, userPrompt, messages: multimodalMsgs, temperature, maxTokens: safeMaxTokens, timeoutMs, profileId });
    }
    if (ref.startsWith('local:')) {
        const lid = ref.slice(6);
        const lp = (getSettings().localAiProfiles || []).find((x) => x.id === lid);
        if (!lp) throw new Error('所选独立模型已被删除，请重新指定');
        return await callLocalOpenAi(lp, { systemPrompt, userPrompt, messages, imageDataUrl, temperature, maxTokens: safeMaxTokens, timeoutMs });
    }
    if (ref === 'st_quiet') {
        return await callStQuiet({ systemPrompt, userPrompt, messages, maxTokens: safeMaxTokens });
    }
    if (hasBubbleBridge()) {
        const bps = getBridgeAiProfiles();
        const preferred = bps.find((p) => p.provider === 'custom_openai' && p.model) || bps[0];
        if (preferred) {
            return await callBridgeAi({ systemPrompt, userPrompt, messages: multimodalMsgs, temperature, maxTokens: safeMaxTokens, timeoutMs, profileId: preferred.id });
        }
    }
    const firstLocal = (getSettings().localAiProfiles || []).find((p) => p.apiUrl && p.model);
    if (firstLocal) {
        return await callLocalOpenAi(firstLocal, { systemPrompt, userPrompt, messages, imageDataUrl, temperature, maxTokens: safeMaxTokens, timeoutMs });
    }
    return await callStQuiet({ systemPrompt, userPrompt, messages, maxTokens: safeMaxTokens });
}
