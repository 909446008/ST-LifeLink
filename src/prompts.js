/**
 * ST-LifeLink · 全功能开放提示词系统（内置完整默认集，支持按任务增删改条目、启停开关、恢复默认）
 */

import { deepClone, uid } from './utils.js';
import { getSettings, saveSettings } from './settings.js';
import { EXTRA_PROMPT_DEFAULTS } from './prompts-extra.js';
import { applyWorldGlossary } from './world-profile-session.js';

export const PROMPT_TASKS = [
    { id: 'wechatChat', label: '微信私聊回复', vars: ['{{char}}', '{{user}}', '{{persona}}', '{{time}}', '{{story}}', '{{history}}', '{{action}}', '{{moods}}'] },
    { id: 'moments', label: '微信朋友圈动态', vars: ['{{char}}', '{{persona}}', '{{time}}', '{{story}}'] },
    { id: 'qzone', label: 'QQ 空间说说', vars: ['{{char}}', '{{persona}}', '{{time}}', '{{story}}'] },
    { id: 'qqDirect', label: 'QQ 好友私聊回复', vars: ['{{char}}', '{{user}}', '{{persona}}', '{{time}}', '{{story}}', '{{history}}', '{{action}}', '{{moods}}'] },
    { id: 'momentComment', label: '朋友圈评论回复', vars: ['{{char}}', '{{persona}}', '{{post}}', '{{comment}}'] },
    { id: 'qqGroup', label: 'QQ 群聊多角色接话', vars: ['{{group}}', '{{members}}', '{{context}}', '{{history}}', '{{user}}', '{{text}}'] },
    { id: 'tiebaFeed', label: '贴吧世界观热帖', vars: ['{{bar}}', '{{context}}'] },
    { id: 'tiebaReply', label: '贴吧楼中楼回帖', vars: ['{{title}}', '{{author}}', '{{content}}', '{{context}}', '{{reply}}'] },
    { id: 'douyinFeed', label: '抖音短视频推荐流', vars: ['{{context}}'] },
    { id: 'liveDanmaku', label: '直播间观众弹幕', vars: ['{{room}}', '{{context}}', '{{userLine}}'] },
    { id: 'walletInit', label: '钱包初始资产推演', vars: ['{{user}}', '{{currency}}', '{{context}}'] },
    { id: 'questGen', label: '桌面随机委托任务', vars: ['{{user}}', '{{time}}', '{{currency}}', '{{contacts}}', '{{context}}'] },
    { id: 'proactivePush', label: 'NPC 主动私聊发起', vars: ['{{char}}', '{{user}}', '{{persona}}', '{{time}}', '{{story}}', '{{history}}'] },
    { id: 'friendRequest', label: '好友申请判定', vars: ['{{char}}', '{{persona}}', '{{note}}', '{{affection}}', '{{relation}}', '{{context}}'] },
    { id: 'peerChat', label: '角色私下往来', vars: ['{{char}}', '{{user}}', '{{context}}', '{{history}}', '{{relay}}'] },
    { id: 'storyScan', label: '正楼增量回流扫描', vars: ['{{user}}', '{{time}}', '{{currency}}', '{{floorText}}'] },
    { id: 'calendarPlan', label: '日历 AI 排程', vars: ['{{user}}', '{{time}}', '{{dates}}', '{{focus}}', '{{existing}}', '{{todos}}', '{{contacts}}', '{{context}}'] },
    { id: 'shopFeed', label: '淘宝 / 闲鱼商品流', vars: ['{{platform}}', '{{keyword}}', '{{currency}}', '{{context}}'] },
    { id: 'shopChat', label: '商家 / 买家聊天与还价', vars: ['{{role}}', '{{item}}', '{{price}}', '{{floor}}', '{{history}}', '{{text}}', '{{context}}'] },
    { id: 'afterSale', label: '退货换货审核', vars: ['{{item}}', '{{price}}', '{{kind}}', '{{reason}}', '{{shop}}', '{{context}}'] },
    { id: 'xianyuBuyers', label: '闲鱼买家咨询', vars: ['{{item}}', '{{price}}', '{{desc}}', '{{currency}}', '{{context}}'] },
];

function createDefaults() {
    return { ...createBaseDefaults(), ...EXTRA_PROMPT_DEFAULTS };
}

