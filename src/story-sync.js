/**
 * ST-LifeLink · 全双工正楼双向记忆引擎
 * 1) 正向（小手机 -> 正楼）：将未同步的微信/转账/背包/备忘录/MVU 变动压缩为隐藏提示词注入下一楼
 * 2) 反向（正楼 -> 小手机）：单次轻量模型提取当前楼层动作、时间、联系人、物品、待办与人物档案
 * 3) 回传 BubbleSkin：将增量人物外貌/性格/关系单向推送给 ST-BubbleSkin 会话角色信息
 * 4) 正文原声切片：直接提取角色最近 5–8 句原声台词，锁死微信秒回文风
 */

import { getSTContext, normalizeName, parseJsonLoose, uid } from './utils.js';
import { getSettings } from './settings.js';
import {
    getChatState,
    saveChatState,
    upsertContact,
    appendChatMessage,
    upsertBackpackItem,
} from './storage.js';
import { runLifeLinkAi } from './ai-router.js';
import { pushCharacterInfoToBubbleSkin } from './bridge-client.js';
import { syncFromMvuToLifeLink } from './mvu-sync.js';

const PROMPT_KEY = 'st_lifelink_sync';
let scanningFloor = false;

/**
 * 从正楼最近 25 层提取目标角色的最近 6 句原声对白/心声（锁死口癖与语感）
 */
export function extractVoiceSamplesForCharacter(name, limit = 6) {
    const ctx = getSTContext();
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    const target = String(name || '').trim();
    const norm = normalizeName(target);
    if (!target || chat.length === 0) return [];
    const samples = [];
    const reBubble = /\[\[BUBBLE\|([^\]]+)\]\]\s*([\s\S]*?)\[\[END\]\]/g;
    const reCjk = /[【\[<](?:对话|对白|心声)\|([^|】\]>]+)\|([^】\]>]+)[】\]>]/g;

    for (let i = chat.length - 1; i >= Math.max(0, chat.length - 26) && samples.length < limit; i--) {
        const text = String(chat[i]?.mes || '');
        if (!text || !text.includes(target)) continue;
        let m;
        reBubble.lastIndex = 0;
        while ((m = reBubble.exec(text)) !== null && samples.length < limit) {
            if (normalizeName(m[1]).includes(norm)) {
                const line = m[2].trim().slice(0, 110);
                if (line) samples.push(line);
            }
        }
        reCjk.lastIndex = 0;
        while ((m = reCjk.exec(text)) !== null && samples.length < limit) {
            if (normalizeName(m[1]) === norm) {
                const parts = m[2].split('|');
                const line = parts[parts.length - 1].trim().slice(0, 110);
                if (line) samples.push(line);
            }
        }
        if (samples.length === 0 && normalizeName(chat[i]?.name || '') === norm) {
            const q = text.match(/[“「]([^”」]{4,90})[”」]/);
            if (q) samples.push(q[1].trim());
        }
    }
    return samples.slice(0, limit);
}

/**
 * 构建要注入下一楼正楼的隐藏同步块（含小手机近况 + 软回写 MVU/状态栏指令）
 */
export function buildStoryInjectionBlock(chatId = '') {
    const s = getSettings();
    if (!s.enabled || !s.autoInjectToStory) return '';
    const st = getChatState(chatId);
    const unsynced = (st.pendingEvents || []).filter((e) => !e.synced);
    if (unsynced.length === 0) return '';

    const lines = unsynced.slice(-12).map((e) => `- ${e.summary}`);
    const mvuHints = unsynced.map((e) => e.mvuHint).filter(Boolean);
    const blocks = [
        '<lifelink_phone_sync>',
        '以下为用户在正楼间隙通过个人手机刚发生的真实事件，下一楼叙事与角色应自然知晓并衔接（勿生硬复述系统格式）：',
        ...lines,
    ];
    if (mvuHints.length > 0) {
        blocks.push('状态栏/MVU同步要求（请按你原有的状态栏或变量更新规则同步以下变动）：');
        mvuHints.slice(-6).forEach((h) => blocks.push(`- ${h}`));
    }
    blocks.push('</lifelink_phone_sync>');
    return blocks.join('\n');
}

