/**
 * ST-LifeLink · 云端镜像登记表
 * 酒馆 /api/files/list 只列 files 根目录，不递归子目录，无法枚举 stll/；
 * 记录 key → 精确云端文件名，随 extensionSettings 跨设备同步，供列举、精确删除与清空使用。
 */

import { getSettings, saveSettings } from './settings.js';

const MAX_ENTRIES = 4000;
const MAX_ORPHANS = 2000;

function getReg() {
    const s = getSettings();
    if (!s.cloudMirrorIds || typeof s.cloudMirrorIds !== 'object' || Array.isArray(s.cloudMirrorIds)) {
        s.cloudMirrorIds = { files: {}, orphans: [] };
    }
    const r = s.cloudMirrorIds;
    // 兼容旧版 { voice: [], media: [] } 纯 id 登记，不丢弃历史枚举
    if (Array.isArray(r.voice) || Array.isArray(r.media)) {
        const legacy = Array.from(new Set([...(Array.isArray(r.voice) ? r.voice : []), ...(Array.isArray(r.media) ? r.media : [])]));
        delete r.voice;
        delete r.media;
        if (legacy.length) r.legacy = Array.from(new Set([...(Array.isArray(r.legacy) ? r.legacy : []), ...legacy]));
    }
    if (!r.files || typeof r.files !== 'object' || Array.isArray(r.files)) r.files = {};
    if (!Array.isArray(r.orphans)) r.orphans = [];
    return r;
}

function flushMirrorPersist() {
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
    if (!persistDirty) return;
    persistDirty = false;
    try { saveSettings(); } catch { /* 不阻塞镜像流程 */ }
}

let persistTimer = null;
let persistDirty = false;

// 登记写放大节流：批量出图时合并为一次持久化，页面隐藏/关闭前兜底 flush
function persist() {
    persistDirty = true;
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
        persistTimer = null;
        flushMirrorPersist();
    }, 800);
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', flushMirrorPersist);
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flushMirrorPersist();
    });
}

export function markMirrored(key, name) {
    if (!key || !name) return;
    const r = getReg();
    let changed = false;
    for (const n of Object.keys(r.files)) {
        if (r.files[n] === key && n !== name) { delete r.files[n]; changed = true; }
    }
    if (!Object.prototype.hasOwnProperty.call(r.files, name)) {
        r.files[name] = key;
        changed = true;
    }
    const oi = r.orphans.indexOf(name);
    if (oi >= 0) { r.orphans.splice(oi, 1); changed = true; }
    if (Array.isArray(r.legacy)) {
        const li = r.legacy.indexOf(key);
        if (li >= 0) { r.legacy.splice(li, 1); changed = true; }
    }

    const names = Object.keys(r.files);
    if (names.length > MAX_ENTRIES) {
        for (const n of names.slice(0, names.length - MAX_ENTRIES)) {
            delete r.files[n];
            r.orphans.push(n);
            changed = true;
        }
        if (r.orphans.length > MAX_ORPHANS) r.orphans.splice(0, r.orphans.length - MAX_ORPHANS);
    }
    if (changed) persist();
}

export function getMirroredEntries() {
    const r = getReg();
    return Object.keys(r.files).map((name) => ({ name, key: r.files[name] }));
}

export function getMirroredFileNames() {
    return Object.keys(getReg().files);
}

export function getOrphanNames() {
    return [...getReg().orphans];
}

export function getLegacyIds() {
    const r = getReg();
    return Array.isArray(r.legacy) ? [...r.legacy] : [];
}

export function unmarkMirrorByName(name) {
    const r = getReg();
    let changed = false;
    if (Object.prototype.hasOwnProperty.call(r.files, name)) {
        delete r.files[name];
        changed = true;
    }
    const oi = r.orphans.indexOf(name);
    if (oi >= 0) { r.orphans.splice(oi, 1); changed = true; }
    if (changed) persist();
}

export function unmarkMirrored(key) {
    const r = getReg();
    let changed = false;
    for (const n of Object.keys(r.files)) {
        if (r.files[n] === key) { delete r.files[n]; changed = true; }
    }
    if (Array.isArray(r.legacy)) {
        const li = r.legacy.indexOf(key);
        if (li >= 0) { r.legacy.splice(li, 1); changed = true; }
    }
    if (changed) persist();
}

export function clearMirrorRegistry() {
    const r = getReg();
    if (!Object.keys(r.files).length && !r.orphans.length && !r.legacy?.length) return;
    r.files = {};
    r.orphans = [];
    r.legacy = [];
    persist();
}
