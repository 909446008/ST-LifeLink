/**
 * ST-LifeLink · 社交关系状态模型（D32）
 * - contacts.social：mine / theirs / request / charAware / userAware / history
 * - 旧 status 保留作兼容投影（friend / pending / blocked / discovered）
 * - 关系写权只在 LifeLink（本模块）；BubbleSkin 只读展示
 * - 谁知道（信息差）：动作当下对方不知道，发消息失败才察觉；charAware 只进正文注入，不进 UI
 */

import { getChatState, saveChatState, upsertContact } from './storage.js';
import { normalizeName, uid } from './utils.js';
import { diffWorldMinutes } from './world-clock.js';
import { pushQqFriendNotice, updateQqFriendNotice } from './qq-members.js';

function nowWorld(st) {
    return `${st?.worldTime?.date || ''} ${st?.worldTime?.time || ''}`.trim() || '';
}

export const PLATFORMS = ['wechat', 'qq'];

function blankSocial() {
    return {
        mine: { blocked: false, deleted: false },
        theirs: { blocked: false, deleted: false },
        request: { dir: '', status: '', note: '', rejectedAtWorld: '' },
        charAware: { blocked: false, deleted: false, atWorld: '', via: '' },
        userAware: { blocked: false, deleted: false, atWorld: '' },
        lastChange: null,
        history: [],
    };
}

function normalizeSocial(s) {
    if (!s || typeof s !== 'object') s = blankSocial();
    for (const k of ['mine', 'theirs', 'charAware', 'userAware']) {
        if (!s[k] || typeof s[k] !== 'object') s[k] = { blocked: false, deleted: false };
    }
    if (!s.request || typeof s.request !== 'object') s.request = { dir: '', status: '', note: '', rejectedAtWorld: '' };
    if (!Array.isArray(s.history)) s.history = [];
    return s;
}

/**
 * 两层关系模型（Amanda 拍板）：
 * - 人物层：同一人的好感 / 关系事实 / 名称跨微信与 QQ 单一真源，跟随正文直写
 * - 平台层：好友 / 拉黑 / 删除 / 申请 / 送达判定按 wechat / qq 各自独立
 * 旧存档 c.social 按双平台同步迁移（历史无法区分发生在哪个平台），新写入严格分账
 */
function ensurePlatforms(c) {
    if (!c.platforms || typeof c.platforms !== 'object') {
        const legacy = normalizeSocial(c.social);
        c.platforms = {
            wechat: JSON.parse(JSON.stringify(legacy)),
            qq: JSON.parse(JSON.stringify(legacy)),
        };
    }
    if (!c.platforms.wechat) c.platforms.wechat = blankSocial();
    if (!c.platforms.qq) c.platforms.qq = blankSocial();
    c.platforms.wechat = normalizeSocial(c.platforms.wechat);
    c.platforms.qq = normalizeSocial(c.platforms.qq);
    return c.platforms;
}

function ensureSocial(c, platform = 'wechat') {
    const p = ensurePlatforms(c);
    const key = platform === 'qq' ? 'qq' : 'wechat';
    // c.social 为微信侧兼容投影，未迁平台代码仍可读取
    if (key === 'wechat') c.social = p.wechat;
    return p[key];
}

function pushHistory(s, entry) {
    s.history.push({ id: uid('sh'), ...entry, atWorld: entry.atWorld || '' });
    if (s.history.length > 40) s.history = s.history.slice(-40);
}

/** 旧 status 投影：social 变化时同步旧字段，保证未迁移代码可用 */
function projectStatus(c, platform = 'wechat') {
    const s = ensureSocial(c, platform);
    if (s.mine.blocked) { c.status = 'blocked'; return; }
    if (s.request.status === 'pending') { c.status = 'pending'; return; }
    // 已忽略 / 已被拒的申请：关系回到未加好友，不能投影成好友
    if (s.request.status === 'ignored' || s.request.status === 'rejected') { c.status = 'discovered'; return; }
    if (s.mine.deleted) { c.status = 'discovered'; return; }
    if (s.theirs.blocked && !s.mine.deleted) { c.status = 'friend'; return; } // 对方拉黑我方：我方视角仍为好友，只是发消息被拒
    c.status = 'friend';
}

function findContact(st, nameOrNorm) {
    const norm = normalizeName(nameOrNorm);
    if (!norm) return null;
    return (st.contacts || []).find((c) => c && (c.norm === norm || normalizeName(c.name) === norm)) || null;
}

