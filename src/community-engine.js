/**
 * ST-LifeLink · Phase 2 社交与社区 AI 引擎（QQ 群聊/戳一戳、贴吧路人吃瓜楼中楼、抖音短视频流与直播弹幕）
 */

import { getSTContext, parseJsonLoose, uid } from './utils.js';
import { getChatState } from './storage.js';
import { runLifeLinkAi } from './ai-router.js';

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
    const raw = await runLifeLinkAi({
        task: 'wechatChat',
        systemPrompt: `模拟 QQ 群「${group.name}」的真实群聊氛围。群成员：${names.join('、')}。请让 1~3 位合适成员按人设接话，短句自然、可互相吐槽。严格输出 JSON：{"replies":[{"author":"成员名","text":"群消息"}]}`,
        userPrompt: `${getStoryContextBrief()}\n\n近期群聊：\n${hist}\n\n${ctx?.name1 || '我'}刚刚说：「${userText}」`,
        temperature: 0.85,
        maxTokens: 420,
    });
    const data = parseJsonLoose(raw);
    const list = Array.isArray(data?.replies) ? data.replies : [];
    return list.filter((x) => x?.author && x?.text).slice(0, 3);
}

export async function generateTiebaFeed(barName) {
    const raw = await runLifeLinkAi({
        task: 'community',
        systemPrompt: [
            `你是贴吧「${barName}」的热帖生成器。结合当前世界观和最近正楼里发生过的显眼事件，生成 3 条极具真实感的贴吧帖子。`,
            '要求：以世界观路人网民发帖吃瓜为主，偶尔可以有熟人 NPC 用匿名或小号现身回复。',
            '严格输出 JSON：{"posts":[{"author":"网名","title":"帖子标题","content":"1楼正文","replies":[{"author":"回复者网名","text":"回复内容","isNpc":false}]}]}',
        ].join('\n'),
        userPrompt: getStoryContextBrief(),
        temperature: 0.9,
        maxTokens: 800,
    });
    const data = parseJsonLoose(raw);
    const posts = Array.isArray(data?.posts) ? data.posts : [];
    const st = getChatState();
    return posts.filter((p) => p?.title).slice(0, 4).map((p) => ({
        id: uid('tb'),
        bar: barName,
        author: String(p.author || '路人甲'),
        title: String(p.title),
        content: String(p.content || ''),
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
    const raw = await runLifeLinkAi({
        task: 'community',
        systemPrompt: '你是贴吧楼中楼回复生成器。用户在帖子里发了新回复，请生成 2~3 条贴吧风格鲜活回复（路人抖机灵、吃瓜或熟人暗中现身）。严格输出 JSON：{"replies":[{"author":"网名","text":"回复正文"}]}',
        userPrompt: `${getStoryContextBrief()}\n\n帖子：《${post.title}》\n楼主(${post.author})：${post.content}\n用户刚刚回帖：「${userReplyText}」`,
        temperature: 0.9,
        maxTokens: 360,
    });
    const data = parseJsonLoose(raw);
    return (Array.isArray(data?.replies) ? data.replies : []).filter((r) => r?.text).slice(0, 3);
}

export async function generateDouyinFeed() {
    const raw = await runLifeLinkAi({
        task: 'community',
        systemPrompt: [
            '你是抖音推荐流生成器。结合当前世界观与最近正楼事件，生成 3 条刷到的短视频卡片（含同城吃瓜、生活日常、或熟人偶然刷到的视频）。',
            '严格输出 JSON：{"videos":[{"author":"博主名","title":"视频文案#话题","sceneDesc":"画面视觉描述(用于生图封面)","bgm":"配乐名","likes":120,"comments":[{"author":"网名","text":"神评"}]}]}',
        ].join('\n'),
        userPrompt: getStoryContextBrief(),
        temperature: 0.9,
        maxTokens: 820,
    });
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
    const raw = await runLifeLinkAi({
        task: 'community',
        systemPrompt: '模拟中文直播间弹幕（4~6 条短弹幕，每条 4~22 字，含不同性别路人观众与偶尔混入的熟人）。严格输出 JSON：{"danmaku":[{"user":"观众昵称","gender":"female|male|unknown","text":"弹幕内容"}]}',
        userPrompt: `${getStoryContextBrief()}\n直播间主题：${roomTitle}\n${userLine ? `用户刚发了一条弹幕：「${userLine}」` : '请生成一波热闹弹幕。'}`,
        temperature: 0.92,
        maxTokens: 380,
    });
    const data = parseJsonLoose(raw);
    return (Array.isArray(data?.danmaku) ? data.danmaku : []).filter((d) => d?.text).slice(0, 6);
}
