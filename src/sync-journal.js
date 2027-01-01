/**
 * ST-LifeLink · 正文扫描差异日志（D34）
 * - 所有「正文扫描来源」的写入都记 journal：{ floorKey, idx, hash, worldAt, changes: [{ path, op, id, before, after }] }
 * - 只记正文来源的字段 diff，绝不存整份 chatState 快照；用户手动操作与 App 下单不记也不回退
 * - 逆向应用：set 恢复 before、push/unshift 按 id 删、delta 反算、merge 恢复 before
 */

import { deepClone } from './utils.js';

export function encKey(str) {
    return encodeURIComponent(String(str ?? '')).replace(/\./g, '%2E');
}

export function decKey(str) {
    try { return decodeURIComponent(String(str ?? '')); } catch { return String(str ?? ''); }
}

export function contactPath(norm, field) {
    return `contacts.${encKey(norm)}.${field}`;
}

export function chatsPath(peerNorm) {
    return `chats.${encKey(peerNorm)}`;
}

export function memoryPath(norm) {
    return `memoryBook.${encKey(norm)}`;
}

export function backpackPath(itemId, field) {
    return `backpack.${encKey(itemId)}.${field}`;
}

function clampAffection(n) {
    return Math.max(-100, Math.min(100, Number(n) || 0));
}

/**
 * 逆向应用单条 change
 * @returns {{ ok: boolean, skipped?: boolean, reason?: string }}
 */