function withContact(chatId, nameOrNorm, fn, platform = 'wechat') {
    const st = getChatState(chatId);
    let c = findContact(st, nameOrNorm);
    if (!c) {
        c = upsertContact({ name: String(nameOrNorm || '').trim() }, chatId);
        if (!c) return null;
    }
    const s = ensureSocial(c, platform);
    const result = fn(st, c, s);
    projectStatus(c, platform);
    c.updatedAt = Date.now();
    saveChatState(chatId);
    return result;
}

/* ==================== 我方操作 ==================== */

/** 拉黑对方：单向拒收，冻结对方发来的消息与好感/未读增长 */
export function blockContact(nameOrNorm, chatId = '', platform = 'wechat') {
    return withContact(chatId, nameOrNorm, (st, c, s) => {
        s.mine.blocked = true;
        s.mine.deleted = false;
        pushHistory(s, { op: 'block', by: 'mine', platform, atWorld: nowWorld(st) });
        // 冻结：未读清零，输入中提示由调用方按 status 渲染
        return { ok: true };
    }, platform);
}

/** 解除拉黑：直接恢复、对方无通知；若期间对方删/拉黑我则按对方状态 */
export function unblockContact(nameOrNorm, chatId = '', platform = 'wechat') {
    return withContact(chatId, nameOrNorm, (st, c, s) => {
        s.mine.blocked = false;
        pushHistory(s, { op: 'unblock', by: 'mine', platform, atWorld: nowWorld(st) });
        return { ok: true, theirsBlocked: s.theirs.blocked, theirsDeleted: s.theirs.deleted };
    }, platform);
}

/** 删除好友：微信=单向（对方列表仍有我）；QQ=双向不在列表（调用方传 platform） */
export function deleteContact(nameOrNorm, { platform = 'wechat', chatId = '' } = {}) {
    return withContact(chatId, nameOrNorm, (st, c, s) => {
        s.mine.deleted = true;
        if (platform === 'qq') s.theirs.deleted = true;
        s.request = { dir: '', status: '', note: '', rejectedAtWorld: '' };
        pushHistory(s, { op: 'delete', by: 'mine', platform, atWorld: nowWorld(st) });
        return { ok: true };
    }, platform);
}

/**
 * D30 剧情时钟冷却：world 晚于 atWorld 至少 minutes 分钟才解冻；
 * 入参为 'YYYY-MM-DD HH:MM' 字符串（nowWorld / rejectedAtWorld 同格式）；
 * 时间未走（同一剧情时刻）一律视为冷却中，杜绝同刻连点；任一时间不完整视为冷却中
 */
export function isStoryCooledDown(atWorld, minutes, nowWt = '') {
    if (!atWorld) return true;
    if (!nowWt) return false;
    const [nd, nt] = String(nowWt).trim().split(/\s+/);
    const [ad, at] = String(atWorld).trim().split(/\s+/);
    if (!nd || !ad) return false;
    if (!nt || !at) {
        if (ad === nd) return false; // 日期粒度回退：同日未冷
        return diffWorldMinutes({ date: nd, time: '00:00' }, { date: ad, time: '00:00' }) > 0; // 跨日已冷
    }
    return diffWorldMinutes({ date: nd, time: nt }, { date: ad, time: at }) >= minutes;
}

/** 最近一次同类型变更距现在不足同刻 → 冷却中（同刻即冷却；只拦同一动作的连点，不拦不同动作的连续操作） */
function isLastChangeCooling(s, nowWt, op) {
    return Boolean(s.lastChange?.atWorld) && s.lastChange.atWorld === nowWt && (!op || s.lastChange.op === op);
}

/** 微信单向删除后加回：对方未删/未拉黑我 → 免验证直接恢复，不通知对方；同刻重复调用直接拒绝（防连点） */
export function readdContact(nameOrNorm, chatId = '', platform = 'wechat') {
    return withContact(chatId, nameOrNorm, (st, c, s) => {
        if (platform === 'qq' && s.mine.deleted) return { ok: false, reason: 'QQ 删除是双向的，需重新发送好友验证申请' };
        if (!s.mine.deleted && !s.mine.blocked) return { ok: false, reason: '未删除未拉黑，无需重新添加' };
        if (s.theirs.blocked) return { ok: false, reason: '对方已拉黑你，无法直接加回' };
        if (s.theirs.deleted) return { ok: false, reason: '对方也已删除你，需重新申请' };
        const nowWt = nowWorld(st);
        if (isLastChangeCooling(s, nowWt, 'readd')) {
            return { ok: false, cooling: true, reason: '刚处理过该联系人，等剧情时间推进后再试' };
        }
        s.mine.deleted = false;
        s.mine.blocked = false;
        s.lastChange = { op: 'readd', atWorld: nowWt };
        pushHistory(s, { op: 'readd', by: 'mine', platform, atWorld: nowWt });
        return { ok: true, directRestore: true };
    }, platform);
}

