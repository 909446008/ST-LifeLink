/**
 * ST-LifeLink · 小手机专属生图引擎 + 浏览器本地 IndexedDB 配图缓存 + 后台串行队列
 * - 支持自动配额生图（默认每波最多自动生 1 张，其余留占位图点一下手动入队，防卡顿省算力）
 * - 支持联动 ST-BubbleSkin 生图通道（Metheus-Qing / OpenAI / NAI / 柏宝绘 / 智绘姬）或独立生图配置
 * - 所有生成配图压缩为 JPEG 存浏览器 IndexedDB，绝不塞进 settings.json，支持一键清理
 */

import { uid } from './utils.js';
import { getSettings } from './settings.js';
import { getBubbleBridge } from './bridge-client.js';
import { mirrorToCloud, fetchFromCloud, clearCloudMirror, isCloudSyncAvailable } from './cloud-mirror.js';

const DB_NAME = 'ST_LifeLink_Media_v1';
const STORE_NAME = 'images';
const MAX_MEDIA_ITEMS = 300;
const urlCache = new Map();

function collectReferencedMediaIds() {
    const used = new Set();
    const take = (ref) => { if (typeof ref === 'string' && ref.startsWith('llimg://')) used.add(ref.slice(8)); };
    try {
        const chatsByKey = getSettings().chatsByKey || {};
        for (const st of Object.values(chatsByKey)) {
            if (!st || typeof st !== 'object') continue;
            for (const list of Object.values(st.chats || {})) {
                for (const m of (list || [])) { take(m?.imageRef); take(m?.sticker?.ref); }
            }
            for (const g of (st.qqGroups || [])) {
                for (const m of (g?.messages || [])) take(m?.imageRef);
            }
            for (const mom of (st.moments || [])) take(mom?.imageRef);
            for (const p of (st.tieba || [])) take(p?.imageRef);
            for (const v of (st.douyin || [])) { take(v?.coverRef); take(v?.imageRef); }
            for (const it of (st.shop?.tbFeed || [])) take(it?.imageRef);
            for (const it of (st.shop?.xyFeed || [])) take(it?.imageRef);
            for (const it of (st.shop?.xyListings || [])) take(it?.imageRef);
        }
    } catch { /* ignore */ }
    return used;
}

async function pruneOldMediaIfNeeded(db) {
    try {
        const keys = await new Promise((resolve) => {
            const req = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAllKeys();
            req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
            req.onerror = () => resolve([]);
        });
        if (keys.length <= MAX_MEDIA_ITEMS) return;
        const used = collectReferencedMediaIds();
        // 仅清理未被任何聊天/社区/商品引用的孤儿图片，绝不误删历史配图
        const orphans = keys.filter((k) => !used.has(k)).sort();
        const drop = orphans.slice(0, keys.length - MAX_MEDIA_ITEMS);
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
const queue = [];
let running = false;

export const SCENE_STYLE_PREFIX = {
    moments: '手机生活随手拍照片，自然日常光线，胶片氛围感，真实构图，高清细节，无文字水印，',
    tieba: '路人手机抓拍现场照片，真实生活视角，略带抓拍质感，自然光影，无文字水印，',
    douyin: '竖屏电影质感封面抓拍，高质感戏剧光影，主体突出，视觉张力强，无文字水印，',
    taobao: '精致电商棚拍商品展示图，干净质感布光，清晰主体细节，商业摄影风格，无文字水印，',
    xianyu: '居家桌面手机随手拍二手实物照片，自然室内光，真实生活背景，无滤镜无文字水印，',
};

function openDb() {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') { reject(new Error('No IndexedDB')); return; }
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE_NAME)) req.result.createObjectStore(STORE_NAME); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function compressBlobToJpeg(blob, maxSide = 768) {
    if (typeof document === 'undefined' || typeof Image === 'undefined') return blob;
    return await new Promise((resolve) => {
        const u = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
            let w = img.naturalWidth || 512, h = img.naturalHeight || 512;
            if (Math.max(w, h) > maxSide) {
                const r = maxSide / Math.max(w, h);
                w = Math.round(w * r); h = Math.round(h * r);
            }
            const c = document.createElement('canvas'); c.width = w; c.height = h;
            c.getContext('2d').drawImage(img, 0, 0, w, h);
            URL.revokeObjectURL(u);
            c.toBlob((out) => resolve(out || blob), 'image/jpeg', 0.84);
        };
        img.onerror = () => { URL.revokeObjectURL(u); resolve(blob); };
        img.src = u;
    });
}

