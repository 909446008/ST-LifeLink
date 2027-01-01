/**
 * ST-LifeLink · ST-BubbleSkin 联动客户端
 * 优雅探测 window.STBubbleSkinBridge：已安装时自动合体共享档案/表情包/气泡皮肤/AI 模型池；
 * 未安装时静默降级，确保 ST-LifeLink 100% 可独立运行。
 */

import { getSettings } from './settings.js';
import { getVoiceAudioUrl, saveVoiceBlob } from './audio-store.js';

export function getBubbleBridge() {
    if (typeof window !== 'undefined' && window.STBubbleSkinBridge?.ready) {
        return window.STBubbleSkinBridge;
    }
    if (typeof globalThis !== 'undefined' && globalThis.STBubbleSkinBridge?.ready) {
        return globalThis.STBubbleSkinBridge;
    }
    return null;
}

export function hasBubbleBridge() {
    return Boolean(getBubbleBridge());
}

export function getBridgeCharacters() {
    const b = getBubbleBridge();
    if (!b) return [];
    try { return b.listCharacters() || []; } catch { return []; }
}

export function getBridgeUsers() {
    const b = getBubbleBridge();
    if (!b) return [];
    try { return b.listUsers() || []; } catch { return []; }
}

export function getBridgeCharacterAvatars(nameOrId, kind = 'character') {
    const b = getBubbleBridge();
    if (!b) return { profileId: '', name: String(nameOrId || ''), mainRef: '', moodAvatars: [] };
    try {
        return b.getCharacterAvatars(nameOrId, kind) || { profileId: '', name: String(nameOrId || ''), mainRef: '', moodAvatars: [] };
    } catch {
        return { profileId: '', name: String(nameOrId || ''), mainRef: '', moodAvatars: [] };
    }
}

/**
 * 解析头像引用（兼容普通 URL 与 ST-BubbleSkin 的 idb:// 本地头像）
 */
export function resolveAvatarSrc(ref, onReady) {
    if (!ref) return '';
    const b = getBubbleBridge();
    if (b && typeof b.resolveAvatarUrl === 'function') {
        try { return b.resolveAvatarUrl(ref, onReady) || ''; } catch { /* ignore */ }
    }
    return /^idb:\/\//.test(ref) ? '' : ref;
}

/** 只读列举 BubbleSkin 图库条目（只传 ref，不复制 blob）；单装返回空数组 */
export async function listBridgeGalleryItems() {
    const b = getBubbleBridge();
    if (!b || typeof b.listGalleryItems !== 'function') return [];
    try { return await b.listGalleryItems() || []; } catch { return []; }
}

export function getBridgeBubbleTokens(name, opts = {}) {
    const b = getBubbleBridge();
    if (!b || typeof b.resolveBubbleStyleTokens !== 'function') return null;
    try { return b.resolveBubbleStyleTokens(name, opts); } catch { return null; }
}

export function pushCharacterInfoToBubbleSkin(name, patch) {
    const b = getBubbleBridge();
    if (!b || typeof b.upsertChatCharacterInfo !== 'function') return false;
    try { return Boolean(b.upsertChatCharacterInfo(name, patch, { source: 'ST-LifeLink' })); } catch { return false; }
}

export function getBridgeAiProfiles() {
    const b = getBubbleBridge();
    if (!b || typeof b.listAiProfiles !== 'function') return [];
    try { return b.listAiProfiles() || []; } catch { return []; }
}

export async function callBridgeAi(opts) {
    const b = getBubbleBridge();
    if (!b || typeof b.callAi !== 'function') throw new Error('未检测到 ST-BubbleSkin 模型桥接');
    return await b.callAi(opts);
}

export function getBridgeThemeMode() {
    const b = getBubbleBridge();
    if (b && typeof b.getThemeState === 'function') {
        try { return b.getThemeState()?.effMode || 'dark'; } catch { /* ignore */ }
    }
    if (typeof document !== 'undefined' && document.documentElement.classList.contains('stbs-ui-theme-light')) return 'light';
    return 'dark';
}

let localAudio = null;
let localAudioTempUrl = '';

function releaseTempAudioUrl() {
    if (localAudioTempUrl) {
        try { URL.revokeObjectURL(localAudioTempUrl); } catch { /* ignore */ }
        localAudioTempUrl = '';
    }
}

/**
 * 请求独立 TTS 接口合成一段语音并以 audioId 持久化到 IndexedDB（不自动播放）
 * @returns {Promise<string>} audioId，失败时返回空串
 */
