/**
 * ST-LifeLink · 同步对账清单（D36）
 * 扫描应用时与当前状态比对，对不上的列出来、不阻断主同步也不静默改；
 * 每条 { id, floorKey, type, field, current, proposed, status, createdAt }，重复只出现一次。
 */

import { deepClone, normalizeName, uid } from './utils.js';
import { contactPath, encKey, decKey } from './sync-journal.js';

export const ANOMALY_TYPE_LABELS = {
    wallet: '钱包',
    currency: '币种',
    location: '位置',
    contact: '联系人',
    'duplicate-message': '重复消息',
    time: '时间',
    'hidden-app': '隐藏应用/能力',
    'backpack-calendar': '背包/日程',
    'version-conflict': '版本冲突',
    'manual-lock': '手动锁字段',
    'stale-version': '兜底继续',
};

const APP_KEYWORDS = {
    wechat: ['微信'],
    qq: ['QQ', 'qq', '扣扣'],
    taobao: ['淘宝'],
    xianyu: ['闲鱼'],
    douyin: ['抖音'],
    tieba: ['贴吧'],
    calendar: ['日历'],
    wallet: ['钱包', '零钱'],
    moments: ['朋友圈'],
    community: ['社区'],
    commerce: ['商城'],
};

export function anomalyKey(a) {
    return `${a.type || ''}|${a.field || ''}|${a.floorKey === undefined || a.floorKey === null ? '' : a.floorKey}`;
}

/** 去重写入：同 type + field + floorKey 只保留第一条 */
export function addAnomaly(st, draft) {
    if (!st || !draft || !draft.type) return null;
    if (!Array.isArray(st.syncAnomalies)) st.syncAnomalies = [];
    const item = {
        id: uid('anm'),
        floorKey: draft.floorKey === undefined || draft.floorKey === null ? '' : String(draft.floorKey),
        idx: Number.isFinite(Number(draft.idx)) ? Number(draft.idx) : null,
        type: String(draft.type),
        field: String(draft.field || ''),
        current: draft.current === undefined ? null : draft.current,
        proposed: draft.proposed === undefined ? null : draft.proposed,
        status: 'pending',
        label: String(draft.label || '').slice(0, 120),
        createdAt: Date.now(),
    };
    const key = anomalyKey(item);
    const existing = st.syncAnomalies.find((x) => x && anomalyKey(x) === key);
    if (existing) return null;
    st.syncAnomalies.push(item);
    if (st.syncAnomalies.length > 200) st.syncAnomalies = st.syncAnomalies.slice(-200);
    return item;
}

/** 正文里出现非常用币种 / 面额的迹象 */
export function detectCurrencyMentionsInText(text, currentCurrency = '¥') {
    const found = [];
    const re = /[¥$€£₩]|金币|银两|灵石|铜钱|铜板|点券|美元|欧元|日元|英镑|信用点/g;
    let m;
    while ((m = re.exec(String(text || ''))) !== null) {
        const token = m[0];
        if (token !== currentCurrency && !found.includes(token)) found.push(token);
        if (found.length >= 3) break;
    }
    return found;
}

function collectHiddenApps(st, settings) {
    const hidden = new Set();
    const visit = (map) => {
        if (!map || typeof map !== 'object') return;
        for (const [id, cfg] of Object.entries(map)) {
            if (cfg === false) hidden.add(id);
            else if (cfg && typeof cfg === 'object') {
                if (cfg.visible === false || cfg.enabled === false || cfg.hidden === true) hidden.add(id);
            }
        }
    };
    visit(st?.worldProfile?.appCapabilities);
    visit(st?.worldProfile?.appSkin);
    visit(st?.hiddenApps);
    visit(settings?.appCapabilities);
    return hidden;
}

export function detectHiddenAppMentionsInText(text, st, settings) {
    const hidden = collectHiddenApps(st, settings);
    const hits = [];
    const s = String(text || '');
    for (const appId of hidden) {
        const keys = APP_KEYWORDS[appId];
        if (!keys) continue;
        const kw = keys.find((k) => s.includes(k));
        if (kw) hits.push({ appId, keyword: kw });
    }
    return hits;
}

/** 正文扫描时对正文/数据做纯文本与规则比对（零额外 AI） */
export function detectTextReconciliation({ st, text, settings, floorKey, idx }) {
    const out = [];
    const cur = st?.wallet?.currency || '¥';
    const currencyHits = detectCurrencyMentionsInText(text, cur);
    if (currencyHits.length > 0) {
        out.push({
            floorKey, idx, type: 'currency', field: 'wallet.currency',
            current: cur, proposed: currencyHits[0],
            label: `正文出现新币种 / 面额「${currencyHits.join('、')}」，当前画像未配置`,
        });
    }
    const hiddenHits = detectHiddenAppMentionsInText(text, st, settings);
    for (const h of hiddenHits) {
        out.push({
            floorKey, idx, type: 'hidden-app', field: `app.${h.appId}`,
            current: 'hidden', proposed: h.keyword,
            label: `正文提到了当前隐藏或禁用的能力「${h.keyword}」`,
        });
    }
    return out;
}