export async function saveMediaBlob(blob) {
    const id = uid('img');
    const finalBlob = await compressBlobToJpeg(blob);
    try {
        const db = await openDb();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).put(finalBlob, id);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
        pruneOldMediaIfNeeded(db);
        mirrorToCloud(id, finalBlob).catch(() => {});
        if (typeof URL !== 'undefined' && URL.createObjectURL) {
            urlCache.set(id, URL.createObjectURL(finalBlob));
        }
    } catch { /* ignore */ }
    return `llimg://${id}`;
}

export function resolveMediaRef(ref, onReady) {
    if (!ref) return '';
    // BubbleSkin 图库引用：经桥解码成 blob URL 直接渲染，不复制进 LifeLink 媒体库
    if (ref.startsWith('idb://')) {
        const b = getBubbleBridge();
        if (b && typeof b.resolveAvatarUrl === 'function') {
            try { return b.resolveAvatarUrl(ref, onReady) || ''; } catch { return ''; }
        }
        return '';
    }
    if (!ref.startsWith('llimg://')) return ref;
    const id = ref.slice(8);
    if (urlCache.has(id)) return urlCache.get(id);
    openDb().then((db) => new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
    })).then(async (local) => {
        let blob = local;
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
            onReady?.(u);
        }
    }).catch(() => {});
    return '';
}

export async function getMediaCacheStats() {
    try {
        const db = await openDb();
        return await new Promise((resolve) => {
            let count = 0, bytes = 0;
            const req = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).openCursor();
            req.onsuccess = () => {
                const c = req.result;
                if (!c) { resolve({ count, bytes }); return; }
                count++; bytes += Number(c.value?.size) || 0; c.continue();
            };
            req.onerror = () => resolve({ count: 0, bytes: 0 });
        });
    } catch { return { count: 0, bytes: 0 }; }
}

export async function clearAllMediaBlobs() {
    for (const u of urlCache.values()) { try { URL.revokeObjectURL(u); } catch { /* ignore */ } }
    urlCache.clear();
    const cloudRemoved = isCloudSyncAvailable() ? await clearCloudMirror().catch(() => 0) : 0;
    try {
        const db = await openDb();
        await new Promise((resolve) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).clear();
            tx.oncomplete = () => resolve(); tx.onerror = () => resolve();
        });
        return true;
    } catch { return false; }
}

async function generateViaIndependent(prompt) {
    const s = getSettings();
    const cfg = s.independentImage || {};
    const url = String(cfg.apiUrl || '').trim();
    if (!url) throw new Error('未配置独立生图接口地址');
    const headers = { 'Content-Type': 'application/json' };
    if ((cfg.apiKey || '').trim()) {
        if (cfg.engine === 'metheus') headers['X-Metheus-Token'] = cfg.apiKey.trim();
        else headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;
    }
    const payload = cfg.engine === 'metheus'
        ? { prompt, width: Number(cfg.width) || 512, height: Number(cfg.height) || 512, steps: Number(cfg.steps) || 4, cfg_scale: 5, format: 'jpeg' }
        : { model: cfg.model || 'gpt-image-1', prompt, size: `${cfg.width || 768}x${cfg.height || 768}`, response_format: 'b64_json' };
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ct = res.headers.get('content-type') || '';
    if (ct.startsWith('image/')) return await res.blob();
    const data = await res.json();
    const b64 = data?.data?.[0]?.b64_json || data?.image || '';
    if (b64) {
        const bin = atob(b64.replace(/^data:image\/[^;]+;base64,/, ''));
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        return new Blob([arr], { type: 'image/jpeg' });
    }
    const imgUrl = data?.data?.[0]?.url || '';
    if (imgUrl) return await (await fetch(imgUrl)).blob();
    throw new Error('接口未返回有效图片');
}

export async function generateSceneImage({ scene = 'moments', prompt = '' }) {
    const clean = String(prompt || '').trim();
    if (!clean) throw new Error('画面描述为空');
    const fullPrompt = `${SCENE_STYLE_PREFIX[scene] || ''}${clean}`;
    const s = getSettings();
    const b = getBubbleBridge();
    let blob;
    if ((s.imageChannel || 'bridge') === 'bridge' && b && typeof b.generateImage === 'function') {
        blob = await b.generateImage({ prompt: fullPrompt, skipHead: true, profileId: s.bridgeImageProfileId || '' });
    } else {
        blob = await generateViaIndependent(fullPrompt);
    }
    return await saveMediaBlob(blob);
}

export function enqueueSceneImage({ scene, prompt, onDone, onError }) {
    queue.push({ scene, prompt, onDone, onError });
    if (running) return;
    running = true;
    (async () => {
        while (queue.length > 0) {
            const job = queue.shift();
            try {
                const ref = await generateSceneImage(job);
                job.onDone?.(ref);
            } catch (err) {
                job.onError?.(err);
            }
        }
        running = false;
    })();
}
