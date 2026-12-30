/**
 * ST-LifeLink · 高保真微信 AI 交互引擎
 * - 三层文风锁死：角色卡/自维护记忆本 + 正文最近原声台词切片 + 近期剧情与微信历史
 * - 支持真实微信节奏：分条连发、傲娇 2 秒撤回换词、发自己的情绪表情包、转账收/拒、冷战已读不回/拉黑
 * - 支持识别用户发来的「他人表情包来源」（originCharacter），触发吃醋/吐槽名场面
 */

import { getSTContext, normalizeName, parseJsonLoose } from './utils.js';
import { getChatState } from './storage.js';
import { runLifeLinkAi } from './ai-router.js';
import { getBridgeCharacterAvatars } from './bridge-client.js';
import { extractVoiceSamplesForCharacter } from './story-sync.js';

function buildCharacterPersonaBrief(contact) {
    const ctx = getSTContext();
    const st = getChatState();
    const norm = contact.norm || normalizeName(contact.name);
    const parts = [`角色姓名：${contact.name}`];
    if (contact.relation) parts.push(`与用户关系：${contact.relation}`);
    parts.push(`当前好感度：${contact.affection ?? 50}/100`);

    // 1) 酒馆主角色卡设定
    if (ctx && Array.isArray(ctx.characters)) {
        const ch = ctx.characters[ctx.characterId];
        if (ch && normalizeName(ch.name || ctx.name2 || '') === norm) {
            const desc = String(ch.description || ch.data?.description || '').trim();
            const pers = String(ch.personality || ch.data?.personality || '').trim();
            if (desc) parts.push(`角色卡设定：${desc.slice(0, 900)}`);
            if (pers) parts.push(`性格特征：${pers.slice(0, 320)}`);
        }
    }

    // 2) 小手机自维护记忆本（无数据库插件时也能完整记住）
    const mem = st.memoryBook?.[norm];
    if (mem) {
        const mLines = [
            mem.identity && `身份：${mem.identity}`,
            mem.appearance && `外貌：${mem.appearance}`,
            mem.personality && `性格：${mem.personality}`,
            mem.relationship && `关系动态：${mem.relationship}`,
        ].filter(Boolean);
        if (mLines.length > 0) parts.push(`记忆档案：\n${mLines.join('；')}`);
    }
    if (contact.note) parts.push(`通讯录备注：${contact.note.slice(0, 300)}`);

    // 3) 正文原声台词切片
    const voices = extractVoiceSamplesForCharacter(contact.name, 6);
    if (voices.length > 0) {
        parts.push(`该角色在正文中的原声语感示例（请严格模仿其口癖、用词与标点习惯，杜绝客服腔）：\n${voices.map((v) => `「${v}」`).join('\n')}`);
    }
    return parts.join('\n');
}

function getRecentStorySnippet() {
    const ctx = getSTContext();
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    return chat.slice(-4).map((m) => `${m.name || '旁白'}：${String(m.mes || '').replace(/\s+/g, ' ').slice(0, 260)}`).join('\n');
}

