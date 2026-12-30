/**
 * ST-LifeLink · 浏览器本地 IndexedDB 语音条缓存库（零服务器落盘、零 settings.json 膨胀）
 * 同时缓存用户自己录制的原声与角色 TTS 语音条，支持查看占用体积与一键清空。
 * v2.6.1：保存时静默镜像到云端 user/files/stll/，本地缺失时自动回源，换设备不丢
 */

import { mirrorToCloud, fetchFromCloud, clearCloudMirror, isCloudSyncAvailable } from './cloud-mirror.js';

import { getSettings } from './settings.js';

const DB_NAME = 'ST_LifeLink_Audio_v1';
const STORE_NAME = 'voices';
const MAX_VOICE_ITEMS = 300;
const urlCache = new Map();

function collectReferencedAudioIds() {
    const used = new Set();
    try {
        const chatsByKey = getSettings().chatsByKey || {};
        for (const st of Object.values(chatsByKey)) {
            if (!st || typeof st !== 'object') continue;
            for (const list of Object.values(st.chats || {})) {
                for (const m of (list || [])) { if (m?.audioId) used.add(m.audioId); }
            }
            for (const g of (st.qqGroups || [])) {
                for (const m of (g?.messages || [])) { if (m?.audioId) used.add(m.audioId); }
            }
        }
    } catch { /* ignore */ }
    return used;
}

async function pruneOldVoicesIfNeeded(db) {
    try {
        const keys = await new Promise((resolve) => {
            const req = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAllKeys();
            req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
            req.onerror = () => resolve([]);
        });
        if (keys.length <= MAX_VOICE_ITEMS) return;
        const used = collectReferencedAudioIds();
        // 仅清理未被任何聊天记录引用的孤儿缓存，绝不误删老消息语音条
        const orphans = keys.filter((k) => !used.has(k)).sort();
        const over = keys.length - MAX_VOICE_ITEMS;
        const drop = orphans.slice(0, over);
        if (drop.length === 0) return;
        await new Promise((resolve) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const st = tx.objectStore(STORE_NAME);
            drop.forEach((k) => {
                st.delete(k);
                const u = urlCache.get(k);
                if (u) { try { URL.revokeObjectURL(u); } catch {} urlCache.delete(k); }
            });
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        });
    } catch { /* ignore */ }
}

function openDb() {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') { reject(new Error('No IndexedDB')); return; }
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

export async function saveVoiceBlob(id, blob) {
    if (!id || !blob) return '';
    try {
        const db = await openDb();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).put(blob, id);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
        pruneOldVoicesIfNeeded(db);
        mirrorToCloud(id, blob, 'voice').catch(() => {});
        if (typeof URL !== 'undefined' && URL.createObjectURL) {
            const u = URL.createObjectURL(blob);
            urlCache.set(id, u);
            return u;
        }
    } catch { /* ignore */ }
    return '';
}

export async function getVoiceAudioUrl(id) {
    if (!id) return '';
    if (urlCache.has(id)) return urlCache.get(id);
    let blob = null;
    try {
        const db = await openDb();
        blob = await new Promise((resolve) => {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const req = tx.objectStore(STORE_NAME).get(id);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => resolve(null);
        });
    } catch { /* fallthrough */ }
    if (!blob) {
        blob = await fetchFromCloud(id).catch(() => null);
        if (blob) {
            try {
                const db = await openDb();
                await new Promise((resolve) => {
                    const tx = db.transaction(STORE_NAME, 'readwrite');
                    tx.objectStore(STORE_NAME).put(blob, id);
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => resolve();
                });
            } catch { /* ignore */ }
        }
    }
    if (blob && typeof URL !== 'undefined' && URL.createObjectURL) {
        const u = URL.createObjectURL(blob);
        urlCache.set(id, u);
        return u;
    }
    return '';
}

export async function getVoiceCacheStats() {
    try {
        const db = await openDb();
        return await new Promise((resolve) => {
            let count = 0, bytes = 0;
            const tx = db.transaction(STORE_NAME, 'readonly');
            const req = tx.objectStore(STORE_NAME).openCursor();
            req.onsuccess = () => {
                const c = req.result;
                if (!c) { resolve({ count, bytes }); return; }
                count++;
                bytes += Number(c.value?.size) || 0;
                c.continue();
            };
            req.onerror = () => resolve({ count: 0, bytes: 0 });
        });
    } catch {
        return { count: 0, bytes: 0 };
    }
}

export async function clearAllVoiceBlobs() {
    for (const u of urlCache.values()) {
        try { URL.revokeObjectURL(u); } catch { /* ignore */ }
    }
    urlCache.clear();
    const cloudRemoved = isCloudSyncAvailable() ? await clearCloudMirror().catch(() => 0) : 0;
    try {
        const db = await openDb();
        await new Promise((resolve) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        });
        return true;
    } catch {
        return false;
    }
}
