/**
 * ST-LifeLink · QQ 火花（从现有 chats 按剧情日派生，零新增存储）
 * 连续 3 个剧情日双向消息点亮；断 1 天变暗，断 2 天熄灭。
 */

import { normalizeName } from './utils.js';
import { addDays } from './world-clock.js';

/** 返回 { level:'lit'|'dim'|'off', days, lastDate } */
export function computeQqSpark(st, normOrName) {
    const norm = normalizeName(normOrName);
    const today = String(st?.worldTime?.date || '').slice(0, 10);
    const msgs = st?.chats?.[norm];
    if (!today || !Array.isArray(msgs) || !msgs.length) return { level: 'off', days: 0, lastDate: '' };

    const byDate = new Map();
    for (const m of msgs) {
        if (!m || m.sender === 'system' || m.kind === 'recalled') continue;
        const d = String(m.date || today).slice(0, 10);
        if (!d) continue;
        if (!byDate.has(d)) byDate.set(d, { user: false, npc: false });
        const slot = byDate.get(d);
        if (m.sender === 'user') slot.user = true;
        else if (m.sender === 'npc') slot.npc = true;
    }
    const active = [...byDate.entries()].filter(([, v]) => v.user && v.npc).map(([d]) => d).sort();
    if (!active.length) return { level: 'off', days: 0, lastDate: '' };

    const lastDate = active[active.length - 1];
    const dayBefore = addDays(today, -1);
    const twoBefore = addDays(today, -2);
    // 断两天及以上直接熄灭
    if (lastDate !== today && lastDate !== dayBefore && lastDate !== twoBefore) {
        return { level: 'off', days: 0, lastDate };
    }
    // 从最近活跃日往前数连续双向天数
    let cursor = lastDate;
    let days = 0;
    while (byDate.get(cursor)?.user && byDate.get(cursor)?.npc) {
        days++;
        cursor = addDays(cursor, -1);
    }
    if (days < 2) return { level: 'off', days, lastDate };
    if (lastDate === twoBefore) return { level: 'off', days, lastDate }; // 断两天
    if (lastDate === dayBefore) return { level: 'dim', days, lastDate }; // 断一天变暗
    return { level: days >= 3 ? 'lit' : 'dim', days, lastDate };
}

export const QQ_SPARK_LABEL = Object.freeze({ lit: '火花', dim: '火花渐暗', off: '' });
