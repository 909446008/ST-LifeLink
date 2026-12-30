/**
 * ST-LifeLink · 浏览器本地 IndexedDB 语音条缓存库（零服务器落盘、零 settings.json 膨胀）
 * 同时缓存用户自己录制的原声与角色 TTS 语音条，支持查看占用体积与一键清空。
 */

const DB_NAME = 'ST_LifeLink_Audio_v1';
const STORE_NAME = 'voices';
const urlCache = new Map();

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
    try {
        const db = await openDb();
        const blob = await new Promise((resolve) => {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const req = tx.objectStore(STORE_NAME).get(id);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => resolve(null);
        });
        if (blob && typeof URL !== 'undefined' && URL.createObjectURL) {
            const u = URL.createObjectURL(blob);
            urlCache.set(id, u);
            return u;
        }
    } catch { /* ignore */ }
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
