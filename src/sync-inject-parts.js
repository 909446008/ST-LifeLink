/**
 * ST-LifeLink · 注入片段拆分（供动态书逐条调度）
 * - 各片段纯文本生成，与 sync-inject.js 的旧拼接口径完全同源
 * - 不直接调用 setExtensionPrompt，由 dynamic-book.js 按每条目配置注入
 */

import { getSettings } from './settings.js';
import { getChatState } from './storage.js';
import { isEventInjectable } from './sync-inject.js';
import { buildWorldProfileInjectionText } from './world-profile-session.js';
import { buildSocialInjectionText } from './social-relations.js';
import { foodPromptSnippet } from './food-engine.js';
import { geoPromptSnippet } from './geo-engine.js';
import { ridePromptSnippet } from './ride-engine.js';
import { presencePromptSnippet } from './qq-presence.js';
import { peerChatPromptSnippet } from './peer-chat.js';
import { tempChatPromptSnippet } from './qq-members.js';
import { buildDigestInjectionText } from './memory-digest.js';

export function buildInjectionParts(chatId = '') {
    const s = getSettings();
    if (!s.enabled || !s.autoInjectToStory) return {};
    const st = getChatState(chatId);
    const parts = {};
    parts.source_boundary = '【手机 App 来源边界（仅作者可见）】以下记录来自用户手机不同 App，每条已标来源与可见范围；同一人的好感与关系事实跨微信 / QQ 共享，好友 / 拉黑 / 删除 / 申请按平台各自独立，勿把某个 App 的消息或仅用户可见内容带到另一个 App。';

    const unsynced = (st.pendingEvents || []).filter(isEventInjectable);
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
        parts.core_events = blocks.join('\n');
    }
    const wrap = (fn) => { try { return String(fn() || ''); } catch { return ''; } };
    const add = (id, text, prefix = '') => { if (text) parts[id] = prefix ? prefix + '\n' + text : text; };
    add('world_profile', wrap(() => buildWorldProfileInjectionText(chatId)));
    add('social_cognition', wrap(() => buildSocialInjectionText(chatId)));
    add('food_status', wrap(() => foodPromptSnippet(st)), '【来源：外卖】');
    add('geo_status', wrap(() => geoPromptSnippet(st)), '【来源：地图】');
    add('ride_status', wrap(() => ridePromptSnippet(st)), '【来源：打车】');
    add('qq_presence', wrap(() => presencePromptSnippet(st)), '【来源：QQ 状态 · 仅作者可见】');
    add('peer_chat', wrap(() => peerChatPromptSnippet(st)), '【来源：角色私下往来 · 仅作者可见，用户不知情】');
    add('qq_direct', wrap(() => tempChatPromptSnippet(st)), '【来源：QQ 私聊 · 仅用户可见，其他角色不知情】');
    add('memory_digest', wrap(() => buildDigestInjectionText(st)));
    return parts;
}