export function makeTimeDraft({ st, proposedDate, proposedTime, floorKey, idx }) {
    const cur = st?.worldTime || {};
    const pDate = proposedDate || cur.date || '';
    const pTime = proposedTime || cur.time || '';
    const curKey = `${cur.date || ''} ${cur.time || ''}`.trim();
    const nextKey = `${pDate} ${pTime}`.trim();
    if (curKey === nextKey) return null;
    const toMin = (d, t) => {
        const dm = String(d || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
        const tm = String(t || '').match(/^(\d{1,2}):(\d{2})$/);
        if (!dm || !tm) return null;
        return Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(tm[1]), Number(tm[2])) / 60000;
    };
    const a = toMin(cur.date, cur.time);
    const b = toMin(pDate, pTime);
    if (a !== null && b !== null) {
        const diff = b - a;
        if (diff < 0) {
            return {
                floorKey, idx, type: 'time', field: 'worldTime',
                current: curKey, proposed: nextKey,
                label: `时间倒退（${curKey} → ${nextKey}）`,
            };
        }
        if (diff > 3 * 24 * 60) {
            return {
                floorKey, idx, type: 'time', field: 'worldTime',
                current: curKey, proposed: nextKey,
                label: `时间跳变过大（${curKey} → ${nextKey}）`,
            };
        }
    }
    return null;
}

export function makeDuplicateMessageDraft({ st, peerNorm, sender, text, floorKey, idx, peerName = '' }) {
    const list = st?.chats?.[peerNorm] || [];
    const norm = String(text || '').trim();
    if (!norm) return null;
    const tail = list.slice(-40);
    const hit = tail.find((m) => m && m.sender === sender && String(m.text || '').trim() === norm && (m.kind === 'text' || !m.kind));
    if (!hit) return null;
    return {
        floorKey, idx, type: 'duplicate-message', field: `chats.${encKey(peerNorm)}`,
        current: norm.slice(0, 60), proposed: norm.slice(0, 60),
        label: `重复消息：${peerName || peerNorm}「${norm.slice(0, 24)}」`,
    };
}

export function makeWalletDraft({ st, delta, proposedCurrency, floorKey, idx }) {
    const out = [];
    const cur = st?.wallet?.currency || '¥';
    if (proposedCurrency && proposedCurrency !== cur) {
        out.push({
            floorKey, idx, type: 'currency', field: 'wallet.currency',
            current: cur, proposed: proposedCurrency,
            label: `正文出现新币种「${proposedCurrency}」，与当前钱包币种 ${cur} 不符`,
        });
    }
    if (Number(delta)) {
        const before = Number(st?.wallet?.balance) || 0;
        const after = Math.round((before + Number(delta)) * 100) / 100;
        if (after < 0) {
            out.push({
                floorKey, idx, type: 'wallet', field: 'wallet.balance',
                current: before, proposed: after,
                label: `钱包变动 ${delta} 后余额为负（${before} → ${after}）`,
            });
        }
    }
    return out;
}

export function makeContactDraft({ floorKey, idx, name, norm, field, current, proposed, label }) {
    return {
        floorKey, idx, type: 'contact', field: contactPath(norm || normalizeName(name), field),
        current, proposed, label: label || `${name} 的 ${field} 与现有档案冲突`,
    };
}

export function makeBackpackDraft({ floorKey, idx, name, qtyDelta, qtyNow, label }) {
    return {
        floorKey, idx, type: 'backpack-calendar', field: `backpack.${encKey(normalizeName(name))}`,
        current: qtyNow, proposed: qtyDelta,
        label: label || `背包物品「${name}」数量对不上`,
    };
}

export function makeCalendarDraft({ floorKey, idx, title, reason, field }) {
    return {
        floorKey, idx, type: 'backpack-calendar', field: field || `calendar.${encKey(title || '')}`,
        current: null, proposed: title || '', label: reason || `日程「${title}」找不到对应`,
    };
}

