/**
 * ST-LifeLink · 高保真微信 AI 交互引擎（全接入开放提示词 prompts.js）
 */

import { getSTContext, normalizeName, parseJsonLoose } from './utils.js';
import { getChatState } from './storage.js';
import { runLifeLinkAi } from './ai-router.js';
import { getBridgeCharacterAvatars } from './bridge-client.js';
import { extractVoiceSamplesForCharacter } from './story-sync.js';
import { renderPromptMessages } from './prompts.js';
import { userPresenceOf, QQ_PRESENCE_MODES, visibleUserPresenceForPeers, setQqCharPresenceFromAi } from './qq-presence.js';

// 撤回 peek 文本推导：originalText 优先，缺失时按消息形态兜底（位置卡 / 表情包 / 文本），覆盖存量数据
export function recalledPeekOf(m) {
    if (!m) return '';
    if (m.originalText) return m.originalText;
    if (m.loc?.name) return `[位置:${m.loc.name}]`;
    if (m.sticker) return `[表情:${m.sticker.caption || m.sticker.mood || '表情'}]`;
    return m.text || '';
}

/** 按角色隔离的私下往来摘要（仅摘要 + 动作结果，不进原文，用户不可见） */
export function buildPeerCharacterContext(st, characterName) {
    const list = (st?.peerChats || []).filter((r) => (r.participants || []).includes(characterName)).slice(-2);
    if (!list.length) return '';
    const lines = list.map((r) => {
        const others = (r.participants || []).filter((n) => n !== characterName).join('、');
        const act = r.action ? `；已做：${r.action}` : '';
        const sum = r.summary ? `：${String(r.summary).slice(0, 60)}` : '';
        return `你与${others}私下有过往来${sum}${act}`;
    });
    return `【仅你知，用户不可见】${lines.join('；')}。可据此调整态度或含糊暗示，严禁复述具体对话内容或提及「私聊记录」；用户问起只能否认或含糊带过。`;
}

export function buildCharacterPersonaBrief(contact) {
    const ctx = getSTContext();
    const st = getChatState();
    const norm = contact.norm || normalizeName(contact.name);
    const parts = [`角色姓名：${contact.name}`];
    if (contact.relation) parts.push(`与用户关系：${contact.relation}`);
    parts.push(`当前好感度：${contact.affection ?? 50}/100`);

    if (ctx && Array.isArray(ctx.characters)) {
        const ch = ctx.characters[ctx.characterId];
        if (ch && normalizeName(ch.name || ctx.name2 || '') === norm) {
            const desc = String(ch.description || ch.data?.description || '').trim();
            const pers = String(ch.personality || ch.data?.personality || '').trim();
            if (desc) parts.push(`角色卡设定：${desc.slice(0, 12000)}`);
            if (pers) parts.push(`性格特征：${pers.slice(0, 4000)}`);
        }
    }
    const mem = st.memoryBook?.[norm];
    if (mem) {
        const mLines = [mem.identity && `身份：${mem.identity}`, mem.appearance && `外貌：${mem.appearance}`, mem.personality && `性格：${mem.personality}`, mem.relationship && `关系：${mem.relationship}`].filter(Boolean);
        if (mLines.length > 0) parts.push(`记忆档案：\n${mLines.join('；')}`);
    }
    if (contact.note) parts.push(`通讯录备注：${contact.note.slice(0, 4000)}`);
    const peerCtx = buildPeerCharacterContext(st, contact.name);
    if (peerCtx) parts.push(peerCtx);
    const voices = extractVoiceSamplesForCharacter(contact.name, 6);
    if (voices.length > 0) {
        parts.push(`正文原声语感示例（严格延续口癖与标点）：\n${voices.map((v) => `「${v}」`).join('\n')}`);
    }
    return parts.join('\n');
}

function getRecentStorySnippet() {
    const ctx = getSTContext();
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    return chat.slice(-6).map((m) => `${m.name || '旁白'}：${String(m.mes || '').replace(/\s+/g, ' ').slice(0, 2000)}`).join('\n').slice(0, 12000);
}

