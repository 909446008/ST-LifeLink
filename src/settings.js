/**
 * ST-LifeLink · 全局配置中心
 * - 三档模型路由：unified（一键统一）| split（主副分流）| custom（按功能单配）
 * - 支持复用 ST-BubbleSkin 模型池（bridge:<id>）、自配 OpenAI 兼容模型（local:<id>）或酒馆当前聊天模型（st_quiet）
 */

import { getSTContext, deepClone, uid } from './utils.js';

export const SETTINGS_KEY = 'st_lifelink_v1';

export const LIFELINK_TASKS = [
    { id: 'wechatChat', label: '微信 / QQ 聊天回复', tier: 'main' },
    { id: 'moments', label: '朋友圈与 QQ 空间', tier: 'main' },
    { id: 'community', label: '贴吧热帖与抖音直播', tier: 'main' },
    { id: 'questGen', label: '随机委托与资产推演', tier: 'lite' },
    { id: 'calendarPlan', label: '日历 AI 排程', tier: 'lite' },
    { id: 'commerce', label: '淘宝闲鱼交易与售后', tier: 'main' },
    { id: 'proactivePush', label: 'AI 主动生态事件', tier: 'main' },
    { id: 'storyScan', label: '正楼增量回流扫描', tier: 'lite' },
    { id: 'storyDigest', label: '正楼记忆摘要压缩', tier: 'lite' },
    { id: 'itemAppraise', label: '背包物品参考估价', tier: 'lite' },
    { id: 'rideHail', label: '网约车派单与司机', tier: 'main' },
    { id: 'foodOrder', label: '外卖商家菜品生成', tier: 'main' },
    { id: 'worldProfile', label: '世界观画像识别', tier: 'main' },
];

export const WORLDPROFILE_DATA_SOURCES = ['card', 'worldbook', 'opening'];
export const WORLDPROFILE_DOMAINS = ['era', 'calendar', 'festivals', 'currency', 'priceAnchors', 'appSkin', 'glossary', 'titles', 'tone', 'delivery', 'places'];
export const WORLDPROFILE_EXISTING_POLICIES = ['overwrite', 'fill-empty', 'skip'];

export function createDefaultWorldProfileSettings() {
    return {
        enabled: false, // 总开关「世界观自适应」：默认关，关时回现代默认且画像保留
        sources: { card: true, worldbook: false, opening: true }, // 数据源：角色卡 / 世界书（默认关）/ 首楼开场白
        domains: {
            era: true, calendar: true, festivals: true, currency: true, priceAnchors: true,
            appSkin: true, glossary: true, titles: true, tone: true, delivery: true, places: true,
        }, // 应用域逐项勾选
        existingPolicy: 'fill-empty', // 已有数据策略：overwrite 覆盖 | fill-empty 只补空缺 | skip 放弃
        maxInputChars: 12000, // 注入提取模型的来源文本总上限
        worldbookMaxEntries: 20,
        worldbookMaxChars: 6000,
    };
}

