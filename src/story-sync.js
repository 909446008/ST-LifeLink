/**
 * ST-LifeLink · 正楼双向记忆引擎（D34 / D36 / D37 改造后的门面）
 * - 既有导出保持不变，内部改走串行同步队列（sync-queue.js）
 * - 注入块 / 注入同步 / 注入快照标记在 sync-inject.js
 * - 正文原声切片仍在此提供
 */

import { getSTContext, normalizeName } from './utils.js';
import { getSettings } from './settings.js';
import { getActiveChatId } from './utils.js';
import { buildStoryInjectionBlock, syncPromptInjectionToST, markPendingEventsSynced, captureInjectionSnapshot, markInjectedEventsSynced } from './sync-inject.js';
import { requestScanNow } from './sync-queue.js';

export { buildStoryInjectionBlock, syncPromptInjectionToST, markPendingEventsSynced, captureInjectionSnapshot, markInjectedEventsSynced };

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
 * 反向扫描指定正楼（默认由队列推导待办），走新串行队列；保留旧调用签名与返回结构
 */
export async function scanStoryFloorAndSync({ floorIndex = null, onNotify = null } = {}) {
    if (!getSettings().enabled) return { skipped: true };
    const ctx = getSTContext();
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    if (chat.length === 0) return { skipped: true };
    const res = await requestScanNow({
        chatId: getActiveChatId(),
        floorIndex: floorIndex === null || floorIndex === undefined ? null : Number(floorIndex),
        onNotify,
    });
    if (!res || res.skipped) return { skipped: true, ...(res && res.dropped ? { dropped: true } : {}) };
    return res;
}