/** 采纳一条对账：把 proposed 写回状态并回写 journal，返回 { applied, changes } */
export function acceptAnomaly(st, anomaly) {
    if (!st || !anomaly) return { applied: false, changes: [] };
    const changes = [];
    const floorKey = anomaly.floorKey || '';
    const idx = anomaly.idx === null || anomaly.idx === undefined ? (Number(floorKey) || 0) : Number(anomaly.idx);
    const pushChange = (ch) => changes.push(ch);

    if (anomaly.type === 'wallet' || anomaly.type === 'currency') {
        if (anomaly.field === 'wallet.currency' || anomaly.type === 'currency') {
            const before = st.wallet?.currency;
            const after = String(anomaly.proposed || '').trim();
            if (after && after !== before) {
                st.wallet.currency = after;
                pushChange({ path: 'wallet.currency', op: 'set', id: '', before, after, cat: 'wallet', label: `币种 ${before}→${after}` });
            }
        } else if (anomaly.field === 'wallet.balance') {
            const before = Number(st.wallet?.balance) || 0;
            const after = Number(anomaly.proposed);
            if (Number.isFinite(after) && after !== before) {
                st.wallet.balance = after;
                pushChange({ path: 'wallet.balance', op: 'set', id: '', before, after, cat: 'wallet', label: `钱包 ${before}→${after}` });
            }
        }
    } else if (anomaly.type === 'time') {
        const before = deepClone(st.worldTime);
        const [d, t] = String(anomaly.proposed || '').split(' ');
        const dm = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (dm) {
            if (!st.worldTime) st.worldTime = { date: '', weekday: '', time: '', dayCount: 1 };
            if (d) st.worldTime.date = d;
            if (t && /^\d{2}:\d{2}$/.test(t)) st.worldTime.time = t;
            st.worldTime.source = 'story';
            pushChange({ path: 'worldTime', op: 'set', id: '', before, after: deepClone(st.worldTime), cat: 'time', label: `时间 ${anomaly.current || ''}→${anomaly.proposed || ''}` });
        }
    } else if (anomaly.type === 'contact') {
        const parts = String(anomaly.field || '').split('.');
        const norm = parts.length >= 3 ? decKey(parts[1]) : '';
        const field = parts[2] || '';
        const contact = (st.contacts || []).find((c) => c && c.norm === norm);
        if (contact && field) {
            const before = contact[field];
            contact[field] = anomaly.proposed;
            contact.updatedAt = Date.now();
            pushChange({ path: contactPath(norm, field), op: 'set', id: norm, before, after: anomaly.proposed, cat: 'contact', label: `${contact.name}.${field} ${before}→${anomaly.proposed}` });
        }
    } else if (anomaly.type === 'backpack-calendar' && String(anomaly.field || '').startsWith('backpack.')) {
        const norm = decKey(String(anomaly.field).slice('backpack.'.length));
        const item = (st.backpack || []).find((x) => x && normalizeName(x.name) === norm);
        const qtyDelta = Number(anomaly.proposed) || 0;
        if (item && qtyDelta) {
            const before = Number(item.qty) || 0;
            item.qty = Math.max(0, before + qtyDelta);
            if (item.qty === 0) item.status = 'used';
            pushChange({ path: `backpack.${encKey(item.id)}.qty`, op: 'delta', id: item.id, before, after: item.qty, delta: qtyDelta, cat: 'backpack', label: `背包 ${item.name} ${qtyDelta > 0 ? '+' : ''}${qtyDelta}` });
        }
    } else if (anomaly.type === 'location') {
        const proposed = anomaly.proposed;
        const placeId = typeof proposed === 'object' && proposed ? proposed.placeId : String(proposed || '');
        if (placeId && st.geo?.user) {
            const before = deepClone(st.geo.user);
            st.geo.user.placeId = placeId;
            st.geo.user.source = 'story';
            st.geo.user.locked = false;
            pushChange({ path: 'geo.user.placeId', op: 'set', id: '', before: before.placeId, after: placeId, cat: 'geo', label: `位置 ${before.placeId || '未知'}→${placeId}` });
        }
    }

    anomaly.status = 'accepted';
    anomaly.resolvedAt = Date.now();
    if (changes.length > 0) {
        if (!Array.isArray(st.syncJournal)) st.syncJournal = [];
        st.syncJournal.push({
            id: uid('jnl'),
            floorKey: floorKey || '',
            idx,
            hash: '',
            worldAt: Date.now(),
            changes,
            source: 'anomaly-accept',
        });
    }
    return { applied: true, changes };
}

export function resolveAnomaly(st, id, status) {
    const item = (st?.syncAnomalies || []).find((x) => x && x.id === id);
    if (!item) return null;
    if (status === 'accepted') {
        const r = acceptAnomaly(st, item);
        return { anomaly: item, ...r };
    }
    if (status === 'ignored') {
        item.status = 'ignored';
        item.resolvedAt = Date.now();
        return { anomaly: item, applied: false, changes: [] };
    }
    if (status === 'pending') {
        item.status = 'pending';
        delete item.resolvedAt;
        return { anomaly: item, applied: false, changes: [] };
    }
    return null;
}
