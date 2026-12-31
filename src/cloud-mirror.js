/**
 * ST-LifeLink · 本地 Blob 云端镜像层（跨设备同步语音条 / 配图）
 * 与 BubbleSkin 的 cloud-mirror 同协议：user/files/<dir>/ 下按 key 存文件，本地优先、云端回源
 * 上传失败静默，下次保存同 key 会重新入队补传；删除按登记表精确文件名执行
 */

const CLOUD_DIR = 'stll';
const LIST_PREFIX = 'stll_';
const EXTS = ['webm', 'mp3', 'ogg', 'wav', 'jpg', 'png', 'bin'];
const MAX_CONCURRENT = 2;
const inflight = new Map();
const queue = [];
let running = 0;

const ALLOWED_TYPES = ['image/', 'audio/', 'video/', 'application/octet-stream'];
const FETCH_TIMEOUT_MS = 30000;

/** 带超时的 fetch：避免单个请求挂死永久占用上传并发槽（MAX_CONCURRENT = 2） */
async function fetchWithTimeout(url, options = {}) {
    if (typeof AbortController !== 'function') return fetch(url, options);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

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

async function registry() {
    return import('./mirror-registry.js');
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
        job().catch(() => { /* 失败静默，下次保存同 key 会重新入队补传 */ }).finally(() => { running -= 1; pump(); });
    }
}

export function mirrorToCloud(key, blob, _kind = 'media') {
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
        const res = await fetchWithTimeout('/api/files/upload', {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify({ name: `${CLOUD_DIR}/${name}`, data }),
        });
        if (res.ok) {
            const reg = await registry();
            reg.markMirrored(key, name);
        }
        return res.ok;
    });
    pump();
    return Promise.resolve(true);
}

/** 两种服务端路径约定：官方 /api/files/delete 基于 root，部分魔改版基于 files */
function candidatePaths(name) {
    return [`files/${CLOUD_DIR}/${name}`, `${CLOUD_DIR}/${name}`];
}

async function verifyExisting(paths) {
    if (!paths.length) return [];
    try {
        const res = await fetchWithTimeout('/api/files/verify', {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify({ urls: paths }),
        });
        if (!res.ok) return null;
        const data = await res.json();
        if (!data || typeof data !== 'object') return null;
        return paths.filter((p) => data[p] === true);
    } catch {
        return null;
    }
}

async function deletePath(path) {
    try {
        const res = await fetchWithTimeout('/api/files/delete', { method: 'POST', headers: headers(), body: JSON.stringify({ path }) });
        return res.ok;
    } catch {
        return false;
    }
}

async function deleteByName(name) {
    const paths = candidatePaths(name);
    const existing = await verifyExisting(paths);
    const targets = existing === null ? paths : existing;
    let ok = false;
    for (const p of targets) {
        if (await deletePath(p)) ok = true;
    }
    return ok;
}

export async function deleteFromCloud(key) {
    if (!key || !isCloudSyncAvailable()) return false;
    const reg = await registry();
    const names = reg.getMirroredEntries().filter((e) => e.key === key).map((e) => e.name);
    if (names.length) {
        let ok = false;
        for (const name of names) {
            if (await deleteByName(name)) {
                reg.unmarkMirrorByName(name);
                ok = true;
            }
        }
        return ok;
    }
    const allPaths = EXTS.flatMap((ext) => candidatePaths(cloudFileNameFor(key, ext)));
    const existing = await verifyExisting(allPaths);
    if (existing !== null) {
        let ok = false;
        for (const p of existing) if (await deletePath(p)) ok = true;
        return ok;
    }
    for (const ext of EXTS) {
        if (await deleteByName(cloudFileNameFor(key, ext))) return true;
    }
    return false;
}

function isAllowedBlob(blob) {
    if (!blob || blob.size <= 24) return false;
    const type = String(blob.type || '').toLowerCase();
    if (!type) return true;
    return ALLOWED_TYPES.some((prefix) => type.startsWith(prefix));
}

export async function fetchFromCloud(key) {
    if (!key || !isCloudSyncAvailable()) return null;
    const reg = await registry();
    const known = reg.getMirroredEntries().filter((e) => e.key === key).map((e) => e.name);
    const names = [...new Set([...known, ...EXTS.map((ext) => cloudFileNameFor(key, ext))])];
    for (const name of names) {
        try {
            const res = await fetchWithTimeout(`/user/files/${CLOUD_DIR}/${name}`, { cache: 'no-store' });
            if (!res.ok) continue;
            const blob = await res.blob();
            if (isAllowedBlob(blob)) return blob;
        } catch (err) { /* next */
            if (err?.name === 'AbortError') break; // 当前回源请求已超时，不再逐个扩展名空等
        }
    }
    return null;
}

export async function listCloudKeys() {
    if (!isCloudSyncAvailable()) return [];
    let set = new Set((await registry()).getMirroredFileNames());
    try {
        const res = await fetchWithTimeout('/api/files/list', { method: 'POST', headers: headers(), body: JSON.stringify({ prefix: '' }) });
        if (res.ok) {
            const all = await res.json();
            for (const n of (Array.isArray(all) ? all : [])) {
                if (n.startsWith(LIST_PREFIX)) set.add(n);
            }
        }
    } catch { /* 登记表仍可用 */ }
    return Array.from(set);
}

/** 清空本插件云端镜像（用户在设置页点「清空缓存」时联动） */
export async function clearCloudMirror() {
    if (!isCloudSyncAvailable()) return 0;
    const reg = await registry();
    const names = Array.from(new Set([...reg.getMirroredFileNames(), ...reg.getOrphanNames()]));
    let ok = 0;
    for (const name of names) {
        if (await deleteByName(name)) {
            reg.unmarkMirrorByName(name);
            ok += 1;
        }
    }
    for (const id of reg.getLegacyIds()) {
        if (await deleteFromCloud(id)) {
            reg.unmarkMirrored(id);
            ok += 1;
        }
    }
    return ok;
}
