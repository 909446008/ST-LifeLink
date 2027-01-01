/**
 * ST-LifeLink · 位置底座（L6 / D33）
 * 职责：chatState.geo 的惰初始化与全部读写（user / characters / places + addressId 地址簿锚点）、
 *       手动锁（默认上锁 + 「跟随正文」解锁）、角色位置（未知即未知）、声明式时间轴、注入片段。
 * 约束：不改 storage.js / story-sync.js 既有路径；分钟级纯函数 addWorldMinutes / diffWorldMinutes
 *       与通用时间轴助手 deriveTimelineStage 落在 world-clock.js（D33 约定位置，L7/L8 共用）；
 *       正文抽 geo 与位置注入待 L5 同步层落地后接入（本期只导出 geoPromptSnippet 备用）。
 * 合规：默认 mode='sketch' 虚构示意地图；真实底图为后续可选开关，默认锁定。
 */

import { escapeHtml, normalizeName, uid } from './utils.js';
import { getChatState, saveChatState } from './storage.js';
import { applyWorldTimePatch, addWorldMinutes, diffWorldMinutes, deriveTimelineStage } from './world-clock.js';
import { getShopState, upsertAddress } from './commerce-store.js';

const GEO_HISTORY_MAX = 60;
const TIMELINE_MAX = 12;

/* ---------------- 惰初始化 ---------------- */

export function ensureGeo(st) {
    if (!st) return null;
    if (!st.geo || typeof st.geo !== 'object') {
        st.geo = { mode: 'sketch', user: {}, characters: {}, places: [], currentPlaceId: '', arrivedAt: '', history: [], timelines: {}, updatedAt: 0 };
    }
    const g = st.geo;
    if (g.mode !== 'real') g.mode = 'sketch';
    // D33 结构：user { placeId, x, y, source, locked, updatedWorld }；characters: { [norm]: { placeId, status, etaWorld, source, updatedWorld } }
    if (!g.user || typeof g.user !== 'object') g.user = {};
    if (!g.characters || typeof g.characters !== 'object' || Array.isArray(g.characters)) g.characters = {};
    if (!Array.isArray(g.places)) g.places = [];
    if (!Array.isArray(g.history)) g.history = [];
    if (!g.timelines || typeof g.timelines !== 'object' || Array.isArray(g.timelines)) g.timelines = {};
    // 旧字段迁移：currentPlaceId / arrivedAt → user.placeId（user.source 缺省按 manual 上锁，与 D33「手动默认上锁」一致）
    if (typeof g.user.placeId !== 'string') g.user.placeId = typeof g.currentPlaceId === 'string' ? g.currentPlaceId : '';
    if (typeof g.user.source !== 'string') g.user.source = g.user.placeId ? 'manual' : '';
    if (typeof g.user.locked !== 'boolean') g.user.locked = g.user.source === 'manual';
    if (typeof g.user.updatedWorld !== 'string') g.user.updatedWorld = g.user.placeId ? (typeof g.arrivedAt === 'string' ? g.arrivedAt : '') : '';
    if (typeof g.currentPlaceId !== 'string') g.currentPlaceId = '';
    if (typeof g.arrivedAt !== 'string') g.arrivedAt = '';
    return g;
}

function nowTs(st) {
    const wt = st?.worldTime || {};
    return `${wt.date || ''} ${wt.time || ''}`.trim();
}

function touch(st) {
    const g = ensureGeo(st);
    if (g) g.updatedAt = Date.now();
}

/**
 * 将剧情时钟真实推进 minutes 分钟（走 world-clock 既有 patch，锁定剧情来源）
 * 返回新时间戳；推算失败返回 ''（不静默乱写）
 */
export function advanceStoryMinutes(st, minutes) {
    if (!st?.worldTime?.date || !st.worldTime.time) return '';
    const next = addWorldMinutes({ date: st.worldTime.date, time: st.worldTime.time }, minutes);
    if (!next) return '';
    applyWorldTimePatch(st, next, 'story');
    return `${next.date} ${next.time}`;
}

/* ---------------- 地点表 ---------------- */

const PLACE_KINDS = { home: '家', company: '公司', school: '学校', work: '工作', regular: '常去', poi: '地点' };

