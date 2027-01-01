/**
 * ST-LifeLink · 正文注入（D36 / D37）
 * - 注入只读已确认且未作废 / 未冻结的事件（suspect / tombstone 不注入）
 * - 生成开始时冻结注入快照；扫描提交后再把「已注入快照中的事件」标 synced，
 *   本楼刚扫出的事件不在本楼被标 synced，留到下一楼注入
 */

import { getSTContext } from './utils.js';
import { getSettings } from './settings.js';
import { getChatState, saveChatState } from './storage.js';
import { buildWorldProfileInjectionText } from './world-profile-session.js';
import { buildSocialInjectionText } from './social-relations.js';
import { foodPromptSnippet } from './food-engine.js';
import { geoPromptSnippet } from './geo-engine.js';
import { ridePromptSnippet } from './ride-engine.js';
import { presencePromptSnippet } from './qq-presence.js';
import { peerChatPromptSnippet } from './peer-chat.js';
import { tempChatPromptSnippet } from './qq-members.js';

const PROMPT_KEY = 'st_lifelink_sync';
const injectionSnapshots = new Map(); // chatId -> { eventIds: string[], at: number, promptUpdated?: boolean }
let injectionDelegate = null; // dynamic-book.applyDynamicBook

/** 动态书调度器注册后，所有 syncPromptInjectionToST 调用统一走多路注入 */
export function setInjectionDelegate(fn) {
    injectionDelegate = typeof fn === 'function' ? fn : null;
    return Boolean(injectionDelegate);
}

export function clearInjectionSnapshotsForChat(chatId = '') {
    injectionSnapshots.delete(resolveChatId(chatId));
}

function resolveChatId(chatId = '') {
    if (chatId) return String(chatId);
    try {
        const ctx = getSTContext();
        const raw = ctx?.chatId || ctx?.getCurrentChatId?.();
        if (raw && String(raw).trim()) return String(raw).trim();
    } catch { /* ignore */ }
    return '__global_sandbox__';
}

export function isEventInjectable(ev) {
    if (!ev) return false;
    if (ev.synced) return false;
    if (ev.suspect) return false;
    if (ev.tombstone) return false;
    return true;
}

export function buildStoryInjectionBlock(chatId = '') {
    const s = getSettings();
    if (!s.enabled || !s.autoInjectToStory) return '';
    const st = getChatState(chatId);
    const unsynced = (st.pendingEvents || []).filter(isEventInjectable);
    const parts = ['【手机 App 来源边界（仅作者可见）】以下记录来自用户手机不同 App，每条已标来源与可见范围；同一人的好感与关系事实跨微信 / QQ 共享，好友 / 拉黑 / 删除 / 申请按平台各自独立，勿把某个 App 的消息或仅用户可见内容带到另一个 App。'];
    if (unsynced.length > 0) {
        const coreList = unsynced.filter((e) => e.tier !== 'ambient').slice(-10);
        const ambientList = unsynced.filter((e) => e.tier === 'ambient').slice(-6);
        const mvuHints = unsynced.map((e) => e.mvuHint).filter(Boolean);
        const blocks = ['<lifelink_phone_sync>'];
        if (coreList.length > 0) {
            blocks.push('【用户手机核心经历（下一楼叙事与在场角色应自然衔接，勿复述系统格式）】');
            coreList.forEach((e) => blocks.push(`- ${e.summary}`));
        }
        if (ambientList.length > 0) {
            blocks.push('【用户手机近期见闻（作为用户已知背景，仅在对话自然提及时呼应，禁止生硬播报）】');
            ambientList.forEach((e) => blocks.push(`- ${e.summary}`));
        }
        if (mvuHints.length > 0) {
            blocks.push('状态栏/MVU同步要求（请按你原有的状态栏或变量更新规则同步以下变动）：');
            mvuHints.slice(-6).forEach((h) => blocks.push(`- ${h}`));
        }
        blocks.push('</lifelink_phone_sync>');
        parts.push(blocks.join('\n'));
    }
    // L10 世界观画像：总开关关闭或无画像时为空串，不影响原有注入
    let worldBlock = '';
    try { worldBlock = buildWorldProfileInjectionText(chatId); } catch { worldBlock = ''; }
    if (worldBlock) parts.push(worldBlock);
    // L4 社交关系认知段（仅作者可见，只写非对称关系；无非对称关系时为空串）
    let socialBlock = '';
    try { socialBlock = buildSocialInjectionText(chatId); } catch { socialBlock = ''; }
    if (socialBlock) parts.push(socialBlock);
    // L7 外卖在途状态摘要（不含金额明细）
    let foodBlock = '';
    try { foodBlock = foodPromptSnippet(st); } catch { foodBlock = ''; }
    if (foodBlock) parts.push('【来源：外卖】\n' + foodBlock);
    // L6 用户当前位置（不含坐标）
    let geoBlock = '';
    try { geoBlock = geoPromptSnippet(st); } catch { geoBlock = ''; }
    if (geoBlock) parts.push('【来源：地图】\n' + geoBlock);
    // L8 进行中行程状态（不含金额明细）
    let rideBlock = '';
    try { rideBlock = ridePromptSnippet(st); } catch { rideBlock = ''; }
    if (rideBlock) parts.push('【来源：打车】\n' + rideBlock);
    // P5-L11 QQ 在线状态（仅作者可见，隐身对用户不可见）
    let presenceBlock = '';
    try { presenceBlock = presencePromptSnippet(st); } catch { presenceBlock = ''; }
    if (presenceBlock) parts.push('【来源：QQ 状态 · 仅作者可见】\n' + presenceBlock);
    // P5-L11 角色私下往来（仅作者可见，用户不知情）
    let peerBlock = '';
    try { peerBlock = peerChatPromptSnippet(st); } catch { peerBlock = ''; }
    if (peerBlock) parts.push('【来源：角色私下往来 · 仅作者可见，用户不知情】\n' + peerBlock);
    // P5-L12 群临时会话（仅用户可见、其他角色不知情，不进全文）
    let tempBlock = '';
    try { tempBlock = tempChatPromptSnippet(st); } catch { tempBlock = ''; }
    if (tempBlock) parts.push('【来源：QQ 私聊 · 仅用户可见，其他角色不知情】\n' + tempBlock);
    return parts.join('\n');
}

