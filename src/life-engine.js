/**
 * ST-LifeLink · 资产推演、随机委托任务与主动生态执行引擎
 */

import { getSTContext, parseJsonLoose, uid, normalizeName } from './utils.js';
import { formatWorldMoney } from './world-profile-session.js';
import { getSettings } from './settings.js';
import {
    getChatState,
    saveChatState,
    adjustWallet,
    upsertBackpackItem,
    appendChatMessage,
    recordPendingStoryEvent,
} from './storage.js';
import { runLifeLinkAi } from './ai-router.js';
import { renderPromptMessages } from './prompts.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { generateMomentPost } from './wechat-engine.js';
import { generateTiebaFeed, generateDouyinFeed } from './community-engine.js';
import { runProactiveCommerceEvent } from './commerce-engine.js';

export function buildWorldContextSnippet() {
    const ctx = getSTContext();
    const ch = ctx?.characters?.[ctx?.characterId];
    const recent = (ctx?.chat || []).slice(-6).map((m) => `${m.name || '旁白'}：${String(m.mes || '').slice(0, 2000)}`).join('\n');
    return [
        ch?.name ? `主角/角色：${ch.name}` : '',
        ch?.description ? `设定：${String(ch.description).slice(0, 6000)}` : '',
        ch?.scenario ? `场景：${String(ch.scenario).slice(0, 3000)}` : '',
        recent ? `近期正文：\n${recent}` : '',
    ].filter(Boolean).join('\n').slice(0, 35000);
}

export async function rollInitialWalletBalance() {
    const st = getChatState();
    const ctx = getSTContext();
    const userName = ctx?.name1 || '我';
    const messages = renderPromptMessages('walletInit', {
        user: userName,
        currency: st.wallet.currency || getSettings().defaultCurrency || '¥',
        context: buildWorldContextSnippet() || '现代都市日常生活',
    });
    const raw = await runLifeLinkAi({ task: 'questGen', messages, temperature: 0.9 });
    const parsed = parseJsonLoose(raw) || {};
    const bal = Math.max(0, Math.round((Number(parsed.balance) || Math.floor(180 + Math.random() * 1600)) * 100) / 100);
    const cur = String(parsed.currency || st.wallet.currency || '¥').trim().slice(0, 6) || '¥';
    const reason = String(parsed.reason || 'AI 依据世界观推演的初始资金').trim().slice(0, 48);

    st.wallet.currency = cur;
    st.wallet.balance = bal;
    st.wallet.initialized = true;
    st.wallet.originNote = reason;
    st.wallet.ledger.unshift({
        id: uid('tx'),
        delta: bal,
        balanceAfter: bal,
        reason: `初始资金 · ${reason}`,
        peer: '',
        time: `${st.worldTime.date} ${st.worldTime.time}`,
        source: 'init',
    });
    if (st.wallet.ledger.length > 120) st.wallet.ledger = st.wallet.ledger.slice(0, 120);
    recordPendingStoryEvent(`确认了当前随身可用资金（${reason}）`, {
        type: 'wallet',
        tier: 'core',
        mvuHint: '',
    });
    saveChatState();
    syncPromptInjectionToST();
    return { currency: cur, balance: bal, reason };
}