export function createDefaultSettings() {
    return {
        enabled: true,
        fabVisible: true,
        fabPos: { side: 'right', topPct: 56 },
        shellMode: 'auto', // auto（自动识别真机形态）| phone | tablet | desktop
        lockDeviceMode: false, // 开启后隐藏顶栏切换条，严格锁定真机自动识别形态
        shellBounds: null, // 桌面端记住用户拖拽后的位置与尺寸 { left, top, width, height }
        desktopWidgets: null, // 电脑端常驻桌面组件位置与尺寸
        panelSkinMode: 'host', // host（跟随酒馆）| builtin（内置皮肤）
        followBubbleTheme: true, // 双装时默认跟随 BubbleSkin 外观与明暗主题
        themeMode: 'auto', // auto | dark | light
        themeManual: 'dark',
        chatBubbleTheme: 'bubbleskin', // native | bubbleskin
        enableNotifications: true,
        autoSyncFromStory: true, // 正楼回复完自动单次轻量扫描回流
        autoInjectToStory: true, // 发正楼前自动把小手机新动态注入隐藏提示词
        autoSyncToBubbleSkin: true, // 人物记忆自动反向回传给 ST-BubbleSkin
        syncRollPolicy: 'ask', // 重 roll 对账策略：ask（默认询问）| auto-revert（自动回退并重扫）| notify（仅提醒）
        syncScanTimeoutMs: 60000, // 单次正文扫描超时（毫秒）
        syncPanelVisible: true, // 同步状态胶囊是否显示
        worldProfile: createDefaultWorldProfileSettings(), // L10 世界观画像（D35）：总开关 / 数据源 / 应用域 / 已有数据策略
        promptDepth: 1, // setExtensionPrompt 注入深度（旧单键兼容值）
        memoryDigest: { enabled: false, floorThreshold: 20, idleSec: 5, maxChars: 600 }, // 分期自动总结（默认关）
        mvuHost: { enabled: false, compactTag: 'UpdateVariable' }, // MVU 契约托管（默认关，按卡检测）
        dynamicBook: { enabled: true, maxChars: 3200, entries: [] }, // 动态书调度一期配置
        defaultCurrency: '¥',
        // 三档模型路由
        modelRoutingMode: 'split', // unified | split | custom
        unifiedModelRef: 'auto', // 'auto' | 'st_quiet' | 'bridge:<id>' | 'local:<id>'
        mainModelRef: 'auto',
        liteModelRef: 'auto',
        taskModelRefs: {}, // taskId -> modelRef
        localAiProfiles: [], // 独立安装时可自配 OpenAI 兼容端点
        // 生图通道与配额
        imageChannel: 'bridge', // bridge（复用 BubbleSkin）| independent（独立生图）
        bridgeImageProfileId: '',
        autoGenImageLimit: 1, // 每波内容自动生图张数（0=全手动，1~3=自动生前N张）
        independentImage: { engine: 'metheus', apiUrl: '/_metheus/img/generate', apiKey: '', model: 'MOSS', width: 512, height: 512, steps: 4 },
        customPrompts: {},
        // 语音通道（bridge=优先复用 BubbleSkin | independent=独立 OpenAI/Edge-TTS 接口 | browser=浏览器内置）
        ttsMode: 'bridge',
        ttsApiUrl: '/_edgetts/v1/audio/speech',
        ttsApiKey: '',
        ttsFemaleVoice: 'zh-CN-XiaoxiaoNeural',
        ttsMaleVoice: 'zh-CN-YunxiNeural',
        // 语音输入转写（browser=浏览器原生 | auto=原生优先+Whisper兜底 | whisper=Whisper高精度）
        sttEngine: 'auto',
        sttApiUrl: '/_whisper/v1/audio/transcriptions',
        sttApiKey: '',
        sttModel: 'whisper-large-v3-turbo',
        // 直播弹幕与聊天自动语音播报开关
        liveDanmakuTts: true,
        chatAutoTts: false,
        // 主动生态调度中枢（全开/全关、三档驱动、全局/分应用档位、可选可配防烧钱保险丝）
        proactive: {
            enabled: false,
            driveMode: 'story', // manual | story | timed
            scheduleMode: 'unified', // unified | per_app
            globalIntervalMin: 5,
            apps: {
                wechat: { mode: 'follow', intervalMin: 5 },
                quest: { mode: 'follow', intervalMin: 10 },
                moments: { mode: 'follow', intervalMin: 10 },
                community: { mode: 'follow', intervalMin: 15 },
                commerce: { mode: 'follow', intervalMin: 10 },
            },
            guards: {
                pauseWhenHidden: true,
                idleSleepEnabled: true,
                idleSleepMinutes: 15,
                unreadCapEnabled: true,
                unreadCapCount: 3,
            },
        },
        // 三端悬浮轻弹幕 / 通知流播报
        danmaku: {
            enabled: true,
            style: 'toast', // toast（磨砂胶囊）| barrage（飘屏弹幕）
            apps: {
                wechat: true,
                qq: true,
                quest: true,
                tieba: true,
                douyin: true,
                commerce: true,
                food: true,
            },
        },
        // MVU / 状态栏同步
        mvuAutoDetect: true,
        mvuAllowDirectWrite: false, // 默认安全软回写；开启后仅写用户确认过的绑定路径
        mvuPathOverrides: {
            money: '',
            backpack: '',
            worldTime: '',
            affectionRoot: '',
            statusRoot: '',
        },
        // 按会话隔离的存储容器（由 storage.js 维护）
        chatsByKey: {},
    };
}

