/**
 * ST-LifeLink · Phase 2 社交与社区 AI 引擎（全接入开放提示词 prompts.js + 场景化配图描述）
 */

import { getSTContext, parseJsonLoose, uid } from './utils.js';
import { getChatState } from './storage.js';
import { runLifeLinkAi } from './ai-router.js';
import { renderPromptMessages } from './prompts.js';

function getStoryContextBrief() {
    const ctx = getSTContext();
    const st = getChatState();
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    const recent = chat.slice(-5).map((m) => `${m.name || '旁白'}：${String(m.mes || '').replace(/\s+/g, ' ').slice(0, 220)}`).join('\n');
    const known = (st.contacts || []).slice(0, 8).map((c) => `${c.name}(${c.relation || '熟人'},好感${c.affection ?? 50})`).join('、');
    return `用户：${ctx?.name1 || '用户'}\n剧情时间：${st.worldTime.date} ${st.worldTime.time}\n熟人列表：${known || '暂无'}\n近期正楼剧情：\n${recent || '（日常都市生活）'}`;
}

export async function generateQqGroupReplies(group, userText) {
    const ctx = getSTContext();
    const st = getChatState();
    const members = (group.members && group.members.length > 0 ? group.members : st.contacts.filter((c) => c.status === 'friend').slice(0, 4).map((c) => c.name));
    const names = members.length > 0 ? members : [ctx?.name2 || '林晚'];
    const hist = (group.messages || []).slice(-12).map((m) => `${m.author}：${m.text}`).join('\n');
    const messages = renderPromptMessages('qqGroup', {
        group: group.name,
        members: names.join('、'),
        context: getStoryContextBrief(),
        history: hist || '（暂无）',
        user: ctx?.name1 || '我',
        text: userText,
    });
    const raw = await runLifeLinkAi({ task: 'wechatChat', messages, temperature: 0.85, maxTokens: 420 });
    const data = parseJsonLoose(raw);
    return (Array.isArray(data?.replies) ? data.replies : []).filter((x) => x?.author && x?.text).slice(0, 3);
}

export async function generateTiebaFeed(barName) {
    const messages = renderPromptMessages('tiebaFeed', { bar: barName, context: getStoryContextBrief() });
    const raw = await runLifeLinkAi({ task: 'community', messages, temperature: 0.9, maxTokens: 2600 });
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
    const raw = await runLifeLinkAi({ task: 'community', messages, temperature: 0.9, maxTokens: 360 });
    const data = parseJsonLoose(raw);
    return (Array.isArray(data?.replies) ? data.replies : []).filter((r) => r?.text).slice(0, 3);
}

export async function generateDouyinFeed() {
    const messages = renderPromptMessages('douyinFeed', { context: getStoryContextBrief() });
    const raw = await runLifeLinkAi({ task: 'community', messages, temperature: 0.9, maxTokens: 2600 });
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
    const raw = await runLifeLinkAi({ task: 'community', messages, temperature: 0.92, maxTokens: 380 });
    const data = parseJsonLoose(raw);
    return (Array.isArray(data?.danmaku) ? data.danmaku : []).filter((d) => d?.text).slice(0, 6);
}