export function placeKindLabel(kind) {
    return PLACE_KINDS[kind] || PLACE_KINDS.poi;
}

export function upsertPlace(st, { name, kind = 'poi', note = '', x = null, y = null, placeId = '' } = {}) {
    const g = ensureGeo(st);
    const clean = String(name || '').trim();
    if (!clean) return null;
    let p = placeId ? g.places.find((x0) => x0.id === placeId) : null;
    if (!p) p = g.places.find((x0) => normalizeName(x0.name) === normalizeName(clean));
    if (!p) {
        p = {
            id: uid('pl'),
            name: clean,
            norm: normalizeName(clean),
            kind: PLACE_KINDS[kind] ? kind : 'poi',
            addressId: '',
            note: '',
            x: null,
            y: null,
            createdAt: nowTs(st),
            lastVisitedAt: '',
            visitCount: 0,
        };
        g.places.push(p);
    }
    p.name = clean;
    p.norm = normalizeName(clean);
    if (PLACE_KINDS[kind]) p.kind = kind;
    if (p.kind === 'work') p.kind = 'company'; // 旧 kind 归一到 D33 锚点三类
    if (note) p.note = String(note);
    if (Number.isFinite(Number(x)) && Number.isFinite(Number(y))) { p.x = Number(x); p.y = Number(y); }
    ensureAddressAnchor(st, p);
    touch(st);
    saveChatState();
    return p;
}

export function removePlace(st, placeId) {
    const g = ensureGeo(st);
    const i = g.places.findIndex((x) => x.id === placeId);
    if (i < 0) return false;
    g.places.splice(i, 1);
    if (g.user.placeId === placeId) { g.user.placeId = ''; g.user.source = ''; g.user.locked = false; g.user.updatedWorld = ''; g.currentPlaceId = ''; g.arrivedAt = ''; }
    g.history = g.history.filter((h) => h.placeId !== placeId);
    for (const norm of Object.keys(g.characters)) {
        if (g.characters[norm]?.placeId === placeId) g.characters[norm] = { ...g.characters[norm], placeId: '', status: 'unknown' };
    }
    touch(st);
    saveChatState();
    return true;
}

/* ---------------- 角色位置（D33：只认 MVU / 正文 / 手动，未知即未知，不默认编到「家」） ---------------- */

/**
 * 记录角色位置。status：'at'（在某地）| 'moving'（在途，etaWorld 为预计到达的剧情时间戳）| 'unknown'
 * source：'mvu' | 'story' | 'manual'——story / mvu 来源不覆盖手动锁定的角色项？
 * 角色无手动锁语义（D33 未定义），任何来源都可直接写入；传 status='unknown' 即清除为未知。
 */
export function setCharacterPlace(st, charName, { placeId = '', status = 'at', etaWorld = '', source = 'story' } = {}) {
    const g = ensureGeo(st);
    const norm = normalizeName(String(charName || '').trim());
    if (!norm) return null;
    if (status === 'unknown' || !placeId) {
        g.characters[norm] = { placeId: '', status: 'unknown', etaWorld: '', source, updatedWorld: nowTs(st) };
    } else {
        g.characters[norm] = { placeId: String(placeId), status: status === 'moving' ? 'moving' : 'at', etaWorld: String(etaWorld || ''), source: String(source || 'story'), updatedWorld: nowTs(st) };
    }
    touch(st);
    saveChatState();
    return g.characters[norm];
}

/** 读取角色位置：未知返回 null（绝不默认到「家」，不参与「去接 TA」） */
export function characterPlace(st, charName) {
    const g = ensureGeo(st);
    const norm = normalizeName(String(charName || '').trim());
    if (!norm) return null;
    const c = g.characters[norm];
    if (!c || c.status === 'unknown' || !c.placeId) return null;
    const p = g.places.find((x) => x.id === c.placeId) || null;
    return p ? { place: p, status: c.status, etaWorld: c.etaWorld || '', source: c.source || '' } : null;
}

/* ---------------- 地址簿锚点（D33：常用地点与 shop.addresses 共用，不建第二份地址簿） ---------------- */

