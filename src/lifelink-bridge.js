/**
 * ST-LifeLink · 对外双向标准桥接层（window.STLifeLinkBridge）
 * 与 ST-BubbleSkin 真正对等互通：
 * - BubbleSkin 等扩展可调用 LifeLink 的独立模型池、独立生图接口、TTS/STT 配置与当前剧情时钟
 */

import { getSettings } from './settings.js';
import { getChatState } from './storage.js';
import { runLifeLinkAi } from './ai-router.js';
import { generateSceneImage } from './media-store.js';
import { isIndependentTtsConfigured, speakViaIndependentTts, stopLocalTtsOnly } from './bridge-client.js';

const BRIDGE_VERSION = '2.6.0';
const BRIDGE_CAPABILITIES = Object.freeze(['ai', 'image', 'tts', 'worldTime', 'wallet']);

export function installLifeLinkBridge() {
    if (typeof window === 'undefined') return null;
    const bridge = Object.freeze({
        version: BRIDGE_VERSION,
        capabilities: BRIDGE_CAPABILITIES,
        ready: true,
        listLocalAiProfiles: () => (getSettings().localAiProfiles || []).map((p) => ({
            id: p.id, name: p.name, apiUrl: p.apiUrl || '', model: p.model || '',
        })),
        callAi: (opts) => runLifeLinkAi(opts || {}),
        generateImage: (opts) => generateSceneImage(opts || {}),
        getTtsSettings: () => {
            const s = getSettings();
            return { mode: s.ttsMode, apiUrl: s.ttsApiUrl, femaleVoice: s.ttsFemaleVoice, maleVoice: s.ttsMaleVoice };
        },
        tts: Object.freeze({
            isConfigured: () => isIndependentTtsConfigured(),
            getConfig: () => {
                const s = getSettings();
                return { mode: s.ttsMode, apiUrl: s.ttsApiUrl || '', femaleVoice: s.ttsFemaleVoice || '', maleVoice: s.ttsMaleVoice || '' };
            },
            speak: (item) => speakViaIndependentTts(item || {}),
            stop: () => stopLocalTtsOnly(),
        }),
        getWorldTime: () => ({ ...(getChatState().worldTime || {}) }),
        getWallet: () => {
            const w = getChatState().wallet;
            return { currency: w.currency, balance: w.balance };
        },
    });
    window.STLifeLinkBridge = bridge;
    try { window.dispatchEvent(new CustomEvent('stll:bridge-ready', { detail: { version: BRIDGE_VERSION } })); } catch { /* ignore */ }
    return bridge;
}
