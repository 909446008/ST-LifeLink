/**
 * ST-LifeLink · 云端镜像登记表（记录哪些 voice/media id 已镜像到云端，供清空时枚举删除）
 * 酒馆 /api/files/list 不递归子目录，因此无法从服务端枚举，改为本地登记 + 配置持久化
 */

import { getSettings, saveSettings } from './settings.js';

const KEY = 'cloudMirrorIds';

function getReg() {
    const s = getSettings();
    if (!s[KEY] || typeof s[KEY] !== 'object') s[KEY] = { voice: [], media: [] };
    const r = s[KEY];
    if (!Array.isArray(r.voice)) r.voice = [];
    if (!Array.isArray(r.media)) r.media = [];
    return r;
}

function push(kind, id) {
    if (!id) return;
    const r = getReg();
    const arr = r[kind];
    if (!arr.includes(id)) {
        arr.push(id);
        // 上限保护：超过 2000 条时丢弃最旧的一半（仅影响清空时枚举，不影响回源）
        if (arr.length > 2000) arr.splice(0, arr.length - 1000);
        saveSettings();
    }
}

function remove(kind, id) {
    const r = getReg();
    const arr = r[kind];
    const i = arr.indexOf(id);
    if (i >= 0) { arr.splice(i, 1); saveSettings(); }
}

export function markVoiceMirrored(id) { push('voice', id); }
export function markMediaMirrored(id) { push('media', id); }
export function unmarkVoice(id) { remove('voice', id); }
export function unmarkMedia(id) { remove('media', id); }
export function getMirroredVoiceIds() { return [...getReg().voice]; }
export function getMirroredMediaIds() { return [...getReg().media]; }
export function clearMirrorRegistry() {
    const r = getReg();
    r.voice = [];
    r.media = [];
    saveSettings();
}
