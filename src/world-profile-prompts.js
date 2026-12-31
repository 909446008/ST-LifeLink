/**
 * ST-LifeLink · L10 世界观画像提示词构造
 *
 * 只构造 system / user 提示词与输入截断告警，不调用模型、不读写 storage。
 * 总输入（system + user）默认不超过 WORLD_PROFILE_MAX_INPUT_CHARS = 12000 字符；
 * 超限时按 正文 → 世界书 → 角色卡 → 开场白 的顺序从尾部截断，并写入 warnings。
 */

import {
    APP_WHITELIST,
    APP_DEFAULT_LABELS,
    normalizeSourceWeights,
} from './world-profile.js';

export const WORLD_PROFILE_MAX_INPUT_CHARS = 12000;

const SOURCE_LABELS = { card: '角色卡', opening: '开场白', worldbook: '世界书', story: '已发生正文' };

const APP_LIST_TEXT = APP_WHITELIST.map((id) => `${id}（${APP_DEFAULT_LABELS[id]}）`).join(' / ');

export const WORLD_PROFILE_DEFAULT_SYSTEM_PROMPT = `你是 ST-LifeLink 的世界观画像提取器。只根据给定来源中可核实的信息，输出一个严格合法的 JSON 对象；不要输出解释、Markdown 代码块或任何多余文字。

规则：
1. 只提取来源中明确出现或可直接推出的设定；不得把尚未发生的剧情、角色计划、作者注释、未触发的世界书剧透当作既定事实。
2. 来源优先级：已发生正文与手动锁定 > 会话绑定的世界书 > 角色卡 > 首楼开场白。多源互相冲突时不要静默合并：域字段取权重最高来源的值，同时在 conflicts 中列出各来源候选。
3. 来源中没有依据的字段留空字符串、空数组或空对象，严禁编造。
4. evidence 记录每个域的依据：[{ "domain": "era|calendar|festivals|currency|priceAnchors|appSkin|glossary|titles|tone|delivery|places", "source": "card|opening|worldbook|story", "quote": "不超过 60 字的原文摘录" }]。
5. 输出 JSON 字段与类型：
   - era: string，genre: string，geography: string；
   - calendarSystem: { system: "gregorian"|"lunar"|"custom", eraName: string, yearOffset: number, months?: [{ name: string, days: number }], leap?: { rule: "none"|"everyN", n?: number }, weekdayNames?: string[] }；
   - festivals: [{ id: string, name: string, date: { month, day } | { gregorianMonth, gregorianDay } | { rule: "fixed", month, day }, type: "festival"|"anniversary", note?: string }]；
   - currencySystem: { base: string, denominations: [{ id: string, name: string, symbol?: string, rateToBase: number }], vouchers: [{ id: string, name: string, scope: string, notes: string, exchangeable: boolean }], source: "ai" }；
   - priceAnchors: { 键名: { label: string, amountBase: number } }（一碗面、一宿店等日常锚点，amountBase 用基准单位）；
   - appSkin: { appId: { displayLabel?: string, iconStyle?: string, visible?: boolean } }；
   - glossary: { 原词: 替换词 }（如 好友→故人、转账→汇票、红包→赏钱）；
   - titles: { user: string, char: string, others: string }；tone: string；
   - delivery: { mode: "instant"|"delayed", delayMinutes: number, note: string }；
   - places: [{ id: string, name: string, kind: string, x: number, y: number }]（x / y 为 0–1000 的示意坐标）；
   - evidence: 数组；conflicts: [{ field: string, candidates: [{ source: string, value: string }] }]。
6. appSkin 只允许以下 appId：${APP_LIST_TEXT}。settings 永远可见且不可改名，不要为 settings 输出 displayLabel 或 visible:false。
7. calendarSystem.system 为 custom 时必须给出可计算的 months（每月名称与天数，天数 1–99）与 leap（rule 为 everyN 时给出 n，纪年数值能被 n 整除的年份为闰年，在最后一个月末尾加 1 天）；无法确定时用 gregorian。农历 lunar 只标记 system，不要伪造农历换算。
8. 货币一律以基准单位 base 为准：denominations.rateToBase 表示 1 单位该面额等于多少 base（如 1 金 = 100 银则 rateToBase=100）；vouchers 是粮票 / 肉票等受限凭证，不参与主余额换算，exchangeable 表示能否兑换主货币。
9. 提示中给出的来源权重只用于冲突取舍参考，不得改变输出结构。`;

