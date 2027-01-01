/**
 * ST-LifeLink · 双装联动「约 TA」轻动作（只由 STLifeLinkBridge 调用）
 * - openShareLocation：打开地图并发位置对话框，按联系人预选，绝不自动发送
 * - planMeetup：写入结构化日历赴约条目（placeId / placeName），不自动发消息、不叫车
 */
import { getChatState } from './storage.js';
import { ensureGeo } from './geo-engine.js';
import { focusGeoPlace } from './ui-geo.js';
import { addMeetupEvent } from './ui-calendar.js';
import { refreshUi } from './sync-gate.js';

function resolveContact(nameOrNorm) {
    const key = String(nameOrNorm || '').trim().toLowerCase();
    if (!key) return null;
    const st = getChatState();
    return (st.contacts || []).find((c) =>
        String(c.norm || '').toLowerCase() === key
        || String(c.name || '').trim() === String(nameOrNorm || '').trim()) || null;
}

async function openShellApp(appId) {
    try {
        const m = await import('./ui-shell.js');
        if (typeof m.openLifeLinkShell === 'function') m.openLifeLinkShell(appId);
    } catch { /* ignore */ }
    try {
        const btn = document.querySelector(`#ll-overlay [data-open-app="${appId}"]`);
        if (btn) btn.click();
    } catch { /* ignore */ }
}

export function listMeetupPlaces() {
    const st = getChatState();
    return (ensureGeo(st).places || []).map((p) => ({ id: p.id, name: p.name, kind: p.kind || 'poi' }));
}

export async function openShareLocation(nameOrNorm, { placeId = '' } = {}) {
    const c = resolveContact(nameOrNorm);
    if (!c) return { ok: false, reason: '联系人不存在' };
    const st = getChatState();
    const places = ensureGeo(st).places || [];
    if (!places.length) { await openShellApp('map'); return { ok: false, reason: '地点表为空，请先添加地点' }; }
    const p = (placeId && places.find((x) => x.id === placeId)) || places[0];
    focusGeoPlace(p.id, p.name);
    await openShellApp('map');
    try {
        const { sharePlaceDialog } = await import('./ui-geo.js');
        sharePlaceDialog(getChatState(), p, () => refreshUi(), c.norm);
    } catch (err) {
        return { ok: false, reason: err?.message || '发位置对话框打开失败' };
    }
    return { ok: true, name: c.name, place: p.name };
}

export async function planMeetup(nameOrNorm, { placeId = '', placeName = '', date = '', time = '', note = '' } = {}) {
    const c = resolveContact(nameOrNorm);
    if (!c) return { ok: false, reason: '联系人不存在' };
    const r = addMeetupEvent({ peerName: c.name, placeId, placeName, date, time, note });
    if (!r?.ok) return r;
    await openShellApp('calendar');
    return { ok: true, name: c.name, place: r.event.placeName, date: r.event.date, time: r.event.time };
}