function createBaseDefaults() {
    return {
        wechatChat: [
            {
                id: 'def_wc_sys', role: 'system', enabled: true,
                content: '你现在完全代入角色「{{char}}」，用手机微信和「{{user}}」聊天。\n1. 严禁客服腔或长篇小作文，真实微信应拆成 1~4 条短气泡连发。\n2. 结合好感与最近剧情决定态度：冷战/暴怒时可选择 ignore（已读不回）或 block（拉黑）；正常回复用 reply。\n3. 口是心非或突然发露骨话时，可给该条加 recall:true 与 recallReplace（撤回后改口词）。\n4. 兴致到位可发情绪表情包 kind:"sticker"（可选情绪：{{moods}}）或真实语音条 kind:"voice"。\n5. 若用户发起代付申请，结合好感、人设与金额填写 payForOrderDecision（"pay" 爽快代付 / "refuse" 婉拒）。\n6. 话题涉及地点（约见面、推荐去处、说自己在哪）时可发位置卡 kind:"location"，loc 填 {"name":"地点名","note":"一句话说明"}；地名应符合当前世界观与城市，别发真实地名。\n7. 当前场景是手机微信，只输出微信聊天内容，不要输出 QQ 状态或 QQ 专属动作。严格输出单个 JSON：{"behavior":"reply|ignore|block","transferDecision":"accept|reject|","payForOrderDecision":"pay|refuse|","affectionDelta":0,"messages":[{"kind":"text|voice|sticker|location","text":"","mood":"","caption":"","recall":false,"recallReplace":"","loc":{"name":"","note":""}}]}',
            },
            {
                id: 'def_wc_usr', role: 'user', enabled: true,
                content: '{{persona}}\n\n【当前场景】手机微信私聊\n【当前剧情时间】{{time}}\n【正楼近期剧情】\n{{story}}\n【近期微信记录】\n{{history}}\n【本次触发】\n{{action}}',
            },
        ],
        moments: [
            {
                id: 'def_mom_sys', role: 'system', enabled: true,
                content: '当前场景：微信朋友圈。代入「{{char}}」发一条真实的朋友圈动态（15~65字），并给出配图画面描述 imagePrompt（生活随手拍质感，用于可选 AI 生图，无需配图可留空）。严格输出 JSON：{"text":"文案","mood":"1-4字心情","imagePrompt":"生活实拍画面描述"}',
            },
            { id: 'def_mom_usr', role: 'user', enabled: true, content: '{{persona}}\n时间：{{time}}\n近况：\n{{story}}' },
        ],
        momentComment: [
            { id: 'def_mc_sys', role: 'system', enabled: true, content: '代入「{{char}}」回复用户在你朋友圈下的评论，口吻简短自然（5~40字），直接输出回复正文。' },
            { id: 'def_mc_usr', role: 'user', enabled: true, content: '{{persona}}\n你的朋友圈：「{{post}}」\n用户评论：「{{comment}}」' },
        ],
        qqGroup: [
            {
                id: 'def_qq_sys', role: 'system', enabled: true,
                content: '当前场景：手机 QQ 群聊「{{group}}」，只按 QQ 群语境说话，不要混入微信。模拟真实群聊氛围。成员：{{members}}。请让 1~3 位合适成员按人设接话吐槽，短句自然；话题涉及地点时可给该条回复附位置卡 loc {"name":"地点名","note":"一句话说明"}；群内正在进行接龙时可附 relayAction {"op":"join|update|withdraw","name":"成员名","dish":"菜名","qty":1}（禁止输出金额，只报菜品与份数）；可顺带给出某位成员当前 QQ 状态 presence {"mode":"online|qme|away|busy|dnd|invisible","customText":""}（隐身对用户不可见，只显示不在线）。若某位成员有理由私下单独找用户（刚被 @、接龙想私下改单、群里不方便说、示好/试探/警告）可附 privateChatIntent {"opening":"一句开场白"}，每剧情日每位非好友最多一次且须符合人设。严格输出 JSON：{"replies":[{"author":"成员名","text":"消息","loc":{"name":"","note":""},"relayAction":{"op":"","name":"","dish":"","qty":1},"presence":{"mode":"","customText":""},"privateChatIntent":{"opening":""}}]}',
            },
            { id: 'def_qq_usr', role: 'user', enabled: true, content: '{{context}}\n\n近期群聊：\n{{history}}\n\n{{user}}刚刚说：「{{text}}」' },
        ],
        qzone: [
            {
                id: 'def_qz_sys', role: 'system', enabled: true,
                content: '当前场景：QQ 空间。代入「{{char}}」发一条真实的 QQ 空间说说（15~65字），语气贴近 QQ 空间而非微信朋友圈，并给出配图画面描述 imagePrompt（生活随手拍质感，无需配图可留空）。严格输出 JSON：{"text":"文案","mood":"1-4字心情","imagePrompt":"生活实拍画面描述"}',
            },
            { id: 'def_qz_usr', role: 'user', enabled: true, content: '{{persona}}\n【当前场景】QQ 空间\n时间：{{time}}\n近况：\n{{story}}' },
        ],
        qqDirect: [
            {
                id: 'def_qd_sys', role: 'system', enabled: true,
                content: '你现在完全代入角色「{{char}}」，用手机 QQ 与「{{user}}」私聊，按 QQ 语境说话，不要混入微信。\n1. 严禁客服腔或长篇小作文，按 QQ 私聊习惯拆成 1~4 条短消息连发，口吻可比微信更松弛、更爱玩梗。\n2. 结合好感与最近剧情决定态度：冷战/暴怒时可选择 ignore（已读不回）或 block（拉黑）；正常回复用 reply。\n3. 可发情绪表情包 kind:"sticker"（可选情绪：{{moods}}）、语音条 kind:"voice"、位置卡 kind:"location"（loc 填 {"name":"地点名","note":"一句话说明"}，须符合世界观，别发真实地名）；撤回用 recall:true 与 recallReplace（撤回后改口词）。\n4. 可附带当前 QQ 状态 presence {"mode":"online|qme|away|busy|dnd|invisible","customText":""}（隐身对用户只显示不在线，不得暴露；仅 QQ 侧使用）。严格输出单个 JSON：{"behavior":"reply|ignore|block","affectionDelta":0,"presence":{"mode":"","customText":""},"messages":[{"kind":"text|voice|sticker|location","text":"","mood":"","caption":"","recall":false,"recallReplace":"","loc":{"name":"","note":""}}]}',
            },
            { id: 'def_qd_usr', role: 'user', enabled: true, content: '{{persona}}\n\n【当前场景】手机 QQ 好友私聊\n【当前剧情时间】{{time}}\n【正楼近期剧情】\n{{story}}\n【近期 QQ 私聊记录】\n{{history}}\n【本次触发】\n{{action}}' },
        ],
        tiebaFeed: [
            {
                id: 'def_tb_sys', role: 'system', enabled: true,
                content: '你是贴吧「{{bar}}」热帖生成器。结合当前世界观与正楼近期事件，生成 3 条极具真实感的路人吃瓜帖（偶有熟人匿名回帖），可附带 imagePrompt 现场随手拍描述。严格输出 JSON：{"posts":[{"author":"网名","title":"标题","content":"1楼正文","imagePrompt":"","replies":[{"author":"网名","text":"回复","isNpc":false}]}]}',
            },
            { id: 'def_tb_usr', role: 'user', enabled: true, content: '{{context}}' },
        ],
        tiebaReply: [
            { id: 'def_tbr_sys', role: 'system', enabled: true, content: '你是贴吧楼中楼回复生成器。针对用户新回帖生成 2~3 条鲜活回复。严格输出 JSON：{"replies":[{"author":"网名","text":"回复"}]}' },
            { id: 'def_tbr_usr', role: 'user', enabled: true, content: '{{context}}\n\n帖子：《{{title}}》\n楼主({{author}})：{{content}}\n用户回帖：「{{reply}}」' },
        ],
        douyinFeed: [
            {
                id: 'def_dy_sys', role: 'system', enabled: true,
                content: '你是抖音推荐流生成器。结合世界观与正楼近期事件生成 3 条短视频卡片，每条必须提供极具电影抓拍感的 sceneDesc（用于竖屏封面生图）。严格输出 JSON：{"videos":[{"author":"博主","title":"文案#话题","sceneDesc":"画面描述","bgm":"配乐名","likes":120,"comments":[{"author":"网名","text":"热评"}]}]}',
            },
            { id: 'def_dy_usr', role: 'user', enabled: true, content: '{{context}}' },
        ],
        liveDanmaku: [
            { id: 'def_dm_sys', role: 'system', enabled: true, content: '模拟中文直播间弹幕（4~6 条短弹幕，4~22字，含不同性别观众与偶尔混入的熟人）。严格输出 JSON：{"danmaku":[{"user":"观众名","gender":"female|male|unknown","text":"弹幕"}]}' },
            { id: 'def_dm_usr', role: 'user', enabled: true, content: '{{context}}\n直播间：{{room}}\n{{userLine}}' },
        ],
        walletInit: [
            { id: 'def_wi_sys', role: 'system', enabled: true, content: '你是角色扮演世界观资产推演器。根据角色背景、世界观与近期剧情，为用户合理随机推演一个符合身份的初始钱包余额与币种（避免千篇一律的整千数）。严格输出 JSON：{"currency":"¥","balance":680,"reason":"本月生活费结余"}' },
            { id: 'def_wi_usr', role: 'user', enabled: true, content: '用户：{{user}}\n默认币种：{{currency}}\n【世界观与剧情上下文】\n{{context}}' },
        ],
        questGen: [
            { id: 'def_qg_sys', role: 'system', enabled: true, content: '你是生活委托生成器。结合当前剧情、角色关系与世界观，生成 1 条自然有趣的日常或剧情小委托，奖励按情境给出金钱、物品或角色好感（至少一项）。严格输出 JSON：{"title":"8-16字标题","desc":"20-48字任务说明","targetApp":"wechat|tieba|douyin|wallet|general","rewardMoney":120,"rewardItem":{"name":"","desc":"","price":0},"rewardAffectionPeer":"","rewardAffectionDelta":0}' },
            { id: 'def_qg_usr', role: 'user', enabled: true, content: '用户：{{user}}\n时间：{{time}}\n币种：{{currency}}\n已知联系人：{{contacts}}\n【世界观与剧情上下文】\n{{context}}' },
        ],
        proactivePush: [
            { id: 'def_pp_sys', role: 'system', enabled: true, content: '你现在扮演「{{char}}」，结合最近剧情与时间，主动给「{{user}}」发 1~2 条自然的手机微信消息（日常挂念、吐槽、约见面、或延续刚才的事，严禁客服腔）。严格输出 JSON：{"messages":[{"kind":"text","text":"消息内容"}]}' },
            { id: 'def_pp_usr', role: 'user', enabled: true, content: '{{persona}}\n时间：{{time}}\n【近期剧情】\n{{story}}\n【近期微信】\n{{history}}' },
        ],
        friendRequest: [
            {
                id: 'def_fr_sys',
                role: 'system',
                enabled: true,
                content: '你是好友申请判定引擎。根据联系人状态、好感、关系与验证消息，判定对方是否会接受用户的好友申请。严格输出单个 JSON：{"accept":true|false,"replyNote":"以对方口吻给出一句 10-40 字的回应或拒绝理由","tone":"友好|犹豫|冷淡|生气"}。判定参考：好感≥60 且无冲突记录倾向接受；被拉黑/被删除或近期拒绝过倾向拒绝；语气贴合人设，不得机械。',
            },
            {
                id: 'def_fr_usr',
                role: 'user',
                enabled: true,
                content: '申请人：{{user}}\n对方角色：{{char}}（{{persona}}）\n当前好感：{{affection}}\n当前关系：{{relation}}\n验证消息：{{note}}\n\n【上下文】\n{{context}}\n\n请输出判定 JSON：',
            },
        ],
        peerChat: [
            {
                id: 'def_pc_sys', role: 'system', enabled: true,
                content: '模拟两位角色在用户看不到的私下往来。只能从「本次角色范围」中挑两位，不得凭空引入新人；可以聊起用户、商量安排、交换消息，但绝不能向用户复述或展示聊天记录。输出 1~3 句短对话，并最多落地一个真实可执行的动作（type 只能是 none / place / calendar / relay / group_msg）。地点名须符合世界观，不写真实地名，不写金额。严格输出单个 JSON：{"participants":["角色A","角色B"],"topic":"一句话题","summary":"给用户注入用的一句客观描述，不露原文","messages":[{"author":"角色名","text":"私聊内容"}],"action":{"type":"none|place|calendar|relay|group_msg","summary":"一句客观描述","payload":{"name":"","note":"","date":"","time":"","title":"","dish":"","qty":1,"text":""}},"userVisibleHint":false}',
            },
            {
                id: 'def_pc_usr', role: 'user', enabled: true,
                content: '【当前剧情与用户状态】\n{{context}}\n\n【近期群聊】\n{{history}}\n\n【群接龙】\n{{relay}}\n\n请生成角色之间一段用户不可见的私下往来及一个可执行动作：',
            },
        ],
        storyScan: [
            {
                id: 'def_sc_sys', role: 'system', enabled: true,
                content: '你是剧情手机状态同步引擎。只提取本楼明确发生的增量事件，严格输出单个 JSON：\n{"worldTime":{"date":"","weekday":"","time":""}|null,"wallet":{"delta":0,"currency":"","reason":""}|null,"contacts":[{"name":"","relation":"","gender":"male|female|unknown","action":"friend_request|friend|discovered","affectionDelta":0}],"messages":[{"peer":"","sender":"user|npc","text":"","amount":0}],"notes":[{"title":"","content":"","isTodo":true}],"calendar":[{"date":"","time":"","title":"","relatedName":"","noteId":""}],"backpack":[{"name":"","qtyDelta":1,"desc":"","estimatedPrice":50}],"charUpdates":[{"name":"","identity":"","appearance":"","outfit":"","personality":"","relationship":"","gender":"male|female|unknown"}],"geo":{"placeId":""}}',
            },
            { id: 'def_sc_usr', role: 'user', enabled: true, content: '当前用户：{{user}}\n剧情时钟：{{time}}\n货币：{{currency}}\n\n【本楼正文】\n{{floorText}}' },
        ],
        storyDigest: [
            {
                id: 'def_sd_sys', role: 'system', enabled: true,
                content: '你是剧情记忆压缩器。只基于给定有效楼层正文提炼关键事实，不推测、不补设定、不写金额明细。严格输出单个 JSON：{"text":"80~220字摘要，按时间顺序，含人物与关系变化"}',
            },
            { id: 'def_sd_usr', role: 'user', enabled: true, content: '剧情时间：{{time}}\n楼层范围：{{fromIdx}}~{{toIdx}}（当前 swipe：{{swipeKey}}）\n【有效正文】\n{{floorText}}' },
        ],
    };
}

