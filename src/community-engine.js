/**
 * ST-LifeLink · Phase 2 社交与社区 AI 引擎（全接入开放提示词 prompts.js + 场景化配图描述）
 */

import { getSTContext, normalizeName, parseJsonLoose, uid } from './utils.js';
import { getChatState } from './storage.js';
import { runLifeLinkAi } from './ai-router.js';
import { renderPromptMessages } from './prompts.js';
import { userPresenceOf, QQ_PRESENCE_MODES, visibleUserPresenceForPeers } from './qq-presence.js';
import { buildCharacterPersonaBrief } from './wechat-engine.js';
import { ensureGroupMembers } from './qq-members.js';

function getStoryContextBrief() {
    const ctx = getSTContext();
    const st = getChatState();
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    const recent = chat.slice(-6).map((m) => `${m.name || '旁白'}：${String(m.mes || '').replace(/\s+/g, ' ').slice(0, 2000)}`).join('\n').slice(0, 12000);
    const known = (st.contacts || []).slice(0, 8).map((c) => `${c.name}(${c.relation || '熟人'},好感${c.affection ?? 50})`).join('、');
    const uv = visibleUserPresenceForPeers(st);
    const presence = uv.actuallyInvisible
        ? '用户当前表面状态：不在线（角色不得表现出知道用户在隐身）；用户发来的消息仍要正常回复'
        : `用户当前 QQ 状态：${uv.label}${uv.customText ? `（${uv.customText}）` : ''}；忙碌 / 请勿打扰时克制主动搭话，但用户发来的消息仍要回复`;
    return `用户：${ctx?.name1 || '用户'}\n剧情时间：${st.worldTime.date} ${st.worldTime.time}\n${presence}\n熟人列表：${known || '暂无'}\n近期正楼剧情：\n${recent || '（日常都市生活）'}`;
}

export async function generateQqGroupReplies(group, userText, { imageDataUrl = '', fileText = '' } = {}) {
    const ctx = getSTContext();
    const st = getChatState();
    const members = ensureGroupMembers(st, group).map((m) => m.name);
    const names = members.length > 0 ? members : [ctx?.name2 || '林晚'];
    const hist = (group.messages || []).slice(-12).map((m) => `${m.author}：${m.text}`).join('\n');
    const textWithFile = fileText ? `${userText}\n【附件内容】\n${String(fileText).slice(0, 6000)}` : userText;
    const messages = renderPromptMessages('qqGroup', {
        group: group.name,
        members: names.join('、'),
        context: getStoryContextBrief(),
        history: hist || '（暂无）',
        user: ctx?.name1 || '我',
        text: textWithFile,
    });
    const visualMessages = imageDataUrl
        ? messages.map((m, idx) => idx === messages.length - 1
            ? { role: m.role, content: [{ type: 'text', text: m.content }, { type: 'image_url', image_url: { url: imageDataUrl } }] }
            : m)
        : messages;
    let raw;
    try {
        raw = await runLifeLinkAi({ task: 'qqGroup', messages: visualMessages, temperature: 0.85 });
    } catch (err) {
        if (imageDataUrl && /400|422|vision|image|multimodal/i.test(String(err?.message || ''))) {
            raw = await runLifeLinkAi({ task: 'qqGroup', messages, temperature: 0.8 });
        } else throw err;
    }
    const data = parseJsonLoose(raw);
    return (Array.isArray(data?.replies) ? data.replies : []).filter((x) => x?.author && x?.text).slice(0, 3);
}

export async function generateTiebaFeed(barName) {
    const messages = renderPromptMessages('tiebaFeed', { bar: barName, context: getStoryContextBrief() });
    const raw = await runLifeLinkAi({ task: 'community', messages, temperature: 0.9 });
    const data = parseJsonLoose(raw);
    const posts = Array.isArray(data?.posts) ? data.posts : [];
    const st = getChatState();
    return posts.filter((p) => p?.title).slice(0, 4).map((p) => ({
        id: uid('tb'),
        bar: barName,
        author: String(p.author || '路人甲'),
        title: String(p.title),
        content: String(p.content || ''),
        imagePrompt: String(p.imagePrompt || '').trim().slice(0, 180),
        imageRef: '',
        time: st.worldTime.time,
        likes: Math.floor(Math.random() * 88) + 3,
        replies: (Array.isArray(p.replies) ? p.replies : []).map((r) => ({
            id: uid('tbr'),
            author: String(r.author || '吃瓜群众'),
            text: String(r.text || ''),
            time: st.worldTime.time,
            isNpc: Boolean(r.isNpc),
        })),
    }));
}

