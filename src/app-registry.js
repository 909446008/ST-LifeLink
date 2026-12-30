/**
 * ST-LifeLink · 全局应用注册表（供跨应用跳转与语音合成复用，避免 UI 模块循环依赖）
 */

const openHandlers = [];
const voiceHandlers = [];

export function registerAppOpener(fn) {
    if (typeof fn === 'function') openHandlers.push(fn);
}

export function openAppByName(appId) {
    for (const fn of openHandlers) {
        try { if (fn(appId)) return true; } catch { /* ignore */ }
    }
    return false;
}

export function registerVoiceSynthesizer(fn) {
    if (typeof fn === 'function') voiceHandlers.push(fn);
}

/**
 * 为一条微信消息合成语音并返回 audioId（优先 BubbleSkin 桥接，独立运行走本插件 TTS）
 */
export async function synthesizeVoiceForMessage(text, contact) {
    for (const fn of voiceHandlers) {
        try {
            const id = await fn(text, contact);
            if (id) return id;
        } catch { /* ignore */ }
    }
    return '';
}