let fallbackStore = null;

export function getSettings() {
    const ctx = getSTContext();
    let root = null;
    if (ctx && ctx.extensionSettings) {
        if (!ctx.extensionSettings[SETTINGS_KEY]) {
            ctx.extensionSettings[SETTINGS_KEY] = createDefaultSettings();
        }
        root = ctx.extensionSettings[SETTINGS_KEY];
    } else {
        if (!fallbackStore) fallbackStore = createDefaultSettings();
        root = fallbackStore;
    }
    const defs = createDefaultSettings();
    for (const [k, v] of Object.entries(defs)) {
        if (root[k] === undefined) root[k] = deepClone(v);
    }
    if (!root.mvuPathOverrides || typeof root.mvuPathOverrides !== 'object') {
        root.mvuPathOverrides = deepClone(defs.mvuPathOverrides);
    }
    if (!root.taskModelRefs || typeof root.taskModelRefs !== 'object') root.taskModelRefs = {};
    if (!Array.isArray(root.localAiProfiles)) root.localAiProfiles = [];
    if (!root.chatsByKey || typeof root.chatsByKey !== 'object') root.chatsByKey = {};
    if (!root.proactive || typeof root.proactive !== 'object') root.proactive = deepClone(defs.proactive);
    if (!root.proactive.apps || typeof root.proactive.apps !== 'object') root.proactive.apps = deepClone(defs.proactive.apps);
    for (const k of Object.keys(defs.proactive.apps)) {
        if (!root.proactive.apps[k]) root.proactive.apps[k] = deepClone(defs.proactive.apps[k]);
    }
    if (!root.proactive.guards || typeof root.proactive.guards !== 'object') root.proactive.guards = deepClone(defs.proactive.guards);
    for (const [gk, gv] of Object.entries(defs.proactive.guards)) {
        if (root.proactive.guards[gk] === undefined) root.proactive.guards[gk] = gv;
    }
    if (!root.danmaku || typeof root.danmaku !== 'object') root.danmaku = deepClone(defs.danmaku);
    if (!root.danmaku.apps || typeof root.danmaku.apps !== 'object') root.danmaku.apps = deepClone(defs.danmaku.apps);
    for (const [dk, dv] of Object.entries(defs.danmaku.apps)) {
        if (root.danmaku.apps[dk] === undefined) root.danmaku.apps[dk] = dv;
    }
    if (!root.memoryDigest || typeof root.memoryDigest !== 'object' || Array.isArray(root.memoryDigest)) root.memoryDigest = deepClone(defs.memoryDigest);
    if (!root.mvuHost || typeof root.mvuHost !== 'object' || Array.isArray(root.mvuHost)) root.mvuHost = deepClone(defs.mvuHost);
    if (!root.dynamicBook || typeof root.dynamicBook !== 'object' || Array.isArray(root.dynamicBook)) root.dynamicBook = deepClone(defs.dynamicBook);
    else if (!Array.isArray(root.dynamicBook.entries)) root.dynamicBook.entries = [];
    if (!root.worldProfile || typeof root.worldProfile !== 'object' || Array.isArray(root.worldProfile)) {
        root.worldProfile = createDefaultWorldProfileSettings();
    } else {
        const wpDefs = defs.worldProfile;
        const wp = root.worldProfile;
        if (!wp.sources || typeof wp.sources !== 'object') wp.sources = deepClone(wpDefs.sources);
        else for (const k of WORLDPROFILE_DATA_SOURCES) if (wp.sources[k] === undefined) wp.sources[k] = wpDefs.sources[k];
        if (!wp.domains || typeof wp.domains !== 'object') wp.domains = deepClone(wpDefs.domains);
        else for (const k of WORLDPROFILE_DOMAINS) if (wp.domains[k] === undefined) wp.domains[k] = wpDefs.domains[k];
        if (!WORLDPROFILE_EXISTING_POLICIES.includes(wp.existingPolicy)) wp.existingPolicy = wpDefs.existingPolicy;
        if (wp.enabled === undefined) wp.enabled = false;
        for (const nk of ['maxInputChars', 'worldbookMaxEntries', 'worldbookMaxChars']) {
            if (!Number.isFinite(Number(wp[nk])) || Number(wp[nk]) <= 0) wp[nk] = wpDefs[nk];
        }
    }
    return root;
}