export async function generateWeChatReply(contact, userAction) {
    const st = getChatState();
    const ctx = getSTContext();
    const userName = ctx?.name1 || '用户';
    const norm = contact.norm || normalizeName(contact.name);
    const history = (st.chats[norm] || []).slice(-16).map((m) => {
        const who = m.sender === 'user' ? userName : contact.name;
        if (m.kind === 'sticker' && m.sticker) return `${who}：[表情包·来源:${m.sticker.originCharacter || who}·情绪:${m.sticker.mood || ''}·配字:${m.sticker.caption || ''}]`;
        if (m.kind === 'transfer') return `${who}：[转账 ${st.wallet.currency}${m.amount} · ${m.transferStatus || '待收'}]`;
        if (m.kind === 'share_card' && m.card) return `${who}：[分享${m.card.sourceLabel}「${m.card.title}」${m.card.price ? ` ${st.wallet.currency}${m.card.price}` : ''}]${m.card.note ? ` ${m.card.note}` : ''}`;
        if (m.kind === 'pay_request' && m.card) return `${who}：[请代付「${m.card.title}」${st.wallet.currency}${m.card.price} · ${m.card.payStatus === 'paid' ? '已代付' : (m.card.payStatus === 'refused' ? '未代付' : '待付款')}]`;
        if (m.kind === 'image') return `${who}：[发送图片${m.text ? `：${m.text}` : ''}]`;
        if (m.kind === 'file') return `${who}：[发送文件：${m.file?.name || '附件'}]`;
        if (m.kind === 'voice') return `${who}：[语音条] ${m.text}`;
        if (m.kind === 'location' && m.loc) return `${who}：[位置「${m.loc.name || '未知地点'}」${m.loc.note ? ` · ${m.loc.note}` : ''}]`;
        if (m.kind === 'recalled') return `${who}：[已撤回一条消息]`;
        return `${who}：${m.text}`;
    }).join('\n');

    const avInfo = getBridgeCharacterAvatars(contact.name, 'character');
    const availableMoods = (avInfo.moodAvatars || []).map((x) => x.moodName).filter(Boolean).join('、') || '自然';

    let actionDesc = '';
    if (userAction.kind === 'sticker' && userAction.sticker) {
        const orig = userAction.sticker.originCharacter || userName;
        const isOther = normalizeName(orig) !== norm && normalizeName(orig) !== normalizeName(userName);
        actionDesc = `用户发来表情包：人物「${orig}」，情绪「${userAction.sticker.mood || '表情'}」，配字「${userAction.sticker.caption || ''}」。${isOther ? `注意：这是用户收藏自「${orig}」的表情包，可结合人设吐槽或吃醋！` : ''}`;
    } else if (userAction.kind === 'image') {
        actionDesc = `用户发来真实照片/截图（${userAction.fileName || '图片.jpg'}）${userAction.text ? `，附言：「${userAction.text}」` : ''}，请直接观察附图回应。`;
    } else if (userAction.kind === 'file') {
        const body = userAction.fileText ? `\n--- 文件内容（${userAction.fileName}）---\n${userAction.fileText.slice(0, 35000)}\n--- 结束 ---` : '（二进制文件，仅见文件名与体积）';
        actionDesc = `用户发来文件「${userAction.fileName || '附件'}」（${userAction.fileSize || ''}）${userAction.text ? `，附言：「${userAction.text}」` : ''}。${body}`;
    } else if (userAction.kind === 'transfer') {
        actionDesc = `用户发来微信转账 ${st.wallet.currency}${userAction.amount}，备注「${userAction.text || '转账'}」，请决定 accept 或 reject 并回复。`;
    } else if (userAction.kind === 'pay_request' && userAction.card) {
        const c = userAction.card;
        actionDesc = `用户发来好友代付申请：${c.sourceLabel}「${c.title}」（${c.shop || '商家'}），金额 ${st.wallet.currency}${c.price}，简介「${c.desc || '无'}」${c.note ? `，附言「${c.note}」` : ''}。请结合你的人设、关系、好感度和价格真实决定是否帮 TA 付款：愿意代付请设 payForOrderDecision:"pay"，婉拒/逗对方自己买请设 payForOrderDecision:"refuse"，并在 messages 里自然回复。`;
    } else if (userAction.kind === 'share_card' && userAction.card) {
        const c = userAction.card;
        actionDesc = `用户转发了一条${c.sourceLabel}给你：「${c.title}」${c.price ? `（${st.wallet.currency}${c.price}）` : ''}${c.subtitle ? ` · ${c.subtitle}` : ''}${c.desc ? `，摘要：${c.desc}` : ''}${c.note ? `，附言：「${c.note}」` : ''}。请按你的人设自然点评回应。`;
    } else if (userAction.kind === 'location' && userAction.loc) {
        const l = userAction.loc;
        actionDesc = `用户分享了一个位置给你：「${l.name || '未知地点'}」${l.note ? `（备注：${l.note}）` : ''}。请按人设自然回应：想去可约时间，熟悉可点评，陌生可问在哪。`;
    } else {
        actionDesc = `用户发来微信消息：「${userAction.text}」`;
    }

    const baseMessages = renderPromptMessages('wechatChat', {
        char: contact.name,
        user: userName,
        persona: buildCharacterPersonaBrief(contact),
        time: `${st.worldTime.date} ${st.worldTime.weekday || ''} ${st.worldTime.time}`,
        story: getRecentStorySnippet() || '（暂无）',
        history: history || '（首次聊天）',
        action: actionDesc,
        moods: availableMoods,
        presence: (() => {
            const uv = visibleUserPresenceForPeers(st);
            return uv.actuallyInvisible
                ? '用户当前表面状态：不在线（不得表现出知道用户在隐身）'
                : `用户 QQ 状态：${uv.label}${uv.customText ? `（${uv.customText}）` : ''}`;
        })(),
    });

    const messages = userAction.imageDataUrl
        ? baseMessages.map((m, idx) => idx === baseMessages.length - 1
            ? { role: m.role, content: [{ type: 'text', text: m.content }, { type: 'image_url', image_url: { url: userAction.imageDataUrl } }] }
            : m)
        : baseMessages;

    let raw;
    try {
        raw = await runLifeLinkAi({ task: 'wechatChat', messages, temperature: 0.85, timeoutMs: 60000 });
    } catch (err) {
        if (userAction.imageDataUrl && /400|422|vision|image|multimodal/i.test(String(err?.message || ''))) {
            raw = await runLifeLinkAi({
                task: 'wechatChat',
                messages: [...baseMessages, { role: 'user', content: '（当前模型不支持视觉，请自然回应图片加载有点模糊）' }],
                temperature: 0.8,
            });
        } else throw err;
    }

    const parsed = parseJsonLoose(raw);
    if (!parsed || typeof parsed !== 'object') {
        const rawStr = String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        const looksLikeJson = /^\s*[{[]/.test(rawStr) || /"(?:behavior|messages|payForOrderDecision|transferDecision)"\s*:/.test(rawStr);
        if (looksLikeJson) {
            const pickField = (re) => (rawStr.match(re)?.[1] || '').trim();
            const beh = pickField(/"behavior"\s*:\s*"(reply|ignore|block)"/);
            const td = pickField(/"transferDecision"\s*:\s*"(accept|reject)"/);
            const pd = pickField(/"payForOrderDecision"\s*:\s*"(pay|refuse)"/);
            const rescued = [];
            for (const m of rawStr.matchAll(/"text"\s*:\s*"((?:\\.|[^"\\])*)"/g)) {
                const t = m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim();
                if (t) rescued.push({ kind: 'text', text: t.slice(0, 140) });
                if (rescued.length >= 4) break;
            }
            return {
                behavior: beh || 'reply',
                transferDecision: td,
                payForOrderDecision: pd,
                affectionDelta: 0,
                messages: rescued.length > 0 ? rescued : [{ kind: 'text', text: '嗯。' }],
            };
        }
        return { behavior: 'reply', transferDecision: '', payForOrderDecision: '', affectionDelta: 0, messages: [{ kind: 'text', text: rawStr.slice(0, 140) || '……' }] };
    }
    if (parsed.presence && parsed.presence.mode) setQqCharPresenceFromAi(st, contact.name, parsed.presence);
    const msgs = Array.isArray(parsed.messages) ? parsed.messages.filter((m) => m && (m.text || m.kind === 'sticker' || (m.kind === 'location' && m.loc?.name)))
        .map((m) => m.kind === 'location' && m.loc?.name
            ? { kind: 'location', loc: { placeId: '', name: String(m.loc.name).trim().slice(0, 40), note: String(m.loc.note || '').trim().slice(0, 80) } }
            : m)
        .slice(0, 4) : [];
    return {
        behavior: ['reply', 'ignore', 'block'].includes(parsed.behavior) ? parsed.behavior : 'reply',
        transferDecision: ['accept', 'reject'].includes(parsed.transferDecision) ? parsed.transferDecision : '',
        payForOrderDecision: ['pay', 'refuse'].includes(parsed.payForOrderDecision) ? parsed.payForOrderDecision : '',
        affectionDelta: Math.max(-10, Math.min(10, Number(parsed.affectionDelta) || 0)),
        messages: msgs.length > 0 ? msgs : [{ kind: 'text', text: '嗯。' }],
    };
}

export async function generateMomentPost(contact, task = 'moments') {
    const st = getChatState();
    const messages = renderPromptMessages(task, {
        char: contact.name,
        persona: buildCharacterPersonaBrief(contact),
        time: `${st.worldTime.date} ${st.worldTime.time}`,
        story: getRecentStorySnippet().slice(0, 6000) || '（日常）',
    });
    const raw = await runLifeLinkAi({ task, messages, temperature: 0.85 });
    const parsed = parseJsonLoose(raw);
    return {
        text: String(parsed?.text || raw || '今天天气不错。').trim().slice(0, 160),
        mood: String(parsed?.mood || '日常').trim().slice(0, 10),
        imagePrompt: String(parsed?.imagePrompt || '').trim().slice(0, 180),
    };
}

export async function generateMomentComment(contact, momentText, userComment) {
    const messages = renderPromptMessages('momentComment', {
        char: contact.name,
        persona: buildCharacterPersonaBrief(contact),
        post: momentText,
        comment: userComment,
    });
    const raw = await runLifeLinkAi({ task: 'moments', messages, temperature: 0.8 });
    return String(raw || '').trim().replace(/^["「]|["」]$/g, '').slice(0, 90) || '哈哈';
}