export async function generateWeChatReply(contact, userAction) {
    const st = getChatState();
    const ctx = getSTContext();
    const userName = ctx?.name1 || '用户';
    const norm = contact.norm || normalizeName(contact.name);
    const history = (st.chats[norm] || []).slice(-16).map((m) => {
        const who = m.sender === 'user' ? userName : contact.name;
        if (m.kind === 'sticker' && m.sticker) {
            return `${who}：[表情包·来源:${m.sticker.originCharacter || who}·情绪:${m.sticker.mood || ''}·配字:${m.sticker.caption || ''}]`;
        }
        if (m.kind === 'transfer') {
            return `${who}：[转账 ${st.wallet.currency}${m.amount} · ${m.text || ''} · 状态:${m.transferStatus || '待收'}]`;
        }
        if (m.kind === 'image') return `${who}：[发送了一张图片${m.text ? `：${m.text}` : ''}]`;
        if (m.kind === 'file') return `${who}：[发送了文件：${m.file?.name || m.text || '附件'}]`;
        if (m.kind === 'voice') return `${who}：[语音条] ${m.text}`;
        if (m.kind === 'recalled') return `${who}：[已撤回一条消息]`;
        return `${who}：${m.text}`;
    }).join('\n');

    const avInfo = getBridgeCharacterAvatars(contact.name, 'character');
    const availableMoods = (avInfo.moodAvatars || []).map((x) => x.moodName).filter(Boolean);

    let actionDesc = '';
    if (userAction.kind === 'sticker' && userAction.sticker) {
        const orig = userAction.sticker.originCharacter || userName;
        const isOther = normalizeName(orig) !== norm && normalizeName(orig) !== normalizeName(userName);
        actionDesc = `用户刚刚发来一个表情包：画面人物是「${orig}」，情绪「${userAction.sticker.mood || '表情'}」，配字「${userAction.sticker.caption || ''}」。${isOther ? `注意：这不是你也不是用户自己的表情，而是用户从「${orig}」那里存来的别人表情包，你可以结合人设吐槽、吃醋或调侃！` : ''}`;
    } else if (userAction.kind === 'image') {
        actionDesc = `用户刚刚发来一张真实照片/截图（文件名：${userAction.fileName || '截图.jpg'}）${userAction.text ? `，附言：「${userAction.text}」` : ''}。请直接观察附图画面内容，以角色真实口吻自然回应！`;
    } else if (userAction.kind === 'file') {
        const body = userAction.fileText
            ? `\n--- 文件真实内容（${userAction.fileName}）---\n${userAction.fileText.slice(0, 8000)}\n--- 文件结束 ---`
            : '（该文件为非纯文本二进制格式，暂只能看到文件名与大小）';
        actionDesc = `用户刚刚发来一个文件「${userAction.fileName || '附件'}」（${userAction.fileSize || ''}）${userAction.text ? `，附言：「${userAction.text}」` : ''}。${body}\n请结合文件内容以角色真实口吻回应。`;
    } else if (userAction.kind === 'transfer') {
        actionDesc = `用户刚刚给你发了一笔微信转账：金额 ${st.wallet.currency}${userAction.amount}，备注「${userAction.text || '转账'}」。请决定 accept（收下）或 reject（退回）并回复。`;
    } else {
        actionDesc = `用户刚刚发来微信消息：「${userAction.text}」`;
    }

    const sys = [
        `你现在完全代入角色「${contact.name}」，正在用手机微信和「${userName}」聊天。`,
        '核心要求：',
        '1. 严禁客服腔、翻译腔或长篇小作文！真实微信聊天应短句拆成 1~4 条气泡连发。',
        '2. 结合好感与最近正楼剧情决定态度：冷战/极度生气时可选择 ignore（已读不回）或 block（拉黑）；正常回复用 reply。',
        '3. 如果角色口是心非或突然发了一句太露骨/害羞的话，可给其中一条加上 recall: true 并写 recallReplace（撤回后改口补发的词）。',
        availableMoods.length > 0 ? `4. 你拥有自己的情绪表情包（可选情绪：${availableMoods.join('、')}），兴致到位时可发一条 kind:"sticker" 并填 mood 与 caption；情绪饱满或不方便打字时也可发真实语音条 kind:"voice"（text 填语音正文）。` : '4. 情绪饱满或不方便打字时可发真实语音条 kind:"voice"（text 填语音正文）。',
        '严格输出单个 JSON 对象：',
        '{"behavior":"reply|ignore|block","transferDecision":"accept|reject|","affectionDelta":0,"messages":[{"kind":"text|voice|sticker","text":"消息或语音正文","mood":"","caption":"","recall":false,"recallReplace":""}]}',
    ].join('\n');

    const userPrompt = [
        buildCharacterPersonaBrief(contact),
        `\n【当前剧情时间】${st.worldTime.date} ${st.worldTime.weekday} ${st.worldTime.time}`,
        `\n【正楼最近剧情摘要】\n${getRecentStorySnippet() || '（暂无）'}`,
        `\n【近期微信记录】\n${history || '（首次微信聊天）'}`,
        `\n【本次触发】\n${actionDesc}`,
    ].join('\n');

    let raw;
    try {
        raw = await runLifeLinkAi({
            task: 'wechatChat',
            systemPrompt: sys,
            userPrompt,
            imageDataUrl: userAction.imageDataUrl || '',
            temperature: 0.85,
            maxTokens: 600,
            timeoutMs: 40000,
        });
    } catch (err) {
        if (userAction.imageDataUrl && /400|422|vision|image|multimodal/i.test(String(err?.message || ''))) {
            // 当前模型不支持视觉时自动降级纯文本，避免聊天卡死
            raw = await runLifeLinkAi({
                task: 'wechatChat',
                systemPrompt: sys,
                userPrompt: `${userPrompt}\n（系统提示：当前所选模型暂不支持视觉看图，请自然回应“图片这边有点糊/加载不出来”或接附言）`,
                temperature: 0.8,
                maxTokens: 450,
            });
        } else {
            throw err;
        }
    }
    const parsed = parseJsonLoose(raw);
    if (!parsed || typeof parsed !== 'object') {
        const clean = String(raw || '').trim().slice(0, 140);
        return { behavior: 'reply', transferDecision: '', affectionDelta: 0, messages: [{ kind: 'text', text: clean || '……' }] };
    }
    const msgs = Array.isArray(parsed.messages) ? parsed.messages.filter((m) => m && (m.text || m.kind === 'sticker')).slice(0, 4) : [];
    return {
        behavior: ['reply', 'ignore', 'block'].includes(parsed.behavior) ? parsed.behavior : 'reply',
        transferDecision: ['accept', 'reject'].includes(parsed.transferDecision) ? parsed.transferDecision : '',
        affectionDelta: Math.max(-10, Math.min(10, Number(parsed.affectionDelta) || 0)),
        messages: msgs.length > 0 ? msgs : [{ kind: 'text', text: '嗯。' }],
    };
}

export async function generateMomentPost(contact) {
    const st = getChatState();
    const raw = await runLifeLinkAi({
        task: 'moments',
        systemPrompt: `你代入「${contact.name}」发一条简短真实的微信朋友圈（15~65字），契合当前剧情与人设，严格输出 JSON：{"text":"朋友圈文案","mood":"1-4字心情"}`,
        userPrompt: `${buildCharacterPersonaBrief(contact)}\n当前剧情时间：${st.worldTime.date} ${st.worldTime.time}\n近况：\n${getRecentStorySnippet().slice(0, 600)}`,
        temperature: 0.85,
        maxTokens: 220,
    });
    const parsed = parseJsonLoose(raw);
    return {
        text: String(parsed?.text || raw || '今天天气不错。').trim().slice(0, 160),
        mood: String(parsed?.mood || '日常').trim().slice(0, 10),
    };
}

export async function generateMomentComment(contact, momentText, userComment) {
    const raw = await runLifeLinkAi({
        task: 'moments',
        systemPrompt: `你代入「${contact.name}」回复用户在你朋友圈下的评论，口吻像真人发微信评论一样简短自然（5~40字），直接输出回复正文。`,
        userPrompt: `${buildCharacterPersonaBrief(contact)}\n你发的朋友圈：「${momentText}」\n用户评论：「${userComment}」`,
        temperature: 0.8,
        maxTokens: 120,
    });
    return String(raw || '').trim().replace(/^["「]|["」]$/g, '').slice(0, 90) || '哈哈';
}
