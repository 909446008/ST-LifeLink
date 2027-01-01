/**
 * ST-LifeLink · QQ 关系状态协议（P5-L11）
 * 用户态手动锁、角色态由 AI 顺带输出；隐身对用户不可见（只看到「不在线」），
 * 仅进正文注入影响角色判断，不进任何 UI，也不用状态改 D37 闸门档位。
 */

import { normalizeName } from './utils.js';

export const QQ_PRESENCE_MODES = Object.freeze({
    online: '在线',
    qme: 'Q我吧',
    away: '离开',
    busy: '忙碌',
    dnd: '请勿打扰',
    invisible: '隐身',
});

export function userPresenceOf(st) {
    const p = st?.qqPresence?.user;
    if (!p || !QQ_PRESENCE_MODES[p.mode]) return { mode: 'online', customText: '', source: 'manual', updatedWorldAt: '' };
    return { mode: p.mode, customText: String(p.customText || '').slice(0, 40), source: 'manual', updatedWorldAt: p.updatedWorldAt || '' };
}

/** 用户手动设状态：默认锁，正文扫描不覆盖 */
export function setQqUserPresence(st, { mode = 'online', customText = '' } = {}) {
    if (!st) return null;
    if (!QQ_PRESENCE_MODES[mode]) return null;
    if (!st.qqPresence || typeof st.qqPresence !== 'object') st.qqPresence = {};
    st.qqPresence.user = {
        mode,
        customText: String(customText || '').slice(0, 40),
        source: 'manual',
        updatedWorldAt: `${st.worldTime?.date || ''} ${st.worldTime?.time || ''}`.trim(),
    };
    return st.qqPresence.user;
}

export function charPresenceOf(c) {
    const p = c?.qqPresence;
    if (!p || !QQ_PRESENCE_MODES[p.mode]) return null;
    return { mode: p.mode, customText: String(p.customText || '').slice(0, 40), source: p.source || 'ai' };
}

/** AI 顺带输出的角色状态，不锁；隐身与离线对用户呈现完全一致 */
export function setQqCharPresenceFromAi(st, normOrName, data = {}) {
    if (!st || !data || !QQ_PRESENCE_MODES[data.mode]) return null;
    const norm = normalizeName(normOrName);
    const c = (st.contacts || []).find((x) => x && (x.norm === norm || normalizeName(x.name) === norm));
    if (!c) return null;
    c.qqPresence = {
        mode: data.mode,
        customText: String(data.customText || '').slice(0, 40),
        source: 'ai',
        updatedWorldAt: `${st.worldTime?.date || ''} ${st.worldTime?.time || ''}`.trim(),
    };
    return c.qqPresence;
}

/** 用户可见的角色状态：隐身一律显示「不在线」，用户分辨不出隐身还是离线 */
export function visibleCharPresence(c) {
    const p = charPresenceOf(c);
    if (!p || p.mode === 'invisible') return { mode: 'offline', label: '不在线', customText: '' };
    return { mode: p.mode, label: QQ_PRESENCE_MODES[p.mode], customText: p.customText };
}

/** 用户表面状态：隐身对角色显示为「不在线」，与用户对角色隐身的语义对称 */
export function visibleUserPresenceForPeers(st) {
    const u = userPresenceOf(st);
    if (u.mode === 'invisible') return { mode: 'offline', label: '不在线', actuallyInvisible: true, customText: '' };
    return { mode: u.mode, label: QQ_PRESENCE_MODES[u.mode], actuallyInvisible: false, customText: u.customText };
}

/** 正文注入一行摘要（仅作者可见，只写用户可见态与隐身真相，不进 UI） */
export function presencePromptSnippet(st) {
    if (!st) return '';
    const u = userPresenceOf(st);
    const v = visibleUserPresenceForPeers(st);
    const userLine = v.actuallyInvisible
        ? '用户表面状态：不在线（实际手动隐身，角色看不到「隐身」，不得表现出知情）'
        : `用户 QQ 状态：${v.label}${u.customText ? `（${u.customText}）` : ''}（角色可见，手动设定）`;
    const lines = [userLine];
    const chars = (st.contacts || []).slice(0, 6).map((c) => {
        const p = charPresenceOf(c);
        if (!p) return '';
        if (p.mode === 'invisible') return `${c.name}：表面不在线，实际隐身（用户无法分辨是隐身还是离线）`;
        return `${c.name}：${QQ_PRESENCE_MODES[p.mode]}${p.customText ? `（${p.customText}）` : ''}`;
    }).filter(Boolean);
    if (chars.length) lines.push(`角色 QQ 状态：${chars.join('；')}`);
    lines.push('表面状态双方可见，隐身双方都显示「不在线」且只对正文作者可见；角色不得凭空知道用户是否隐身；用户忙碌 / 请勿打扰时角色克制主动搭话，但不因此跳过回复类动作');
    return `【QQ 在线状态（仅作者可见，勿向用户播报）】\n${lines.join('\n')}`;
}