export async function generateTiebaReplies(post, userReplyText) {
    const messages = renderPromptMessages('tiebaReply', {
        context: getStoryContextBrief(),
        title: post.title,
        author: post.author,
        content: post.content,
        reply: userReplyText,
    });
    const raw = await runLifeLinkAi({ task: 'community', messages, temperature: 0.9 });
    const data = parseJsonLoose(raw);
    return (Array.isArray(data?.replies) ? data.replies : []).filter((r) => r?.text).slice(0, 3);
}

export async function generateDouyinFeed() {
    const messages = renderPromptMessages('douyinFeed', { context: getStoryContextBrief() });
    const raw = await runLifeLinkAi({ task: 'community', messages, temperature: 0.9 });
    const data = parseJsonLoose(raw);
    const list = Array.isArray(data?.videos) ? data.videos : [];
    return list.filter((v) => v?.title).slice(0, 3).map((v) => ({
        id: uid('dy'),
        author: String(v.author || '同城观察员'),
        title: String(v.title),
        sceneDesc: String(v.sceneDesc || v.title),
        bgm: String(v.bgm || '原声 - 热门BGM'),
        coverUrl: '',
        likes: Number(v.likes) || Math.floor(Math.random() * 600) + 12,
        liked: false,
        followed: false,
        comments: (Array.isArray(v.comments) ? v.comments : []).map((c) => ({ author: String(c.author || '网友'), text: String(c.text || '') })),
    }));
}

export async function generateLiveDanmakuBatch(roomTitle, userLine = '') {
    const messages = renderPromptMessages('liveDanmaku', {
        context: getStoryContextBrief(),
        room: roomTitle,
        userLine: userLine ? `用户刚发了弹幕：「${userLine}」` : '请生成一波热闹弹幕。',
    });
    const raw = await runLifeLinkAi({ task: 'community', messages, temperature: 0.92 });
    const data = parseJsonLoose(raw);
    return (Array.isArray(data?.danmaku) ? data.danmaku : []).filter((d) => d?.text).slice(0, 6);
}

/** 群临时会话回复：复用 wechatChat 提示词与模型路由，历史只读 qqTempChats，不污染好友会话 */
export async function generateTempChatReply(chat, userText, { imageDataUrl = '', fileText = '' } = {}) {
    const ctx = getSTContext();
    const st = getChatState();
    const contact = (st.contacts || []).find((c) => c && (normalizeName(c.name) === chat.peerNorm || c.norm === chat.peerNorm));
    const persona = contact
        ? buildCharacterPersonaBrief(contact)
        : `角色姓名：${chat.name}\n与用户关系：同群非好友（群临时会话，尚未添加好友）`;
    const hist = (chat.messages || []).slice(-10).map((m) => `${m.sender === 'user' ? (ctx?.name1 || '用户') : chat.name}：${m.text || (m.kind === 'image' ? '[图片]' : '')}`).join('\n');
    const uv = visibleUserPresenceForPeers(st);
    const presence = uv.actuallyInvisible
        ? '用户当前表面状态：不在线（不得表现出知道用户在隐身）'
        : `用户 QQ 状态：${uv.label}${uv.customText ? `（${uv.customText}）` : ''}`;
    const action = fileText
        ? `用户发来：「${userText}」\n【附件内容】\n${String(fileText).slice(0, 6000)}`
        : `用户发来：「${userText}」`;
    const messages = renderPromptMessages('wechatChat', {
        char: chat.name,
        user: ctx?.name1 || '我',
        persona,
        time: `${st.worldTime?.date || ''} ${st.worldTime?.weekday || ''} ${st.worldTime?.time || ''}`,
        story: getStoryContextBrief() || '（暂无）',
        history: hist || '（首次群临时会话）',
        action,
        moods: '日常',
        presence,
    });
    const visualMessages = imageDataUrl
        ? messages.map((m, idx) => idx === messages.length - 1
            ? { role: m.role, content: [{ type: 'text', text: m.content }, { type: 'image_url', image_url: { url: imageDataUrl } }] }
            : m)
        : messages;
    let raw;
    try {
        raw = await runLifeLinkAi({ task: 'wechatChat', messages: visualMessages, temperature: 0.85 });
    } catch (err) {
        if (imageDataUrl && /400|422|vision|image|multimodal/i.test(String(err?.message || ''))) {
            raw = await runLifeLinkAi({ task: 'wechatChat', messages, temperature: 0.8 });
        } else throw err;
    }
    const parsed = parseJsonLoose(raw);
    const list = Array.isArray(parsed?.messages) ? parsed.messages : [];
    return list.filter((m) => m && (m.text || (m.kind === 'location' && m.loc?.name)))
        .slice(0, 3)
        .map((m) => ({ kind: m.kind === 'location' ? 'location' : 'text', text: String(m.text || '').slice(0, 140), loc: m.loc ? { placeId: '', name: String(m.loc.name).slice(0, 40), note: String(m.loc.note || '').slice(0, 80) } : null }));
}