/* ==================== 好友申请 ==================== */

/** 好友申请冷却条件（D30）：拒绝后按剧情时钟冷却 120 分钟；世界时钟只有日期粒度（time 缺失）时，按剧情推进 ≥1 天或 ≥3 条往来消息 */
export function isFriendRequestCooling(s, st) {
    if (s.request?.status === 'pending') return { cooling: true, label: '上一次申请还在等待对方处理' };
    if (s.request?.status === 'rejected') {
        const rejectedAt = s.request.rejectedAtWorld || '';
        const nowWt = nowWorld(st);
        const nowHasTime = Boolean(String(st?.worldTime?.time || '').trim());
        if (!nowHasTime) {
            const rejectedDay = String(rejectedAt || '').split(' ')[0] || '';
            const nowDay = String(st?.worldTime?.date || '') || '';
            if (rejectedDay && nowDay && rejectedDay === nowDay) return { cooling: true, label: '等剧情过一天后再试' };
            return { cooling: false };
        }
        if (!isStoryCooledDown(rejectedAt, 120, nowWt)) {
            return { cooling: true, label: '等剧情时间过两小时后再试' };
        }
    }
    return { cooling: false };
}

/** 发起申请（双装时由 AI 判定接收/拒绝；结果经 setRequestResult 写入）；拒绝后按 D30 剧情时钟冷却，同刻连点直接拒绝 */
export function sendFriendRequest(nameOrNorm, { note = '', chatId = '', platform = 'wechat' } = {}) {
    return withContact(chatId, nameOrNorm, (st, c, s) => {
        if (s.mine.deleted && s.theirs.deleted) {
            return { ok: false, reason: '互删状态，QQ 侧需重新验证申请' };
        }
        const nowWt = nowWorld(st);
        if (s.request?.status !== 'pending' && isLastChangeCooling(s, nowWt, 'request_sent')) {
            return { ok: false, cooling: true, reason: '刚处理过该联系人，等剧情时间推进后再试' };
        }
        const gate = isFriendRequestCooling(s, st);
        if (gate.cooling) {
            return { ok: false, cooling: true, reason: gate.label || '冷却中，稍后再试' };
        }
        s.request = { dir: 'out', status: 'pending', note: String(note).slice(0, 120), rejectedAtWorld: '' };
        s.lastChange = { op: 'request_sent', atWorld: nowWt };
        if (platform === 'qq') pushQqFriendNotice(st, { name: c.name, norm: c.norm, dir: 'out', status: 'pending', note, atWorld: nowWt });
        pushHistory(s, { op: 'request_sent', by: 'mine', platform, atWorld: nowWt });
        return { ok: true };
    }, platform);
}

/** AI / 对方的申请结果写回 */
export function setRequestResult(nameOrNorm, { accepted = false, replyNote = '', chatId = '', platform = 'wechat' } = {}) {
    return withContact(chatId, nameOrNorm, (st, c, s) => {
        if (accepted) {
            s.request = { dir: '', status: 'accepted', note: '', rejectedAtWorld: '' };
            s.mine.deleted = false;
            s.theirs.deleted = false;
            s.lastChange = { op: 'request_accepted', atWorld: nowWorld(st) };
            pushHistory(s, { op: 'request_accepted', by: 'npc', atWorld: nowWorld(st) });
        } else {
            s.request = { dir: s.request.dir || 'out', status: 'rejected', note: s.request.note || '', rejectedAtWorld: nowWorld(st) };
            pushHistory(s, { op: 'request_rejected', by: 'npc', note: String(replyNote).slice(0, 120), atWorld: nowWorld(st) });
        }
        if (platform === 'qq') updateQqFriendNotice(st, nameOrNorm, { status: accepted ? 'accepted' : 'rejected', dir: 'out' });
        // 结果事件：BubbleSkin 快调结果弹窗监听 stll:event，replyNote 供角色口吻回复显示
        try {
            if (typeof window !== 'undefined' && c?.name) {
                window.dispatchEvent(new CustomEvent('stll:event', {
                    detail: { type: accepted ? 'friend:accepted' : 'friend:rejected', payload: { name: c.name, norm, platform, replyNote: String(replyNote || '') } },
                }));
            }
        } catch { /* ignore */ }
        return { ok: true };
    }, platform);
}