export function syncPromptInjectionToST(chatId = '') {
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

export function markPendingEventsSynced(chatId = '') {
    const st = getChatState(chatId);
    let count = 0;
    for (const ev of st.pendingEvents || []) {
        if (!ev.synced) { ev.synced = true; count++; }
    }
    if (count > 0) {
        saveChatState();
        syncPromptInjectionToST(chatId);
    }
    return count;
}

/**
 * 反向扫描指定正楼（默认最新一楼），单次轻量调用提取全量增量并回传 BubbleSkin
 */
export async function scanStoryFloorAndSync({ floorIndex = null, onNotify = null } = {}) {
    if (scanningFloor) return { skipped: true };
    const ctx = getSTContext();
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    if (chat.length === 0) return { skipped: true };

    const idx = floorIndex === null ? chat.length - 1 : floorIndex;
    const msg = chat[idx];
    if (!msg || !msg.mes || String(msg.mes).trim().length < 8) return { skipped: true };

    const st = getChatState();
    if (floorIndex === null && st.lastScannedFloor >= idx) return { skipped: true };

    // 先顺手同步一次 MVU 结构化变量（零模型成本）
    syncFromMvuToLifeLink();

    scanningFloor = true;
    try {
        const userName = ctx?.name1 || '用户';
        const sys = [
            '你是剧情手机状态同步引擎。请阅读单楼剧情文本，只提取实际发生的增量事件，严格输出一个 JSON 对象，不要解释。',
            '字段定义（无变化留空数组或 null）：',
            '{',
            '  "worldTime": { "date": "YYYY-MM-DD或第N天", "weekday": "周几", "time": "HH:MM" } | null,',
            '  "contacts": [{ "name": "角色名", "relation": "关系", "gender": "male|female|unknown", "action": "friend_request|friend|discovered", "affectionDelta": 0 }],',
            '  "messages": [{ "peer": "对方姓名", "sender": "user|npc", "text": "正文提到的手机消息", "amount": 0 }],',
            '  "notes": [{ "title": "标题", "content": "内容", "isTodo": true }],',
            '  "calendar": [{ "date": "日期", "time": "时段", "title": "约定事项", "relatedName": "相关人" }],',
            '  "backpack": [{ "name": "物品名", "qtyDelta": 1, "desc": "简述", "estimatedPrice": 50 }],',
            '  "charUpdates": [{ "name": "角色名", "identity": "", "appearance": "", "outfit": "", "personality": "", "relationship": "", "gender": "male|female|unknown" }]',
            '}',
            '只记录正文明确出现的内容，禁止凭空编造。',
        ].join('\n');

        const raw = await runLifeLinkAi({
            task: 'storyScan',
            systemPrompt: sys,
            userPrompt: `当前用户：${userName}\n当前剧情时钟：${st.worldTime.date} ${st.worldTime.time}\n货币单位：${st.wallet.currency}\n\n【本楼正文】\n${String(msg.mes).slice(0, 2600)}`,
            temperature: 0.15,
            maxTokens: 750,
            timeoutMs: 32000,
        });
        const data = parseJsonLoose(raw);
        if (!data || typeof data !== 'object') return { parsed: false };

        let applied = 0;
        if (data.worldTime && (data.worldTime.date || data.worldTime.time)) {
            if (data.worldTime.date) st.worldTime.date = String(data.worldTime.date);
            if (data.worldTime.weekday) st.worldTime.weekday = String(data.worldTime.weekday);
            if (data.worldTime.time) st.worldTime.time = String(data.worldTime.time);
            applied++;
        }

        for (const c of (Array.isArray(data.contacts) ? data.contacts : [])) {
            if (!c?.name) continue;
            const exist = st.contacts.find((x) => x.norm === normalizeName(c.name));
            const nextStatus = c.action === 'friend_request' ? 'pending' : (c.action === 'friend' ? 'friend' : (exist?.status || 'discovered'));
            const nextAff = Math.max(0, Math.min(100, (exist?.affection ?? 50) + (Number(c.affectionDelta) || 0)));
            upsertContact({ name: c.name, relation: c.relation || undefined, gender: c.gender || undefined, status: nextStatus, affection: nextAff });
            if (c.action === 'friend_request' && onNotify) {
                onNotify({ title: '新的好友申请', body: `${c.name} 请求添加你为微信好友`, app: 'contacts' });
            }
            applied++;
        }

        for (const m of (Array.isArray(data.messages) ? data.messages : [])) {
            if (!m?.peer || !m?.text) continue;
            upsertContact({ name: m.peer, status: 'friend' });
            appendChatMessage(m.peer, {
                sender: m.sender === 'user' ? 'user' : 'npc',
                kind: Number(m.amount) > 0 ? 'transfer' : 'text',
                text: m.text,
                amount: Number(m.amount) || 0,
                transferStatus: Number(m.amount) > 0 ? 'accepted' : '',
                unread: m.sender !== 'user',
            });
            if (m.sender !== 'user' && onNotify) {
                onNotify({ title: m.peer, body: m.text.slice(0, 42), app: 'wechat', peerNorm: normalizeName(m.peer) });
            }
            applied++;
        }

        for (const n of (Array.isArray(data.notes) ? data.notes : [])) {
            if (!n?.title && !n?.content) continue;
            st.notes.unshift({ id: uid('nt'), title: String(n.title || '剧情备忘'), content: String(n.content || ''), isTodo: Boolean(n.isTodo), done: false, updatedAt: Date.now(), source: 'story' });
            applied++;
        }

        for (const ev of (Array.isArray(data.calendar) ? data.calendar : [])) {
            if (!ev?.title) continue;
            st.calendar.unshift({ id: uid('cal'), date: String(ev.date || st.worldTime.date), time: String(ev.time || ''), title: String(ev.title), note: '', relatedName: String(ev.relatedName || ''), done: false, source: 'story' });
            applied++;
        }

        for (const it of (Array.isArray(data.backpack) ? data.backpack : [])) {
            if (!it?.name) continue;
            upsertBackpackItem({ name: it.name, qtyDelta: Number(it.qtyDelta) || 1, desc: it.desc || '', estimatedPrice: Number(it.estimatedPrice) || 0, source: 'story' });
            applied++;
        }

        const allowPush = getSettings().autoSyncToBubbleSkin !== false;
        for (const u of (Array.isArray(data.charUpdates) ? data.charUpdates : [])) {
            if (!u?.name) continue;
            const norm = normalizeName(u.name);
            const prev = st.memoryBook[norm] || { name: u.name };
            const merged = {
                ...prev,
                name: u.name,
                identity: u.identity || prev.identity || '',
                appearance: u.appearance || prev.appearance || '',
                outfit: u.outfit || prev.outfit || '',
                personality: u.personality || prev.personality || '',
                relationship: u.relationship || prev.relationship || '',
                gender: (u.gender === 'male' || u.gender === 'female') ? u.gender : (prev.gender || ''),
                updatedAt: Date.now(),
            };
            st.memoryBook[norm] = merged;
            if (allowPush) pushCharacterInfoToBubbleSkin(u.name, merged);
            applied++;
        }

        st.lastScannedFloor = Math.max(st.lastScannedFloor, idx);
        saveChatState();
        return { parsed: true, applied };
    } finally {
        scanningFloor = false;
    }
}
