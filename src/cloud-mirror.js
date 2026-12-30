/**
 * ST-LifeLink · 本地 Blob 云端镜像层（跨设备同步语音条 / 配图）
 * 与 BubbleSkin 的 cloud-mirror 同协议：user/files/<dir>/ 下按 key 存文件，本地优先、云端回源
 */

const CLOUD_DIR = 'stll';
const LIST_PREFIX = 'stll_';
const MAX_CONCURRENT = 2;
const inflight = new Map();
const queue = [];
let running = 0;

function ctx() {
    const c = (typeof globalThis !== 'undefined' ? globalThis.SillyTavern?.getContext?.() : null)
        || (typeof window !== 'undefined' ? window.SillyTavern?.getContext?.() : null);
    return c || null;
}

export function isCloudSyncAvailable() {
    return Boolean(ctx()?.getRequestHeaders);
}

function headers() {
    return ctx()?.getRequestHeaders?.() || {};
}

export function cloudFileNameFor(key, ext = 'bin') {
    const safe = String(key || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 96);
    let h = 0;
    const raw = String(key || '');
    for (let i = 0; i < raw.length; i++) h = ((h * 31) + raw.charCodeAt(i)) >>> 0;
    return `${LIST_PREFIX}${safe}_${h.toString(36)}.${ext}`;
}

function extOf(blob) {
    const t = String(blob?.type || '').toLowerCase();
    if (t.includes('png')) return 'png';
    if (t.includes('jpeg') || t.includes('jpg')) return 'jpg';
    if (t.includes('webm')) return 'webm';
    if (t.includes('mpeg')) return 'mp3';
    if (t.includes('ogg')) return 'ogg';
    if (t.includes('wav')) return 'wav';
    return 'bin';
}

function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result || '').split(',')[1] || '');
        r.onerror = () => reject(r.error || new Error('read blob failed'));
        r.readAsDataURL(blob);
    });
}

function pump() {
    while (running < MAX_CONCURRENT && queue.length > 0) {
        const job = queue.shift();
        running += 1;
        job().catch(() => {}).finally(() => { running -= 1; pump(); });
    }
}

export function mirrorToCloud(key, blob, kind = 'media') {
    if (!key || !blob || !isCloudSyncAvailable()) return Promise.resolve(false);
    if (inflight.has(key)) inflight.get(key).push(blob);
    else inflight.set(key, [blob]);
    queue.push(async () => {
        const pending = inflight.get(key) || [];
        inflight.delete(key);
        const latest = pending[pending.length - 1];
        const name = cloudFileNameFor(key, extOf(latest));
        const data = await blobToBase64(latest);
        if (!data) return false;
        const res = await fetch('/api/files/upload', {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify({ name: `${CLOUD_DIR}/${name}`, data }),
        });
        if (res.ok) {
            const reg = await import('./mirror-registry.js');
            if (kind === 'voice') reg.markVoiceMirrored(key); else reg.markMediaMirrored(key);
        }
        return res.ok;
    });
    pump();
    return Promise.resolve(true);
}

export async function deleteFromCloud(key) {
    if (!key || !isCloudSyncAvailable()) return false;
    // 按确定性文件名逐扩展名删除，不依赖 /api/files/list（酒馆只列根目录）
    let ok = false;
    for (const ext of ['webm', 'mp3', 'ogg', 'wav', 'jpg', 'png', 'bin']) {
        const name = cloudFileNameFor(key, ext);
        try {
            const res = await fetch('/api/files/delete', { method: 'POST', headers: headers(), body: JSON.stringify({ path: `${CLOUD_DIR}/${name}` }) });
            if (res.ok) ok = true;
        } catch { /* ignore */ }
    }
    return ok;
}

export async function fetchFromCloud(key) {
    if (!key || !isCloudSyncAvailable()) return null;
    for (const ext of ['webm', 'mp3', 'ogg', 'wav', 'jpg', 'png', 'bin']) {
        const name = cloudFileNameFor(key, ext);
        try {
            const res = await fetch(`/user/files/${CLOUD_DIR}/${name}`, { cache: 'force-cache' });
            if (res.ok) {
                const blob = await res.blob();
                if (blob && blob.size > 24) return blob;
            }
        } catch { /* next */ }
    }
    return null;
}

export async function listCloudKeys() {
    if (!isCloudSyncAvailable()) return [];
    try {
        const res = await fetch('/api/files/list', { method: 'POST', headers: headers(), body: JSON.stringify({ prefix: '' }) });
        if (!res.ok) return [];
        const all = await res.json();
        // 酒馆 /api/files/list 只列 files 根目录，不递归子目录；本插件文件在 stll/ 子目录，此接口返回空
        return (Array.isArray(all) ? all : []).filter((n) => n.startsWith(LIST_PREFIX));
    } catch {
        return [];
    }
}

/** 清空本插件云端镜像（用户在设置页点「清空缓存」时联动） */
export async function clearCloudMirror() {
    // 服务端无法枚举子目录，改为按本地登记表逐个删除
    let ok = 0;
    try {
        const reg = await import('./mirror-registry.js');
        const ids = [...reg.getMirroredVoiceIds(), ...reg.getMirroredMediaIds()];
        for (const id of Array.from(new Set(ids))) {
            if (await deleteFromCloud(id)) ok += 1;
        }
        reg.clearMirrorRegistry();
    } catch { /* ignore */ }
    return ok;
}
