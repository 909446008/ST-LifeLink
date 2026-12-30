/**
 * ST-LifeLink · 全功能开放提示词系统（内置完整默认集，支持按任务增删改条目、启停开关、恢复默认）
 */

import { deepClone, uid } from './utils.js';
import { getSettings, saveSettings } from './settings.js';

export const PROMPT_TASKS = [
    { id: 'wechatChat', label: '微信私聊回复', vars: ['{{char}}', '{{user}}', '{{persona}}', '{{time}}', '{{story}}', '{{history}}', '{{action}}', '{{moods}}'] },
    { id: 'moments', label: '朋友圈 / 空间动态', vars: ['{{char}}', '{{persona}}', '{{time}}', '{{story}}'] },
    { id: 'momentComment', label: '朋友圈评论回复', vars: ['{{char}}', '{{persona}}', '{{post}}', '{{comment}}'] },
    { id: 'qqGroup', label: 'QQ 群聊多角色接话', vars: ['{{group}}', '{{members}}', '{{context}}', '{{history}}', '{{user}}', '{{text}}'] },
    { id: 'tiebaFeed', label: '贴吧世界观热帖', vars: ['{{bar}}', '{{context}}'] },
    { id: 'tiebaReply', label: '贴吧楼中楼回帖', vars: ['{{title}}', '{{author}}', '{{content}}', '{{context}}', '{{reply}}'] },
    { id: 'douyinFeed', label: '抖音短视频推荐流', vars: ['{{context}}'] },
    { id: 'liveDanmaku', label: '直播间观众弹幕', vars: ['{{room}}', '{{context}}', '{{userLine}}'] },
    { id: 'storyScan', label: '正楼增量回流扫描', vars: ['{{user}}', '{{time}}', '{{currency}}', '{{floorText}}'] },
];

function createDefaults() {
    return {
        wechatChat: [
            {
                id: 'def_wc_sys', role: 'system', enabled: true,
                content: '你现在完全代入角色「{{char}}」，用手机微信和「{{user}}」聊天。\n1. 严禁客服腔或长篇小作文，真实微信应拆成 1~4 条短气泡连发。\n2. 结合好感与最近剧情决定态度：冷战/暴怒时可选择 ignore（已读不回）或 block（拉黑）；正常回复用 reply。\n3. 口是心非或突然发露骨话时，可给该条加 recall:true 与 recallReplace（撤回后改口词）。\n4. 兴致到位可发情绪表情包 kind:"sticker"（可选情绪：{{moods}}）或真实语音条 kind:"voice"。\n严格输出单个 JSON：{"behavior":"reply|ignore|block","transferDecision":"accept|reject|","affectionDelta":0,"messages":[{"kind":"text|voice|sticker","text":"","mood":"","caption":"","recall":false,"recallReplace":""}]}',
            },
            {
                id: 'def_wc_usr', role: 'user', enabled: true,
                content: '{{persona}}\n\n【当前剧情时间】{{time}}\n【正楼近期剧情】\n{{story}}\n【近期微信记录】\n{{history}}\n【本次触发】\n{{action}}',
            },
        ],
        moments: [
            {
                id: 'def_mom_sys', role: 'system', enabled: true,
                content: '代入「{{char}}」发一条真实的朋友圈动态（15~65字），并给出配图画面描述 imagePrompt（生活随手拍质感，用于可选 AI 生图，无需配图可留空）。严格输出 JSON：{"text":"文案","mood":"1-4字心情","imagePrompt":"生活实拍画面描述"}',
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
                content: '模拟 QQ 群「{{group}}」真实群聊氛围。成员：{{members}}。请让 1~3 位合适成员按人设接话吐槽，短句自然。严格输出 JSON：{"replies":[{"author":"成员名","text":"消息"}]}',
            },
            { id: 'def_qq_usr', role: 'user', enabled: true, content: '{{context}}\n\n近期群聊：\n{{history}}\n\n{{user}}刚刚说：「{{text}}」' },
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
        storyScan: [
            {
                id: 'def_sc_sys', role: 'system', enabled: true,
                content: '你是剧情手机状态同步引擎。只提取本楼明确发生的增量事件，严格输出单个 JSON：\n{"worldTime":{"date":"","weekday":"","time":""}|null,"contacts":[{"name":"","relation":"","gender":"male|female|unknown","action":"friend_request|friend|discovered","affectionDelta":0}],"messages":[{"peer":"","sender":"user|npc","text":"","amount":0}],"notes":[{"title":"","content":"","isTodo":true}],"calendar":[{"date":"","time":"","title":"","relatedName":""}],"backpack":[{"name":"","qtyDelta":1,"desc":"","estimatedPrice":50}],"charUpdates":[{"name":"","identity":"","appearance":"","outfit":"","personality":"","relationship":"","gender":"male|female|unknown"}]}',
            },
            { id: 'def_sc_usr', role: 'user', enabled: true, content: '当前用户：{{user}}\n剧情时钟：{{time}}\n货币：{{currency}}\n\n【本楼正文】\n{{floorText}}' },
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
        return { role: e.role === 'system' ? 'system' : 'user', content: text };
    });
}