/** home / company / school 三类锚点与地址簿共用：upsert 时自动关联或创建 shop 地址并落 addressId */
function ensureAddressAnchor(st, p) {
    if (!['home', 'company', 'school'].includes(p.kind)) return;
    try {
        const sh = getShopState();
        const list = sh.addresses || [];
        const existing = list.find((a) => a.id === p.addressId) || list.find((a) => a.label === p.name);
        if (existing) { p.addressId = existing.id; return; }
        const wantDefault = p.kind === 'home' && !list.some((a) => a.isDefault);
        upsertAddress({ label: p.name, receiver: st?.name2 || '我', detail: p.note || p.name, isDefault: wantDefault });
        const created = (sh.addresses || []).find((a) => a.label === p.name);
        if (created?.id) p.addressId = created.id;
    } catch { /* 地址簿不可用时锚点留空，不阻塞地点创建 */ }
}

/** 从地址簿导入为地点：kind 缺省按默认地址猜 home，其余 poi */
export function importPlaceFromAddress(st, addrId, { kind = '' } = {}) {
    const sh = getShopState();
    const addr = (sh.addresses || []).find((a) => a.id === addrId);
    if (!addr) return null;
    const guessed = kind || (addr.isDefault ? 'home' : 'poi');
    const p = upsertPlace(st, { name: addr.label || addr.detail || '地址', kind: guessed, note: addr.detail || '' });
    if (p) p.addressId = addr.id;
    touch(st);
    saveChatState();
    return p;
}

/**
 * 设定当前位置：记录到达时间戳与前序地点离开时间，写入历史。
 * source：'manual'（用户手动）| 'story'（正文）| 'app'（外卖送达 / 打车到达等）
 * D33：手动设定默认上锁（user.locked=true）不被正文扫描覆盖；
 *      地点卡「跟随正文」一键解锁（unlockFollow）；正文 / 应用写入不改变锁定状态。
 */
export function setCurrentPlace(st, placeId, { source = 'manual', ts = '' } = {}) {
    const g = ensureGeo(st);
    const p = g.places.find((x) => x.id === placeId);
    if (!p) return false;
    const at = ts || nowTs(st);
    if (g.user.placeId && g.user.placeId !== placeId) {
        const prev = g.history.find((h) => h.placeId === g.user.placeId && !h.leftAt);
        if (prev) prev.leftAt = at;
    }
    g.user.placeId = placeId;
    g.user.source = String(source || 'manual');
    g.user.updatedWorld = at;
    if (source === 'manual') g.user.locked = true;
    g.currentPlaceId = placeId;
    g.arrivedAt = at;
    p.lastVisitedAt = at;
    p.visitCount = (Number(p.visitCount) || 0) + 1;
    const open = g.history.find((h) => h.placeId === placeId && !h.leftAt);
    if (!open) {
        g.history.push({ id: uid('gh'), placeId, name: p.name, arrivedAt: at, leftAt: '', source });
        if (g.history.length > GEO_HISTORY_MAX) g.history = g.history.slice(-GEO_HISTORY_MAX);
    }
    touch(st);
    saveChatState();
    return true;
}

/** 「跟随正文」一键解锁：清手动锁，位置交还给正文扫描 / MVU 推进 */
export function unlockFollow(st) {
    const g = ensureGeo(st);
    g.user.locked = false;
    g.user.source = 'story';
    touch(st);
    saveChatState();
    return true;
}

/** 当前位置是否处于手动锁定（锁定时正文扫描不得覆盖） */
export function isLocationLocked(st) {
    return ensureGeo(st)?.user?.locked === true;
}

export function currentPlace(st) {
    const g = ensureGeo(st);
    return g.places.find((x) => x.id === g.user.placeId) || null;
}

/** 当前位置中文标签（空态返回 ''） */
export function geoLabel(st) {
    const p = currentPlace(st);
    return p ? p.name : '';
}

/** 位置注入片段（story-sync 接入 L5 落地后使用；本导出仅为备用接口） */
export function geoPromptSnippet(st) {
    const p = currentPlace(st);
    if (!p) return '';
    const arrived = st?.geo?.arrivedAt || '';
    const parts = [arrived ? `当前位置：${p.name}（自 ${arrived} 起）` : `当前位置：${p.name}`];
    if (p.note) parts.push(`地点备注：${p.note}`);
    return parts.join('；');
}

/* ---------------- 时间轴状态机（D33 声明式：L7 外卖 / L8 打车共用） ---------------- */