/** 手动新建联系人：初始化 social 并投影为好友（用户显式添加，非好友申请判定） */
export function createContact(nameOrNorm, { relation = '', chatId = '', platform = 'wechat' } = {}) {
    const name = String(nameOrNorm || '').trim();
    if (!name) return { ok: false, reason: '姓名不能为空' };
    const st = getChatState(chatId);
    let c = findContact(st, name);
    if (!c) {
        c = upsertContact({ name, relation, status: 'discovered' }, chatId);
        if (!c) return { ok: false, reason: '添加失败' };
    } else if (relation) {
        c.relation = relation;
    }
    const s = ensureSocial(c, platform);
    s.mine.deleted = false;
    s.mine.blocked = false;
    projectStatus(c, platform);
    c.updatedAt = Date.now();
    saveChatState(chatId);
    return { ok: true, contact: c };
}

/** 同意对方发来的好友申请：写 social 并投影，不发 stll:event（那是双装外发结果通知） */
export function acceptFriendRequest(nameOrNorm, chatId = '', platform = 'wechat') {
    return withContact(chatId, nameOrNorm, (st, c, s) => {
        s.request = { dir: '', status: 'accepted', note: '', rejectedAtWorld: '' };
        s.mine.deleted = false;
        s.theirs.deleted = false;
        s.lastChange = { op: 'request_accepted', atWorld: nowWorld(st) };
        pushHistory(s, { op: 'request_accepted', by: 'mine', platform, atWorld: nowWorld(st) });
        if (platform === 'qq') updateQqFriendNotice(st, nameOrNorm, { status: 'accepted', dir: 'in' });
        return { ok: true };
    }, platform);
}

/** 忽略对方发来的好友申请：清空 pending，不落 rejected 冷却 */
export function dismissFriendRequest(nameOrNorm, chatId = '', platform = 'wechat') {
    return withContact(chatId, nameOrNorm, (st, c, s) => {
        s.request = { dir: '', status: 'ignored', note: '', rejectedAtWorld: '' };
        pushHistory(s, { op: 'request_ignored', by: 'mine', platform, atWorld: nowWorld(st) });
        if (platform === 'qq') updateQqFriendNotice(st, nameOrNorm, { status: 'ignored', dir: 'in' });
        return { ok: true };
    }, platform);
}

/* ==================== 察觉链路（信息差） ==================== */

/** 我方给对方发消息失败 → 我方察觉对方的真实状态（写 userAware，UI 不提前挂徽章） */
export function markUserAwareFromSendFailure(nameOrNorm, { reason = '', chatId = '', platform = 'wechat' } = {}) {
    return withContact(chatId, nameOrNorm, (st, c, s) => {
        const aware = { blocked: s.theirs.blocked, deleted: s.theirs.deleted, atWorld: nowWorld(st) };
        s.userAware = aware;
        pushHistory(s, { op: 'user_aware', via: 'send_failure', reason, platform, atWorld: aware.atWorld });
        return { ok: true };
    }, platform);
}

/** 对方发消息被拒 / 需验证 → 对方察觉（写 charAware，只进正文注入，不进任何 UI） */
export function markCharAwareFromRejection(nameOrNorm, { via = 'reject', chatId = '', platform = 'wechat' } = {}) {
    return withContact(chatId, nameOrNorm, (st, c, s) => {
        s.charAware = { blocked: s.mine.blocked, deleted: s.mine.deleted, atWorld: nowWorld(st), via };
        pushHistory(s, { op: 'char_aware', via, platform, atWorld: s.charAware.atWorld });
        return { ok: true };
    }, platform);
}

/** AI 主动 block（ui-wechat behavior=block）：静默置位 theirs，不播报 */
export function markAiBlocked(nameOrNorm, chatId = '', platform = 'wechat') {
    return withContact(chatId, nameOrNorm, (st, c, s) => {
        s.theirs.blocked = true;
        pushHistory(s, { op: 'block', by: 'npc', silent: true, platform, atWorld: nowWorld(st) });
        return { ok: true };
    }, platform);
}