export function getTaskPromptEntries(taskId) {
    const s = getSettings();
    if (!s.customPrompts || typeof s.customPrompts !== 'object') s.customPrompts = {};
    if (!Array.isArray(s.customPrompts[taskId]) || s.customPrompts[taskId].length === 0) {
        const defs = createDefaults();
        return deepClone(defs[taskId] || []);
    }
    return deepClone(s.customPrompts[taskId]);
}

export function saveTaskPromptEntries(taskId, entries) {
    const s = getSettings();
    if (!s.customPrompts || typeof s.customPrompts !== 'object') s.customPrompts = {};
    s.customPrompts[taskId] = deepClone(entries);
    saveSettings();
}

export function resetTaskPromptEntries(taskId) {
    const s = getSettings();
    if (s.customPrompts) delete s.customPrompts[taskId];
    saveSettings();
    return getTaskPromptEntries(taskId);
}

export function addPromptEntry(taskId, role = 'user', content = '') {
    const list = getTaskPromptEntries(taskId);
    list.push({ id: uid('pm'), role: role === 'system' ? 'system' : 'user', enabled: true, content });
    saveTaskPromptEntries(taskId, list);
    return list;
}

export function renderPromptMessages(taskId, vars = {}) {
    const entries = getTaskPromptEntries(taskId).filter((e) => e && e.enabled !== false && String(e.content || '').trim());
    return entries.map((e) => {
        let text = String(e.content || '');
        for (const [k, v] of Object.entries(vars)) {
            text = text.replaceAll(`{{${k}}}`, String(v ?? ''));
        }
        // 世界观术语表同源：启用且 glossary 域开时做用词替换；默认关时原样返回
        try { text = applyWorldGlossary(text); } catch { /* ignore */ }
        return { role: e.role === 'system' ? 'system' : 'user', content: text };
    });
}