function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function intOr(v, fallback, min, max) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.trunc(n)));
}

function clipText(text, max, label, warnings) {
    const s = String(text ?? '');
    if (s.length <= max) return s;
    warnings.push(`${label}超过 ${max} 字符，已截断`);
    return s.slice(0, max) + '…';
}

function pickCardField(card, key) {
    if (!isPlainObject(card)) return '';
    const top = card[key];
    if (typeof top === 'string' && top.trim()) return top.trim();
    const data = isPlainObject(card.data) ? card.data : null;
    if (data && typeof data[key] === 'string' && data[key].trim()) return data[key].trim();
    return '';
}

function formatWeights(weights) {
    return Object.keys(SOURCE_LABELS)
        .map((k) => `${SOURCE_LABELS[k]} ${weights[k]}`)
        .join('、');
}

/**
 * 构造世界观画像提取提示词。
 * sources: { card, opening, worldbookEntries, worldbookText?, keywords?, storyText?, sourceWeights?, maxInputChars? }
 * 返回 { systemPrompt, userPrompt, warnings, maxInputChars, totalChars, truncated, used }
 */
export function buildWorldProfilePrompts({ sources } = {}) {
    const src = isPlainObject(sources) ? sources : {};
    const warnings = [];
    const maxInputChars = intOr(src.maxInputChars, WORLD_PROFILE_MAX_INPUT_CHARS, 1500, 60000);
    const weights = normalizeSourceWeights(src.sourceWeights);
    const systemPrompt = WORLD_PROFILE_DEFAULT_SYSTEM_PROMPT;

    // ---- 角色卡（字段截断版） ----
    const card = isPlainObject(src.card) ? src.card : null;
    const cardLines = [];
    const cardFields = [
        { key: 'name', label: '角色名', max: 60 },
        { key: 'description', label: '角色描述', max: 1800 },
        { key: 'personality', label: '性格', max: 500 },
        { key: 'scenario', label: '场景', max: 700 },
    ];
    for (const f of cardFields) {
        const val = pickCardField(card, f.key);
        if (!val) continue;
        cardLines.push(`${f.label}：${clipText(val, f.max, `角色卡「${f.label}」`, warnings)}`);
    }
    const cardContent = cardLines.join('\n');

    // ---- 选中的开场白 ----
    let openingContent = '';
    if (typeof src.opening === 'string') {
        openingContent = src.opening.trim();
    } else if (isPlainObject(src.opening)) {
        openingContent = String(src.opening.text ?? '').trim();
    }
    if (openingContent) {
        openingContent = clipText(openingContent, 2500, '开场白', warnings);
    }

    // ---- 世界书条目（调用方负责筛选，这里再做单条与总量截断） ----
    const wbBlocks = [];
    let wbTruncatedEntries = 0;
    const entries = Array.isArray(src.worldbookEntries) ? src.worldbookEntries : [];
    if (entries.length) {
        let idx = 0;
        for (const e of entries) {
            if (wbBlocks.length >= 40) break;
            if (!isPlainObject(e)) continue;
            idx++;
            const name = (String(e.name ?? '').trim() || `条目 ${idx}`).slice(0, 40);
            const content = String(e.content ?? '').trim();
            if (!content) continue;
            let clipped = content;
            if (content.length > 1200) {
                clipped = content.slice(0, 1200) + '…';
                wbTruncatedEntries++;
            }
            wbBlocks.push(`### 条目：${name}\n${clipped}`);
        }
        if (wbTruncatedEntries > 0) {
            warnings.push(`世界书有 ${wbTruncatedEntries} 条条目超过 1200 字符，已截断`);
        }
    } else if (typeof src.worldbookText === 'string' && src.worldbookText.trim()) {
        wbBlocks.push(src.worldbookText.trim());
    }
    let wbContent = wbBlocks.join('\n\n');

    // ---- 已发生正文（可选来源，v1 集成方一般留空） ----
    let storyContent = typeof src.storyText === 'string' ? src.storyText.trim() : '';

    // ---- 关键词 ----
    const keywords = Array.isArray(src.keywords)
        ? src.keywords.map((k) => String(k ?? '').trim()).filter(Boolean).slice(0, 30)
        : [];

    // ---- 固定头部 / 尾部 ----
    const header = [
        '请根据以下来源提取当前会话的世界观画像，只输出一个严格合法的 JSON 对象（不要 Markdown 代码块、不要解释）。',
        `来源权重：${formatWeights(weights)}`,
        keywords.length ? `当前上下文关键词：${keywords.join('、')}` : '',
    ].filter(Boolean).join('\n');
    const footer = [
        '输出要求：',
        '- 顶层字段：era, genre, geography, calendarSystem, festivals, currencySystem, priceAnchors, appSkin, glossary, titles, tone, delivery, places, evidence, conflicts。',
        '- 有依据的域写入 evidence：[{ "domain": "...", "source": "card|opening|worldbook|story", "quote": "原文摘录" }]。',
        '- 多源冲突写入 conflicts：[{ "field": "era|currencySystem.base|calendarSystem.system", "candidates": [{ "source": "...", "value": "..." }] }]。',
        '- 来源中没有依据的字段留空，不得编造或引用未发生的剧情。',
    ].join('\n');

    // ---- 分区与总长度预算 ----
    const sections = [];
    if (cardContent) sections.push({ key: 'card', label: '【角色卡】', content: cardContent, initialMax: 3000, priority: 2 });
    if (openingContent) sections.push({ key: 'opening', label: '【开场白】', content: openingContent, initialMax: 2500, priority: 1 });
    if (wbContent) sections.push({ key: 'worldbook', label: '【世界书条目】', content: wbContent, initialMax: 4500, priority: 3 });
    if (storyContent) sections.push({ key: 'story', label: '【已发生正文】', content: storyContent, initialMax: 1200, priority: 4 });

    // 单区上限
    for (const s of sections) {
        if (s.content.length > s.initialMax) {
            s.content = s.content.slice(0, s.initialMax) + '…';
            warnings.push(`${s.label.replace(/[【】]/g, '')}内容超过 ${s.initialMax} 字符，已截断`);
        }
    }

    const labelsLen = sections.reduce((acc, s) => acc + s.label.length + 1, 0);
    const overhead = header.length + footer.length + labelsLen + (sections.length + 1) * 2;
    let available = maxInputChars - systemPrompt.length - overhead;
    if (available < 0) available = 0;
    let totalContent = sections.reduce((acc, s) => acc + s.content.length, 0);
    if (totalContent > available) {
        let excess = totalContent - available;
        const sacrificeOrder = [...sections].sort((a, b) => b.priority - a.priority);
        for (const s of sacrificeOrder) {
            if (excess <= 0) break;
            const cut = Math.min(s.content.length, excess);
            if (cut <= 0) continue;
            s.content = s.content.slice(0, s.content.length - cut);
            s.cut = true;
            excess -= cut;
        }
        for (const s of sections) {
            if (s.cut) warnings.push(`${s.label.replace(/[【】]/g, '')}内容超出总输入上限（${maxInputChars} 字符），已截断`);
        }
    }

    const blocks = sections.map((s) => (s.content ? `${s.label}\n${s.content}` : '')).filter(Boolean);
    let userPrompt = [header, ...blocks, footer].filter(Boolean).join('\n\n');
    // 极端小上限时兜底硬截断，保证 system + user 不超过 maxInputChars
    const hardLimit = Math.max(0, maxInputChars - systemPrompt.length);
    if (userPrompt.length > hardLimit) {
        userPrompt = userPrompt.slice(0, hardLimit);
        warnings.push(`提示词总输入超过上限（${maxInputChars} 字符），已硬截断`);
    }

    const usedByKey = { card: 0, opening: 0, worldbook: 0, story: 0 };
    for (const s of sections) usedByKey[s.key] = s.content.length;

    return {
        systemPrompt,
        userPrompt,
        warnings,
        maxInputChars,
        totalChars: systemPrompt.length + userPrompt.length,
        truncated: warnings.length > 0,
        used: {
            cardChars: usedByKey.card,
            openingChars: usedByKey.opening,
            worldbookChars: usedByKey.worldbook,
            storyChars: usedByKey.story,
            worldbookEntryCount: wbBlocks.length,
            totalChars: systemPrompt.length + userPrompt.length,
        },
    };
}