export function saveSettings() {
    const ctx = getSTContext();
    if (ctx && typeof ctx.saveSettingsDebounced === 'function') {
        try { ctx.saveSettingsDebounced(); } catch { /* ignore */ }
    }
}

export function addLocalAiProfile(partial = {}) {
    const s = getSettings();
    const item = {
        id: uid('llai'),
        name: String(partial.name || `独立模型 ${s.localAiProfiles.length + 1}`).trim(),
        apiUrl: String(partial.apiUrl || '').trim(),
        apiKey: String(partial.apiKey || '').trim(),
        model: String(partial.model || '').trim(),
    };
    s.localAiProfiles.push(item);
    saveSettings();
    return item;
}

export function deleteLocalAiProfile(id) {
    const s = getSettings();
    s.localAiProfiles = s.localAiProfiles.filter((x) => x.id !== id);
    saveSettings();
}

export function exportLifeLinkSettings({ includeSecrets = false } = {}) {
    const copy = deepClone(getSettings());
    if (!includeSecrets) {
        for (const p of (copy.localAiProfiles || [])) p.apiKey = '';
        if (copy.independentImage) copy.independentImage.apiKey = '';
        copy.ttsApiKey = '';
        copy.sttApiKey = '';
    }
    return { schema: 'ST-LifeLink', version: '2.6.0', exportedAt: Date.now(), settings: copy };
}

/**
 * 导入 LifeLink 脱敏配置（带结构校验、导入前自动备份与本机已有 API Key 保护）
 */
export function importLifeLinkSettings(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('JSON 格式无效');
    }
    if (raw.schema && raw.schema !== 'ST-LifeLink') {
        throw new Error(`不是有效的 LifeLink 配置文件（检测到 ${raw.schema}）`);
    }
    const incoming = raw.schema === 'ST-LifeLink' && raw.settings ? raw.settings : raw;
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
        throw new Error('配置主体缺失或损坏');
    }
    const knownKeys = ['shellMode', 'themeMode', 'modelRoutingMode', 'localAiProfiles', 'proactive', 'danmaku', 'ttsMode', 'panelSkinMode'];
    if (!knownKeys.some((k) => Object.prototype.hasOwnProperty.call(incoming, k))) {
        throw new Error('未识别到有效的 LifeLink 配置字段');
    }
    const cur = getSettings();
    if (typeof window !== 'undefined') {
        try { window.__llLastBackup = exportLifeLinkSettings({ includeSecrets: false }); } catch { /* ignore */ }
    }
    const prevAiKeys = new Map((cur.localAiProfiles || []).filter((p) => p?.id && p.apiKey).map((p) => [p.id, p.apiKey]));
    const prevImgKey = cur.independentImage?.apiKey || '';
    const prevTtsKey = cur.ttsApiKey || '';
    const prevSttKey = cur.sttApiKey || '';
    const prevChats = cur.chatsByKey;

    const defs = createDefaultSettings();
    const next = deepClone(defs);
    for (const [k, v] of Object.entries(incoming)) {
        if (k === 'chatsByKey') continue; // 导入配置默认不覆盖已有会话剧情存档
        if (Object.prototype.hasOwnProperty.call(defs, k)) next[k] = deepClone(v);
    }
    if (Array.isArray(next.localAiProfiles)) {
        next.localAiProfiles.forEach((p) => { if (p && !p.apiKey && prevAiKeys.has(p.id)) p.apiKey = prevAiKeys.get(p.id); });
    }
    if (next.independentImage && !next.independentImage.apiKey && prevImgKey) next.independentImage.apiKey = prevImgKey;
    if (!next.ttsApiKey && prevTtsKey) next.ttsApiKey = prevTtsKey;
    if (!next.sttApiKey && prevSttKey) next.sttApiKey = prevSttKey;
    next.chatsByKey = prevChats || {};

    Object.assign(cur, next);
    saveSettings();
    return cur;
}
