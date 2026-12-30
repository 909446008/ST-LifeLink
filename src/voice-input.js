/**
 * ST-LifeLink · 双引擎语音输入（浏览器原生 SpeechRecognition + 同步录音 / Whisper OpenAI 兼容转写）
 * - 支持直接发真实语音条（同步落盘浏览器 IndexedDB 供回放 + 提取正文喂给任意聊天模型）
 * - 支持语音转文字实时上屏进输入框
 */

import { getSettings } from './settings.js';
import { uid } from './utils.js';
import { saveVoiceBlob } from './audio-store.js';

export function hasBrowserSpeechRecognition() {
    return typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export async function transcribeBlobViaWhisper(blob) {
    const s = getSettings();
    const url = String(s.sttApiUrl || '/_whisper/v1/audio/transcriptions').trim();
    if (!url) throw new Error('未配置语音转写接口地址');
    const fd = new FormData();
    const ext = (blob.type || '').includes('mp4') ? 'm4a' : ((blob.type || '').includes('ogg') ? 'ogg' : 'webm');
    fd.append('file', blob, `voice.${ext}`);
    fd.append('model', String(s.sttModel || 'whisper-large-v3-turbo').trim());
    fd.append('language', 'zh');
    const headers = {};
    if ((s.sttApiKey || '').trim()) headers.Authorization = `Bearer ${s.sttApiKey.trim()}`;
    const res = await fetch(url, { method: 'POST', headers, body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error?.message || data.error || `HTTP ${res.status}`);
    return String(data.text || '').trim();
}

/**
 * 创建一个双轨语音录制会话：同步录原声 Blob + 浏览器实时识别（若引擎设为 whisper 则停录后走 Whisper）
 */
export function createVoiceRecorderSession({ onTranscript = null, onError = null } = {}) {
    let mediaRec = null;
    let stream = null;
    let recChunks = [];
    let speechRec = null;
    let transcript = '';
    let startTs = 0;
    let active = false;

    const start = async () => {
        if (active) return;
        active = true;
        transcript = '';
        recChunks = [];
        startTs = Date.now();

        const mode = getSettings().sttEngine || 'browser'; // browser | whisper | auto
        // 1) 启动真实麦克风录音（供微信原声语音条回放或 Whisper 上传）
        if (navigator.mediaDevices?.getUserMedia) {
            try {
                stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                mediaRec = new MediaRecorder(stream);
                mediaRec.ondataavailable = (e) => { if (e.data && e.data.size > 0) recChunks.push(e.data); };
                mediaRec.start();
            } catch (err) {
                if (mode === 'whisper') { active = false; throw new Error(`麦克风不可用：${err.message}`); }
            }
        }

        // 2) 若启用浏览器内置识别，同步开启实时上屏
        if ((mode === 'browser' || mode === 'auto') && hasBrowserSpeechRecognition()) {
            const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
            speechRec = new Ctor();
            speechRec.lang = 'zh-CN';
            speechRec.continuous = true;
            speechRec.interimResults = true;
            speechRec.onresult = (e) => {
                let full = '';
                for (let i = 0; i < e.results.length; i++) full += e.results[i][0]?.transcript || '';
                transcript = full.trim();
                onTranscript?.(transcript);
            };
            speechRec.onerror = (e) => {
                if (e.error && e.error !== 'no-speech' && e.error !== 'aborted') onError?.(e.error);
            };
            try { speechRec.start(); } catch { /* ignore */ }
        }
    };

    const stop = async () => {
        if (!active) return null;
        active = false;
        const durationSec = Math.max(1, Math.round((Date.now() - startTs) / 1000));
        if (speechRec) { try { speechRec.stop(); } catch { /* ignore */ } speechRec = null; }

        let blob = null;
        if (mediaRec && mediaRec.state !== 'inactive') {
            blob = await new Promise((resolve) => {
                mediaRec.onstop = () => resolve(new Blob(recChunks, { type: mediaRec.mimeType || 'audio/webm' }));
                try { mediaRec.stop(); } catch { resolve(null); }
            });
        }
        if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }

        const mode = getSettings().sttEngine || 'browser';
        let finalText = transcript.trim();
        if (blob && blob.size > 400 && (mode === 'whisper' || (mode === 'auto' && !finalText))) {
            try { finalText = await transcribeBlobViaWhisper(blob); } catch (err) { onError?.(err.message); }
        }

        let audioId = '';
        if (blob && blob.size > 200) {
            audioId = uid('aud');
            await saveVoiceBlob(audioId, blob);
        }
        return { audioId, text: finalText, durationSec, hasAudio: Boolean(audioId) };
    };

    return { start, stop, isActive: () => active };
}