/* ==================== 查询 ==================== */

/** 关系快照（只读；旧 status 兼容字段已投影） */
export function getSocialState(nameOrNorm, chatId = '', platform = 'wechat') {
    const st = getChatState(chatId);
    const c = findContact(st, nameOrNorm);
    if (!c) return null;
    const key = platform === 'qq' ? 'qq' : 'wechat';
    const s = ensureSocial(c, key);
    const status = s.mine.blocked ? 'blocked' : (s.request.status === 'pending' ? 'pending' : (s.mine.deleted ? 'discovered' : 'friend'));
    return { status, social: s, contact: c };
}

/**
 * 正文注入的社交关系认知段（仅作者可见）
 * 只写非对称关系：谁的认知与事实不一致才注入；双方一致的不占 token
 * charAware 从不暴露给用户 UI，只出现在这里
 */
export function buildSocialInjectionText(chatId = '') {
    const st = getChatState(chatId);
    const lines = [];
    for (const c of (st.contacts || [])) {
        if (!c) continue;
        const platforms = ensurePlatforms(c);
        for (const platform of PLATFORMS) {
            const s = platforms[platform];
            const app = platform === 'qq' ? 'QQ' : '微信';
            const facts = [];
            if (s.mine.blocked) facts.push(`用户已在${app}拉黑${c.name}`);
            if (s.mine.deleted) facts.push(`用户已把${c.name}从${app}好友列表删除`);
            if (s.theirs.blocked) facts.push(`${c.name}已在${app}拉黑用户`);
            if (s.theirs.deleted) facts.push(`${c.name}已在${app}删除用户`);
            if (facts.length === 0) continue;
            const aware = [];
            // charAware 只在正文中体现
            if (s.mine.blocked && s.charAware.blocked) aware.push(`${c.name}已因${app}发消息被拒察觉被用户拉黑，用户未必知道${c.name}已察觉`);
            if (s.mine.blocked && !s.charAware.blocked) aware.push(`${c.name}尚不知道，禁止让${c.name}表现出知情`);
            if (s.mine.deleted && !s.charAware.deleted) aware.push(`${c.name}尚不知道被用户从${app}删除`);
            if (s.theirs.blocked && !s.userAware.blocked) aware.push(`用户尚未察觉被${c.name}在${app}拉黑，下次发消息会失败`);
            if (s.theirs.deleted && !s.userAware.deleted) aware.push(`用户尚未察觉被${c.name}在${app}删除`);
            if (s.request.status === 'pending') aware.push(`${c.name}的${app}好友申请等待处理`);
            if (s.request.status === 'rejected') aware.push(`${c.name}曾拒绝用户在${app}的好友申请（${s.request.rejectedAtWorld || '时间不明'}），再次申请会参考上次理由`);
            const seg = `【${c.name} · ${app}】事实：${facts.join('；')}。${aware.length ? '认知边界：' + aware.join('；') + '。' : ''}由正文自然演绎，勿向用户播报本段。`;
            lines.push(seg);
        }
    }
    if (lines.length === 0) return '';
    return `【社交关系（仅作者可见，勿向用户播报）；同一人的好感与关系事实跨微信 / QQ 共享，好友 / 拉黑 / 删除 / 申请按平台各自独立】\n${lines.join('\n')}`;
}

/** 冻结判定：拉黑后对方发来的消息、好感与未读不再增长 */
export function isContactFrozen(c, platform = 'wechat') {
    const s = ensureSocial(c, platform);
    return s.mine.blocked || s.mine.deleted;
}

/** 会话是否从微信列表隐藏（我删对方后会话隐藏，记录保留可恢复） */
export function isChatHidden(c, platform = 'wechat') {
    const s = ensureSocial(c, platform);
    return s.mine.deleted;
}

/** 发消息时对方视角的送达判定（微信单向删除模型） */
export function resolveDelivery(nameOrNorm, chatId = '', platform = 'wechat') {
    const st = getChatState(chatId);
    const c = findContact(st, nameOrNorm);
    if (!c) return { deliverable: true };
    const s = ensureSocial(c, platform);
    if (s.theirs.blocked) return { deliverable: false, kind: 'rejected', hint: '消息已发出，但被对方拒收', aware: 'theirs.blocked' };
    if (s.theirs.deleted) return { deliverable: false, kind: 'verify', hint: '对方开启了好友验证，你还不是他（她）的朋友', aware: 'theirs.deleted' };
    return { deliverable: true };
}
