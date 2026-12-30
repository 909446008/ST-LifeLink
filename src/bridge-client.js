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

export function speakViaTts({ name = '', gender = 'unknown', text = '', audioId = '', onStart = null, onEnd = null } = {}) {
    const clean = String(text || '').trim();
    if (!clean && !audioId) return false;
    const s = getSettings();
    const mode = s.ttsMode || 'bridge';
    const b = getBubbleBridge();

    const playBlobUrl = (url, fallbackFn) => {
        stopTtsPlayback();
        onStart?.();
        const a = new Audio(url);
        localAudio = a;
        a.onended = () => { if (localAudio === a) localAudio = null; onEnd?.(); };
        a.onerror = () => { if (localAudio === a) localAudio = null; fallbackFn(); };
        a.play().catch(() => fallbackFn());
    };

    const runSynthesis = () => {
        if (!clean) { onEnd?.(); return; }
        if (mode === 'bridge' && b?.tts && typeof b.tts.speak === 'function') {
            b.tts.speak({ name, gender, text: clean, onStart, onEnd });
            return;
        }
        const playBrowser = () => {
            if (typeof window === 'undefined' || !window.speechSynthesis) { onEnd?.(); return; }
            window.speechSynthesis.cancel();
            const u = new SpeechSynthesisUtterance(clean);
            u.lang = 'zh-CN';
            onStart?.();
            u.onend = () => onEnd?.();
            u.onerror = () => onEnd?.();
            window.speechSynthesis.speak(u);
        };
        if (mode === 'independent' && (s.ttsApiUrl || '').trim()) {
            stopTtsPlayback();
            onStart?.();
            const voice = gender === 'male' ? (s.ttsMaleVoice || 'zh-CN-YunxiNeural') : (s.ttsFemaleVoice || 'zh-CN-XiaoxiaoNeural');
            const headers = { 'Content-Type': 'application/json' };
            if ((s.ttsApiKey || '').trim()) headers.Authorization = `Bearer ${s.ttsApiKey.trim()}`;
            fetch(s.ttsApiUrl.trim(), {
                method: 'POST', headers,
                body: JSON.stringify({ model: 'tts-1', input: clean, voice }),
            }).then((r) => {
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                return r.blob();
            }).then(async (blob) => {
                const cachedUrl = audioId ? await saveVoiceBlob(audioId, blob) : URL.createObjectURL(blob);
                playBlobUrl(cachedUrl, playBrowser);
            }).catch(() => playBrowser());
            return;
        }
        playBrowser();
    };

    if (audioId) {
        getVoiceAudioUrl(audioId).then((cachedUrl) => {
            if (cachedUrl) playBlobUrl(cachedUrl, runSynthesis);
            else runSynthesis();
        });
        return true;
    }
    runSynthesis();
    return true;
}

export function enqueueViaTts(item, opts = { maxQueue: 5 }) {
    const b = getBubbleBridge();
    if (b?.tts && typeof b.tts.enqueue === 'function') {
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
    if (localAudio) { try { localAudio.pause(); localAudio.src = ''; } catch { /* ignore */ } localAudio = null; }
    const b = getBubbleBridge();
    if (b?.tts && typeof b.tts.stop === 'function') b.tts.stop();
    if (typeof window !== 'undefined' && window.speechSynthesis) {
        try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
}