export function applyChangeInverse(st, ch) {
    if (!st || !ch) return { ok: false, skipped: true, reason: '无效变更' };
    const path = String(ch.path || '');
    const op = String(ch.op || 'set');
    const skip = (reason) => ({ ok: false, skipped: true, reason });

    if (path === 'worldTime') {
        const before = ch.before;
        if (!before || typeof before !== 'object') return skip('缺少时间快照');
        // 用户手动锁定的时钟不被正文回退覆盖
        if (st.worldTime?.source === 'manual' && before.source !== 'manual') return skip('手动时钟已锁定');
        st.worldTime = deepClone(before);
        return { ok: true };
    }
    if (path === 'wallet.balance') {
        if (!st.wallet) return skip('钱包缺失');
        const delta = Number(ch.delta ?? ((Number(ch.after) || 0) - (Number(ch.before) || 0))) || 0;
        const next = Math.round(((Number(st.wallet.balance) || 0) - delta) * 100) / 100;
        st.wallet.balance = next;
        if (ch.id) st.wallet.ledger = (st.wallet.ledger || []).filter((x) => x && x.id !== ch.id);
        return { ok: true };
    }
    if (path === 'wallet.initialized') {
        if (st.wallet) st.wallet.initialized = Boolean(ch.before);
        return { ok: true };
    }
    if (path === 'wallet.currency') {
        if (st.wallet && ch.before) st.wallet.currency = String(ch.before);
        return { ok: true };
    }
    if (path === 'contacts' && op === 'push') {
        const idx = (st.contacts || []).findIndex((c) => c && c.norm === ch.id);
        if (idx >= 0) st.contacts.splice(idx, 1);
        return { ok: true };
    }
    if (path.startsWith('contacts.')) {
        const parts = path.split('.');
        if (parts.length >= 3) {
            const norm = decKey(parts[1]);
            const field = parts[2];
            const contact = (st.contacts || []).find((c) => c && c.norm === norm);
            if (!contact) return { ok: true };
            // 社交关系 / 拉黑是手动锁字段，不自动覆盖
            if (field === 'status' && (contact.status === 'blocked' || contact.social?.mine?.blocked) && ch.before !== 'blocked') {
                return skip('联系人已被手动拉黑');
            }
            if (field === 'affection' && op === 'delta') {
                const delta = Number(ch.delta ?? ((Number(ch.after) || 0) - (Number(ch.before) || 0))) || 0;
                contact.affection = clampAffection((Number(contact.affection) || 0) - delta);
            } else {
                contact[field] = ch.before;
            }
            contact.updatedAt = Date.now();
            return { ok: true };
        }
        return skip('路径无法解析');
    }
    if (path.startsWith('chats.')) {
        const peerNorm = decKey(path.slice('chats.'.length));
        const list = st.chats?.[peerNorm];
        if (Array.isArray(list) && ch.id) {
            const idx = list.findIndex((m) => m && m.id === ch.id);
            if (idx >= 0) list.splice(idx, 1);
        }
        return { ok: true };
    }
    if ((path === 'notes' || path === 'calendar') && op === 'unshift') {
        if (Array.isArray(st[path]) && ch.id) st[path] = st[path].filter((x) => x && x.id !== ch.id);
        return { ok: true };
    }
    if (path === 'backpack' && op === 'unshift') {
        if (Array.isArray(st.backpack) && ch.id) st.backpack = st.backpack.filter((x) => x && x.id !== ch.id);
        return { ok: true };
    }
    if (path.startsWith('backpack.')) {
        const parts = path.split('.');
        const itemId = decKey(parts[1]);
        const field = parts[2] || 'qty';
        const item = (st.backpack || []).find((x) => x && x.id === itemId);
        if (!item) return { ok: true };
        if (op === 'delta') {
            const delta = Number(ch.delta ?? ((Number(ch.after) || 0) - (Number(ch.before) || 0))) || 0;
            item[field] = Math.max(0, (Number(item[field]) || 0) - delta);
            if (field === 'qty' && item.qty === 0 && item.source === 'story') item.status = 'used';
        } else {
            item[field] = ch.before;
        }
        return { ok: true };
    }
    if (path.startsWith('memoryBook.')) {
        const norm = decKey(path.slice('memoryBook.'.length));
        if (!st.memoryBook || typeof st.memoryBook !== 'object') st.memoryBook = {};
        if (ch.before === null || ch.before === undefined) delete st.memoryBook[norm];
        else st.memoryBook[norm] = deepClone(ch.before);
        return { ok: true };
    }
    if (path.startsWith('geo.')) {
        const parts = path.split('.');
        if (parts[1] === 'user' && parts[2] === 'locked' && st.geo?.user?.locked) return skip('定位已手动锁定');
        const seg = parts.slice(1);
        let cur = st.geo;
        for (let i = 0; i < seg.length - 1 && cur; i++) cur = cur[seg[i]];
        if (cur && typeof cur === 'object') {
            const last = seg[seg.length - 1];
            if (ch.before === undefined || ch.before === null) delete cur[last];
            else cur[last] = deepClone(ch.before);
        }
        return { ok: true };
    }
    if (path === 'peerChats' && op === 'push') {
        if (Array.isArray(st.peerChats)) {
            const i = st.peerChats.findIndex((r) => r?.id === ch.id);
            if (i >= 0) st.peerChats.splice(i, 1);
        }
        return { ok: true };
    }
    if (path.startsWith('qqTempChats.') && op === 'push') {
        const norm = path.slice('qqTempChats.'.length);
        const chat = st.qqTempChats?.[norm];
        if (chat && Array.isArray(chat.messages)) {
            const i = chat.messages.findIndex((m) => m?.id === ch.id);
            if (i >= 0) chat.messages.splice(i, 1);
        }
        return { ok: true };
    }
    return { ok: true };
}

/**
 * 回退指定楼及之后楼的全部正文来源写入（逆序逆向应用）
 * 返回 { revertedEntries, skipped: [{ floorKey, change, reason }] }
 */
export function revertFloorJournal(st, fromIdx) {
    const threshold = Number(fromIdx) || 0;
    const journal = Array.isArray(st.syncJournal) ? st.syncJournal : [];
    const affected = [];
    const kept = [];
    for (const entry of journal) {
        if (Number(entry.idx) >= threshold) affected.push(entry);
        else kept.push(entry);
    }
    const skipped = [];
    for (let i = affected.length - 1; i >= 0; i--) {
        const entry = affected[i];
        const changes = Array.isArray(entry.changes) ? entry.changes : [];
        for (let j = changes.length - 1; j >= 0; j--) {
            const ch = changes[j];
            const r = applyChangeInverse(st, ch);
            if (!r.ok) skipped.push({ floorKey: entry.floorKey, idx: entry.idx, change: ch, reason: r.reason || '跳过' });
        }
    }
    st.syncJournal = kept;
    return { revertedEntries: affected.length, skipped };
}