export async function generateQuest({ replaceId = '' } = {}) {
    const st = getChatState();
    const ctx = getSTContext();
    const userName = ctx?.name1 || '我';
    const contacts = st.contacts.filter((c) => c.status === 'friend').map((c) => `${c.name}(${c.relation || '熟人'},好感${c.affection})`).join('、') || '暂无';
    const messages = renderPromptMessages('questGen', {
        user: userName,
        time: `${st.worldTime.date} ${st.worldTime.time}`,
        currency: st.wallet.currency || '¥',
        contacts,
        context: buildWorldContextSnippet() || '日常生活情境',
    });
    const raw = await runLifeLinkAi({ task: 'questGen', messages, temperature: 0.92 });
    const p = parseJsonLoose(raw) || {};
    const q = {
        id: uid('qst'),
        title: String(p.title || '完成今日生活小委托').trim().slice(0, 32),
        desc: String(p.desc || '结合当前境况主动推进一件小事。').trim().slice(0, 120),
        targetApp: ['wechat', 'tieba', 'douyin', 'wallet', 'taobao', 'xianyu', 'calendar'].includes(p.targetApp) ? p.targetApp : 'general',
        rewardMoney: Math.max(0, Math.round(Number(p.rewardMoney) || 0)),
        rewardItem: p.rewardItem?.name ? { name: String(p.rewardItem.name).trim(), desc: String(p.rewardItem.desc || '').trim(), price: Math.max(0, Number(p.rewardItem.price) || 0) } : null,
        rewardAffectionPeer: String(p.rewardAffectionPeer || '').trim(),
        rewardAffectionDelta: Math.max(-20, Math.min(20, Number(p.rewardAffectionDelta) || 0)),
        status: 'active',
        createdAt: Date.now(),
    };
    if (!q.rewardMoney && !q.rewardItem && !q.rewardAffectionDelta) q.rewardMoney = 120;

    if (replaceId) {
        const idx = st.quests.findIndex((x) => x.id === replaceId);
        if (idx >= 0) st.quests.splice(idx, 1, q);
        else st.quests.unshift(q);
    } else {
        st.quests.unshift(q);
    }
    if (st.quests.length > 24) st.quests = st.quests.slice(0, 24);
    saveChatState();
    return q;
}

export function completeQuest(questId) {
    const st = getChatState();
    const q = st.quests.find((x) => x.id === questId && x.status === 'active');
    if (!q) return null;
    q.status = 'done';
    const rewards = []; // 用户可见 toast 用画像币
    const storyRewards = []; // 注入面不露金额
    const hints = [];
    if (q.rewardMoney > 0) {
        adjustWallet(q.rewardMoney, `委托奖励 · ${q.title}`, { source: 'quest' });
        rewards.push(formatWorldMoney(q.rewardMoney, st.wallet.currency));
        storyRewards.push('金钱奖励');
    }
    if (q.rewardItem?.name) {
        upsertBackpackItem({ name: q.rewardItem.name, qtyDelta: 1, desc: q.rewardItem.desc, estimatedPrice: q.rewardItem.price, source: 'quest' });
        rewards.push(`物品「${q.rewardItem.name}」`);
        storyRewards.push(`物品「${q.rewardItem.name}」`);
        hints.push(`背包新增物品「${q.rewardItem.name}」`);
    }
    if (q.rewardAffectionPeer && q.rewardAffectionDelta) {
        const c = st.contacts.find((x) => normalizeName(x.name) === normalizeName(q.rewardAffectionPeer));
        if (c) c.affection = Math.max(-100, Math.min(100, (Number(c.affection) || 50) + q.rewardAffectionDelta));
        rewards.push(`${q.rewardAffectionPeer}好感${q.rewardAffectionDelta > 0 ? '+' : ''}${q.rewardAffectionDelta}`);
        storyRewards.push(`${q.rewardAffectionPeer}好感${q.rewardAffectionDelta > 0 ? '+' : ''}${q.rewardAffectionDelta}`);
    }
    recordPendingStoryEvent(`完成了委托「${q.title}」，获得${storyRewards.join('、') || '经验'}`, {
        type: 'quest',
        tier: 'core',
        mvuHint: hints.join('；'),
    });
    saveChatState();
    syncPromptInjectionToST();
    return { quest: q, rewards };
}

export function abandonQuest(questId) {
    const st = getChatState();
    const q = st.quests.find((x) => x.id === questId && x.status === 'active');
    if (!q) return false;
    q.status = 'abandoned';
    saveChatState();
    return true;
}