export function syncPromptInjectionToST(chatId = '') {
    if (injectionDelegate) return injectionDelegate(chatId);
    const ctx = getSTContext();
    if (!ctx || typeof ctx.setExtensionPrompt !== 'function') return false;
    const text = buildStoryInjectionBlock(chatId);
    const depth = Math.max(0, Math.min(8, Number(getSettings().promptDepth) || 1));
    try {
        ctx.setExtensionPrompt(PROMPT_KEY, text, 1, depth, false, 0);
        return true;
    } catch {
        return false;
    }
}

/** 生成开始时冻结注入快照：记录此刻真正被注入的事件 id */
export function captureInjectionSnapshot(chatId = '') {
    const id = resolveChatId(chatId);
    const st = getChatState(id);
    const ids = (st.pendingEvents || []).filter(isEventInjectable).map((e) => e.id);
    const snap = { eventIds: ids, at: Date.now() };
    injectionSnapshots.set(id, snap);
    return ids;
}

export function getInjectionSnapshot(chatId = '') {
    return injectionSnapshots.get(resolveChatId(chatId)) || null;
}

/** 扫描提交阶段：只把「生成开始时已注入快照中的事件」标 synced，新扫出的事件不被误标 */
export function markInjectedEventsSynced(chatId = '') {
    const id = resolveChatId(chatId);
    const snap = injectionSnapshots.get(id);
    if (!snap || !Array.isArray(snap.eventIds) || snap.eventIds.length === 0) {
        injectionSnapshots.delete(id);
        return 0;
    }
    const st = getChatState(id);
    const idSet = new Set(snap.eventIds);
    let count = 0;
    for (const ev of (st.pendingEvents || [])) {
        if (!ev || ev.synced || ev.tombstone) continue;
        if (idSet.has(ev.id)) { ev.synced = true; count++; }
    }
    injectionSnapshots.delete(id);
    if (count > 0) saveChatState(id);
    return count;
}

/** 兼容旧导出：把当前全部未同步事件标 synced（仅旧调用用，主流程不再使用） */
export function markPendingEventsSynced(chatId = '') {
    const st = getChatState(chatId);
    let count = 0;
    for (const ev of st.pendingEvents || []) {
        if (!ev.synced && !ev.tombstone) { ev.synced = true; count++; }
    }
    if (count > 0) {
        saveChatState(chatId);
        syncPromptInjectionToST(chatId);
    }
    return count;
}

export function resetInjectionSnapshots() {
    injectionSnapshots.clear();
}