/**
 * 启动一条剧情时间轴。steps 为每步自身耗时（分钟）：
 * startTimeline(st, { key:'ride_1', label:'回家行程', steps:[{id:'accept',label:'司机接单',minutes:2},...] })
 * D33 声明式语义：只存 startedWt 起点与各步耗时，阶段一律由当前剧情时间与起点的差值推导
 * （deriveTimelineStage），刷新 / 重开自动补推，不存 currentIdx、不禁用裸 setTimeout——本来就不需要。
 */
export function startTimeline(st, { key, label, steps = [], note = '' } = {}) {
    const g = ensureGeo(st);
    const k = String(key || '').trim();
    if (!k || !Array.isArray(steps) || steps.length === 0) return null;
    const tl = {
        id: uid('tl'),
        key: k,
        label: String(label || '行程'),
        steps: steps.map((s) => ({
            id: String(s.id || ''),
            label: String(s.label || ''),
            minutes: Math.max(0, Number(s.minutes) || 0),
            note: '',
        })),
        startedWt: { date: st?.worldTime?.date || '', time: st?.worldTime?.time || '' },
        startedAt: nowTs(st),
        note: String(note || ''),
    };
    g.timelines[k] = tl;
    const keys = Object.keys(g.timelines);
    if (keys.length > TIMELINE_MAX) {
        for (const old of keys.slice(0, keys.length - TIMELINE_MAX)) delete g.timelines[old];
    }
    touch(st);
    saveChatState();
    return tl;
}

/** 手动推进：把剧情时钟推到下一阶段边界（真实推进分钟），随后阶段由时间差自动推导 */
export function advanceTimeline(st, key, { note = '' } = {}) {
    const g = ensureGeo(st);
    const tl = g.timelines[String(key || '')];
    if (!tl) return null;
    const now = { date: st?.worldTime?.date || '', time: st?.worldTime?.time || '' };
    const stage = deriveTimelineStage(tl.startedWt, now, tl.steps);
    if (stage.finished) return null;
    const targetAcc = tl.steps.slice(0, stage.idx + 2).reduce((a, s) => a + s.minutes, 0);
    const delta = Math.max(1, targetAcc - Math.max(0, stage.elapsedMin));
    advanceStoryMinutes(st, delta);
    if (note && stage.next) stage.next.note = String(note);
    touch(st);
    saveChatState();
    return tl;
}

/** 读取时间轴展示快照：按当前剧情时间实时推导（刷新 / 重开自动补推，无状态残留） */
export function timelineSnapshot(st, key) {
    const g = ensureGeo(st);
    const tl = g.timelines[String(key || '')];
    if (!tl) return null;
    const now = { date: st?.worldTime?.date || '', time: st?.worldTime?.time || '' };
    const stage = deriveTimelineStage(tl.startedWt, now, tl.steps);
    const prefix = tl.steps.slice(0, stage.idx + 2).reduce((a, s) => a + s.minutes, 0);
    return {
        key: tl.key,
        label: tl.label,
        finished: stage.finished,
        idx: stage.idx,
        cur: stage.step ? { ...stage.step, doneAt: stage.finished || stage.idx >= 0 ? stageStepDoneAt(tl, stage) : '' } : null,
        next: stage.next || null,
        elapsedMin: stage.elapsedMin,
        etaMin: stage.etaMin,
        totalMin: stage.totalMin,
        nextArriveWt: stage.next ? addWorldMinutes(tl.startedWt, prefix) : '',
        startedAt: tl.startedAt,
        steps: tl.steps,
        clockLocked: st?.worldTime?.source && st.worldTime.source !== 'device',
    };
}

/** 推导式时间轴没有持久 doneAt，展示用「阶段边界应然时刻」替代 */
function stageStepDoneAt(tl, stage) {
    const acc = tl.steps.slice(0, stage.idx + 1).reduce((a, s) => a + s.minutes, 0);
    const at = addWorldMinutes(tl.startedWt, acc);
    return at ? `${at.date} ${at.time}` : tl.startedAt;
}

/* ---------------- 渲染辅助（供 ui-geo 使用） ---------------- */

export function escapeGeo(text) {
    return escapeHtml(String(text ?? ''));
}