export async function runProactiveAppAction(appKey) {
    const st = getChatState();
    const ctx = getSTContext();
    const userName = ctx?.name1 || '我';
    const friends = st.contacts.filter((c) => c.status === 'friend');

    if (appKey === 'wechat' && friends.length > 0) {
        const peer = friends[Math.floor(Math.random() * friends.length)];
        const hist = (st.chats[peer.norm] || []).slice(-6).map((m) => `${m.sender === 'user' ? userName : peer.name}：${m.text}`).join('\n') || '无';
        const messages = renderPromptMessages('proactivePush', {
            char: peer.name,
            user: userName,
            persona: `${peer.name}（${peer.relation || '熟人'}，好感${peer.affection}）`,
            time: `${st.worldTime.date} ${st.worldTime.time}`,
            story: buildWorldContextSnippet(),
            history: hist,
        });
        const raw = await runLifeLinkAi({ task: 'proactivePush', messages, temperature: 0.9 });
        const parsed = parseJsonLoose(raw);
        const list = Array.isArray(parsed?.messages) && parsed.messages.length > 0
            ? parsed.messages.slice(0, 2)
            : [{ kind: 'text', text: String(raw || '').trim().slice(0, 90) || '在忙吗？' }];
        for (const m of list) {
            appendChatMessage(peer.norm, { sender: 'npc', kind: 'text', text: String(m.text || '').trim(), unread: true });
        }
        const preview = String(list[0].text || '').slice(0, 40);
        recordPendingStoryEvent(`${peer.name}主动给你发了微信：「${preview}」`, { type: 'wechat', tier: 'core' });
        syncPromptInjectionToST();
        return { app: 'wechat', title: peer.name, body: preview, peerNorm: peer.norm };
    }
    if (appKey === 'quest') {
        const q = await generateQuest();
        return { app: 'quest', title: '新委托任务', body: `${q.title}（奖励 ${q.rewardMoney ? formatWorldMoney(q.rewardMoney, st.wallet.currency) : (q.rewardItem?.name || '好感')}）` };
    }
    if (appKey === 'moments' && friends.length > 0) {
        const peer = friends[Math.floor(Math.random() * friends.length)];
        const post = await generateMomentPost(peer);
        const item = {
            id: uid('mom'),
            author: peer.name,
            norm: peer.norm,
            text: post.text,
            mood: post.mood || '日常',
            imagePrompt: post.imagePrompt || '',
            imageRef: '',
            time: st.worldTime.time,
            likes: [],
            comments: [],
            createdAt: Date.now(),
        };
        st.moments.unshift(item);
        saveChatState();
        recordPendingStoryEvent(`${peer.name}发了新朋友圈：「${item.text.slice(0, 36)}」`, { type: 'moments', tier: 'ambient' });
        syncPromptInjectionToST();
        return { app: 'wechat', title: `${peer.name} 发了朋友圈`, body: item.text.slice(0, 40), subView: 'moments' };
    }
    if (appKey === 'community') {
        if (Math.random() < 0.5) {
            const posts = await generateTiebaFeed(st.tieba.activeBar);
            posts.forEach((p) => st.tieba.posts.unshift(p));
            saveChatState();
            const top = posts[0];
            if (top) {
                recordPendingStoryEvent(`贴吧「${st.tieba.activeBar}」出现热帖：《${top.title}》`, { type: 'tieba', tier: 'ambient' });
                syncPromptInjectionToST();
                return { app: 'tieba', title: st.tieba.activeBar, body: top.title };
            }
        } else {
            const vids = await generateDouyinFeed();
            vids.forEach((v) => st.douyin.videos.unshift(v));
            saveChatState();
            const top = vids[0];
            if (top) {
                recordPendingStoryEvent(`抖音刷到热门视频：${top.author}《${top.title}》`, { type: 'douyin', tier: 'ambient' });
                syncPromptInjectionToST();
                return { app: 'douyin', title: `抖音 · ${top.author}`, body: top.title };
            }
        }
    }
    if (appKey === 'commerce') {
        return await runProactiveCommerceEvent();
    }
    return null;
}