export async function fetchIndependentVoiceBlob(text, { gender = 'unknown' } = {}) {
    const clean = String(text || '').trim();
    const s = getSettings();
    const apiUrl = String(s.ttsApiUrl || '').trim();
    if (!clean || !apiUrl) return '';
    const voice = gender === 'male' ? (s.ttsMaleVoice || 'zh-CN-YunxiNeural') : (s.ttsFemaleVoice || 'zh-CN-XiaoxiaoNeural');
    const headers = { 'Content-Type': 'application/json' };
    if ((s.ttsApiKey || '').trim()) headers.Authorization = `Bearer ${s.ttsApiKey.trim()}`;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 25000);
    let res;
    try {
        res = await fetch(apiUrl, {
            method: 'POST',
            headers,
            signal: ctl.signal,
            body: JSON.stringify({ model: 'tts-1', input: clean, voice }),
        });
    } catch (err) {
        if (err?.name === 'AbortError') throw new Error('语音合成超时（超过 25 秒）');
        throw err;
    } finally {
        clearTimeout(timer);
    }
    if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
    const blob = await res.blob();
    if (!blob || blob.size < 200) throw new Error('TTS 返回音频为空');
    const audioId = `tts_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const url = await saveVoiceBlob(audioId, blob);
    if (!url) return '';
    return audioId;
}

export function isIndependentTtsConfigured() {
    return Boolean(String(getSettings().ttsApiUrl || '').trim());
}

export function stopLocalTtsOnly() {
    if (localAudio) { try { localAudio.pause(); localAudio.src = ''; } catch { /* ignore */ } localAudio = null; }
    releaseTempAudioUrl();
    if (typeof window !== 'undefined' && window.speechSynthesis) {
        try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
}

export function getEffectiveLifeLinkTtsLabel() {
    const s = getSettings();
    const mode = s.ttsMode || 'bridge';
    const b = getBubbleBridge();
    const bsReady = Boolean(b?.tts && (typeof b.tts.isReady === 'function' ? b.tts.isReady() : b.tts.isEnabled?.()));
    if (mode === 'browser') return '浏览器内置';
    if (mode === 'independent') return isIndependentTtsConfigured() ? 'LifeLink 独立接口' : '独立接口（未填地址）';
    if (bsReady) return 'BubbleSkin 语音';
    if (isIndependentTtsConfigured()) return '自动切至 LifeLink 独立接口';
    return '浏览器语音兜底';
}

/**
 * 纯走 LifeLink 独立 TTS 接口（不递归回弹 BubbleSkin，供本插件及 STLifeLinkBridge 复用）
 */
export function speakViaIndependentTts({ gender = 'unknown', text = '', audioId = '', skipStartHook = false, onStart = null, onEnd = null, onError = null } = {}) {
    const clean = String(text || '').trim();
    const s = getSettings();
    const apiUrl = String(s.ttsApiUrl || '').trim();
    if (!clean) { onEnd?.(); return false; }
    if (!apiUrl) { onError?.(new Error('未填写 TTS 接口地址')); return false; }
    stopLocalTtsOnly();
    try { getBubbleBridge()?.tts?.stopLocalOnly?.(); } catch { /* ignore */ }
    if (!skipStartHook) onStart?.();
    const voice = gender === 'male' ? (s.ttsMaleVoice || 'zh-CN-YunxiNeural') : (s.ttsFemaleVoice || 'zh-CN-XiaoxiaoNeural');
    const headers = { 'Content-Type': 'application/json' };
    if ((s.ttsApiKey || '').trim()) headers.Authorization = `Bearer ${s.ttsApiKey.trim()}`;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 25000);
    fetch(apiUrl, {
        method: 'POST', headers, signal: ctl.signal,
        body: JSON.stringify({ model: 'tts-1', input: clean, voice }),
    }).then(async (r) => {
        clearTimeout(timer);
        if (!r.ok) {
            const detail = r.status === 403 ? '鉴权失败，跨站或移动端需填写 API Key' : (r.status === 404 ? '接口地址不存在' : `HTTP ${r.status}`);
            throw new Error(detail);
        }
        const blob = await r.blob();
        if (!blob || blob.size < 200) throw new Error('返回音频为空');
        return blob;
    }).catch((err) => {
        clearTimeout(timer);
        if (err?.name === 'AbortError') throw new Error('语音请求超时（超过 25 秒）');
        throw err;
    }).then(async (blob) => {
        const isTemp = !audioId;
        const cachedUrl = audioId ? await saveVoiceBlob(audioId, blob) : URL.createObjectURL(blob);
        stopLocalTtsOnly();
        if (isTemp) localAudioTempUrl = cachedUrl;
        const a = new Audio(cachedUrl);
        localAudio = a;
        a.onended = () => { if (localAudio === a) { localAudio = null; releaseTempAudioUrl(); } onEnd?.(); };
        a.onerror = () => { if (localAudio === a) { localAudio = null; releaseTempAudioUrl(); } onEnd?.(); onError?.(new Error('浏览器音频解码失败')); };
        a.play().catch((e) => { if (localAudio === a) { localAudio = null; releaseTempAudioUrl(); } onEnd?.(); onError?.(new Error(e?.message || '浏览器拦截自动播放，请再次点击')); });
    }).catch((err) => {
        onEnd?.();
        onError?.(err);
    });
    return true;
}

export function speakViaTts({ name = '', gender = 'unknown', text = '', audioId = '', onStart = null, onEnd = null, onError = null } = {}) {
    const clean = String(text || '').trim();
    if (!clean && !audioId) { onError?.(new Error('文本为空')); return false; }
    const s = getSettings();
    const mode = s.ttsMode || 'bridge';
    const b = getBubbleBridge();
    const bsReady = Boolean(b?.tts && (typeof b.tts.isReady === 'function' ? b.tts.isReady() : b.tts.isEnabled?.()));

    const playBlobUrl = (url, fallbackFn, isTemp = false) => {
        stopTtsPlayback();
        if (isTemp) localAudioTempUrl = url;
        onStart?.();
        const a = new Audio(url);
        localAudio = a;
        a.onended = () => { if (localAudio === a) { localAudio = null; releaseTempAudioUrl(); } onEnd?.(); };
        a.onerror = () => { if (localAudio === a) { localAudio = null; releaseTempAudioUrl(); } fallbackFn(new Error('浏览器音频解码失败')); };
        a.play().catch((e) => { if (localAudio === a) { localAudio = null; releaseTempAudioUrl(); } fallbackFn(new Error(e?.message || '浏览器拦截自动播放，请再次点击')); });
    };

    const playBrowser = (prevErr = null) => {
        if (typeof window === 'undefined' || !window.speechSynthesis) {
            onEnd?.();
            onError?.(prevErr || new Error('当前环境不支持内置语音，请改用独立接口'));
            return;
        }
        const voices = window.speechSynthesis.getVoices?.() || [];
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(clean);
        u.lang = 'zh-CN';
        const zh = voices.find((v) => /zh/i.test(v.lang));
        if (zh) u.voice = zh;
        let started = false;
        onStart?.();
        u.onstart = () => { started = true; };
        u.onend = () => onEnd?.();
        u.onerror = (ev) => {
            onEnd?.();
            onError?.(prevErr || new Error(`内置语音播放失败（${ev?.error || '无可用中文语音包'}），建议切换独立接口`));
        };
        window.speechSynthesis.speak(u);
        setTimeout(() => {
            if (!started && !window.speechSynthesis.speaking) {
                onEnd?.();
                if (prevErr) onError?.(prevErr);
            }
        }, 1200);
    };

    const runSynthesis = () => {
        if (!clean) { onEnd?.(); return; }
        if (mode === 'bridge' && bsReady && typeof b.tts.speak === 'function') {
            stopLocalTtsOnly();
            b.tts.speak({ name, gender, text: clean, onStart, onEnd, onError });
            return;
        }
        if (mode === 'independent' || (mode === 'bridge' && isIndependentTtsConfigured())) {
            speakViaIndependentTts({ name, gender, text: clean, audioId, onStart, onEnd, onError });
            return;
        }
        playBrowser();
    };

    if (audioId) {
        getVoiceAudioUrl(audioId).then((cachedUrl) => {
            if (cachedUrl) playBlobUrl(cachedUrl, () => runSynthesis());
            else runSynthesis();
        });
        return true;
    }
    runSynthesis();
    return true;
}

export function enqueueViaTts(item, opts = { maxQueue: 5 }) {
    const b = getBubbleBridge();
    const bsReady = Boolean(b?.tts && (typeof b.tts.isReady === 'function' ? b.tts.isReady() : b.tts.isEnabled?.()));
    if ((getSettings().ttsMode || 'bridge') === 'bridge' && bsReady && typeof b.tts.enqueue === 'function') {
        b.tts.enqueue(item, opts);
        return true;
    }
    return speakViaTts(item);
}

export async function generateCoverViaBridge(prompt) {
    const b = getBubbleBridge();
    if (!b || typeof b.generateImage !== 'function') throw new Error('未检测到 ST-BubbleSkin 生图通道');
    const blob = await b.generateImage({ prompt, skipHead: true });
    return await new Promise((resolve, reject) => {
        const rd = new FileReader();
        rd.onerror = () => reject(new Error('封面编码失败'));
        rd.onload = () => resolve(String(rd.result || ''));
        rd.readAsDataURL(blob);
    });
}

export function stopTtsPlayback() {
    stopLocalTtsOnly();
    const b = getBubbleBridge();
    if (b?.tts && typeof b.tts.stopLocalOnly === 'function') b.tts.stopLocalOnly();
    else if (b?.tts && typeof b.tts.stop === 'function') b.tts.stop();
}