/** 冻结受影响楼及之后的 pendingEvents（标 suspect，不注入，不硬删） */
export function freezeEventsFrom(st, fromIdx) {
    const threshold = Number(fromIdx) || 0;
    let frozen = 0;
    for (const ev of (st.pendingEvents || [])) {
        if (!ev || ev.synced || ev.tombstone) continue;
        if (ev.idx === null || ev.idx === undefined) continue;
        if (Number(ev.idx) >= threshold) {
            if (!ev.suspect) { ev.suspect = true; frozen++; }
        }
    }
    return frozen;
}

/** 解冻 / 清除 suspect 标记 */
export function unfreezeEventsFrom(st, fromIdx) {
    const threshold = Number(fromIdx) || 0;
    let count = 0;
    for (const ev of (st.pendingEvents || [])) {
        if (!ev || !ev.suspect) continue;
        if (ev.idx === null || ev.idx === undefined) continue;
        if (Number(ev.idx) >= threshold) { ev.suspect = false; count++; }
    }
    return count;
}

export function addTombstone(st, { floorKey = '', idx = null, kind = 'event', refId = '', detail = '' } = {}) {
    if (!Array.isArray(st.syncTombstones)) st.syncTombstones = [];
    if (refId && st.syncTombstones.some((t) => t.kind === kind && t.refId === refId)) return null;
    const item = {
        id: `tmb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        floorKey: floorKey ? String(floorKey) : '',
        idx: idx === null || idx === undefined ? null : Number(idx),
        kind,
        refId: String(refId || ''),
        detail: String(detail || '').slice(0, 80),
        reason: '剧情已变更，已作废',
        createdAt: Date.now(),
    };
    st.syncTombstones.push(item);
    if (st.syncTombstones.length > 200) st.syncTombstones = st.syncTombstones.slice(-200);
    return item;
}

/**
 * 作废受影响楼及之后基于旧剧情产生的副作用：
 * - pendingEvents 标 tombstone（不硬删，移出注入）
 * - 微信 / QQ 中由旧剧情或 proactive 产生且无 journal 回退依据的消息标 tombstone
 * - 记录 syncTombstones 供 UI / 对账查询
 */
export function tombstoneFloorArtifacts(st, fromIdx, { producedMessageIds = [], floorKey = '' } = {}) {
    const threshold = Number(fromIdx) || 0;
    let count = 0;
    for (const ev of (st.pendingEvents || [])) {
        if (!ev || ev.tombstone) continue;
        const evIdx = ev.idx === null || ev.idx === undefined ? null : Number(ev.idx);
        if (evIdx !== null && evIdx >= threshold) {
            ev.tombstone = true;
            ev.suspect = false;
            ev.voidReason = '剧情已变更，已作废';
            addTombstone(st, { floorKey: ev.floorKey || floorKey, idx: evIdx, kind: 'event', refId: ev.id, detail: ev.summary });
            count++;
        }
    }
    // 主动私聊 / 微信 AI 消息等无法用 journal 回退的副作用，按 id 打 tombstone
    const idSet = new Set((producedMessageIds || []).filter(Boolean));
    if (idSet.size > 0) {
        for (const [peer, list] of Object.entries(st.chats || {})) {
            for (const m of (list || [])) {
                if (!m || m.tombstone || !idSet.has(m.id)) continue;
                m.tombstone = true;
                m.voidReason = '剧情已变更，已作废';
                addTombstone(st, { floorKey, idx: null, kind: 'message', refId: m.id, detail: `${peer}: ${String(m.text || '').slice(0, 24)}` });
                count++;
            }
        }
    }
    return count;
}


/**
 * 追加一条 journal 记录（供 MVU 等非扫描来源使用；扫描路径仍用 applyScanData 内的 push）
 * 记录挂在最新一条 journal 上；没有则新建一条 floorKey 为 'mvu' 的记录
 */
export function pushJournalEntry(st, change) {
    if (!st || !change) return false;
    if (!Array.isArray(st.syncJournal)) st.syncJournal = [];
    let last = st.syncJournal[st.syncJournal.length - 1];
    if (!last || !Array.isArray(last.changes)) {
        last = { id: 'jrn_' + Date.now().toString(36), floorKey: 'mvu', idx: null, hash: '', worldAt: '', changes: [] };
        st.syncJournal.push(last);
        if (st.syncJournal.length > 256) st.syncJournal.splice(0, st.syncJournal.length - 256);
    }
    last.changes.push({ ...change });
    return true;
}