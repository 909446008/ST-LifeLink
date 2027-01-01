/**
 * ST-LifeLink · 对外双向标准桥接层（window.STLifeLinkBridge）
 * 与 ST-BubbleSkin 真正对等互通：
 * - BubbleSkin 等扩展可调用 LifeLink 的独立模型池、独立生图接口、TTS/STT 配置与当前剧情时钟
 */

import { getSettings, saveSettings, LIFELINK_TASKS } from './settings.js';
import { getChatState } from './storage.js';
import { runLifeLinkAi } from './ai-router.js';
import { PROMPT_TASKS, getTaskPromptEntries, saveTaskPromptEntries, resetTaskPromptEntries } from './prompts.js';
import { generateSceneImage } from './media-store.js';
import { isIndependentTtsConfigured, speakViaIndependentTts, stopLocalTtsOnly } from './bridge-client.js';

const BRIDGE_VERSION = '2.7.0';
const BRIDGE_CAPABILITIES = Object.freeze(['ai', 'image', 'tts', 'worldTime', 'wallet', 'linkConfig', 'formFactor']);

// 功能开关目录：id / label / 读写路径（均为已存在的设置字段，不新增存储结构）
const LINK_FEATURE_CATALOG = Object.freeze([
    { id: 'proactive', label: '主动生态', get: (s) => Boolean(s.proactive?.enabled), set: (s, v) => { s.proactive = { ...(s.proactive || {}), enabled: v }; } },
    { id: 'danmaku', label: '轻弹幕播报', get: (s) => Boolean(s.danmaku?.enabled), set: (s, v) => { s.danmaku = { ...(s.danmaku || {}), enabled: v }; } },
    { id: 'storySync', label: '正文回流扫描', get: (s) => s.autoSyncFromStory !== false, set: (s, v) => { s.autoSyncFromStory = v; } },
    { id: 'storyInject', label: '动态注入正文', get: (s) => s.autoInjectToStory !== false, set: (s, v) => { s.autoInjectToStory = v; } },
    { id: 'worldProfile', label: '世界观自适应', get: (s) => Boolean(s.worldProfile?.enabled), set: (s, v) => { s.worldProfile = { ...(s.worldProfile || {}), enabled: v }; } },
    { id: 'chatTts', label: '自动朗读', get: (s) => Boolean(s.chatAutoTts), set: (s, v) => { s.chatAutoTts = v; } },
    { id: 'syncToBubbleSkin', label: '人物资料回传气泡美化', get: (s) => s.autoSyncToBubbleSkin !== false, set: (s, v) => { s.autoSyncToBubbleSkin = v; } },
]);

const LINK_TASK_EXTRA = Object.freeze([
    { id: 'friendRequest', label: '好友申请判定', tier: 'main' },
    { id: 'peerChat', label: '角色私下往来', tier: 'main' },
]);
const VALID_MODEL_REF = /^(|auto|__disabled__|st_quiet|bridge:[A-Za-z0-9_-]+|local:[A-Za-z0-9_-]+)$/;
let meetupOpsPromise = null;
function loadMeetupOps() {
    if (!meetupOpsPromise) meetupOpsPromise = import('./meetup-bridge-ops.js');
    return meetupOpsPromise;
}

export function installLifeLinkBridge() {
    if (typeof window === 'undefined') return null;
    const bridge = Object.freeze({
        version: BRIDGE_VERSION,
        capabilities: BRIDGE_CAPABILITIES,
        ready: true,
        listLocalAiProfiles: () => (getSettings().localAiProfiles || []).map((p) => ({
            id: p.id, name: p.name, apiUrl: p.apiUrl || '', model: p.model || '',
        })),
        callAi: (opts) => runLifeLinkAi(opts || {}),
        generateImage: (opts) => generateSceneImage(opts || {}),
        getTtsSettings: () => {
            const s = getSettings();
            return { mode: s.ttsMode, apiUrl: s.ttsApiUrl, femaleVoice: s.ttsFemaleVoice, maleVoice: s.ttsMaleVoice };
        },
        tts: Object.freeze({
            isConfigured: () => isIndependentTtsConfigured(),
            getConfig: () => {
                const s = getSettings();
                return { mode: s.ttsMode, apiUrl: s.ttsApiUrl || '', femaleVoice: s.ttsFemaleVoice || '', maleVoice: s.ttsMaleVoice || '' };
            },
            speak: (item) => speakViaIndependentTts(item || {}),
            stop: () => stopLocalTtsOnly(),
        }),
        getWorldTime: () => ({ ...(getChatState().worldTime || {}) }),
        getWallet: () => {
            const w = getChatState().wallet;
            return { currency: w.currency, balance: w.balance };
        },
        getFormFactor: () => {
            const el = typeof document !== 'undefined' ? document.getElementById('ll-overlay') : null;
            const cls = String(el?.className || '');
            if (cls.includes('ll-mode-phone')) return 'phone';
            if (cls.includes('ll-mode-tablet')) return 'tablet';
            if (cls.includes('ll-mode-desktop')) return 'desktop';
            return '';
        },
        getLinkTaskCatalog: () => [
            ...LIFELINK_TASKS.map((t) => ({ id: t.id, label: t.label, tier: t.tier })),
            ...LINK_TASK_EXTRA.map((t) => ({ ...t })),
        ],
        getLinkTaskRoute: (taskId) => {
            const s = getSettings();
            return { mode: s.modelRoutingMode || 'split', ref: s.taskModelRefs?.[String(taskId || '')] || '' };
        },
        setLinkTaskRoute: (taskId, modelRef) => {
            const id = String(taskId || '');
            const ref = String(modelRef || '');
            if (!VALID_MODEL_REF.test(ref)) return false;
            const catalog = [...LIFELINK_TASKS, ...LINK_TASK_EXTRA];
            if (!catalog.some((t) => t.id === id)) return false;
            const s = getSettings();
            if (!s.taskModelRefs) s.taskModelRefs = {};
            if (ref) {
                s.taskModelRefs[id] = ref;
                if (s.modelRoutingMode !== 'custom') s.modelRoutingMode = 'custom';
            } else {
                delete s.taskModelRefs[id];
            }
            saveSettings();
            return true;
        },
        getLinkFeatureCatalog: () => {
            const s = getSettings();
            return LINK_FEATURE_CATALOG.map((f) => ({ id: f.id, label: f.label, enabled: f.get(s) }));
        },
        setLinkFeature: (featureId, enabled) => {
            const hit = LINK_FEATURE_CATALOG.find((f) => f.id === String(featureId || ''));
            if (!hit) return false;
            const s = getSettings();
            hit.set(s, Boolean(enabled));
            saveSettings();
            return true;
        },
        resolveLinkContact: (nameOrNorm) => {
            const key = String(nameOrNorm || '').trim().toLowerCase();
            if (!key) return null;
            const st = getChatState();
            const c = (st.contacts || []).find((x) =>
                String(x.norm || '').toLowerCase() === key
                || String(x.name || '').toLowerCase() === key
                || String(x.name || '').trim() === String(nameOrNorm || '').trim());
            if (!c) return null;
            return { norm: c.norm || key, name: c.name, status: c.status || 'discovered' };
        },
        /** 只打开会话并带草稿，绝不自动发送；具体会话定位经 stll:open-chat 事件交给外壳 */
        openChatWith: (nameOrNorm, { draft = '', app = 'wechat' } = {}) => {
            const contact = bridge.resolveLinkContact(nameOrNorm);
            const norm = contact?.norm || String(nameOrNorm || '').trim().toLowerCase();
            const targetApp = app === 'qq' ? 'qq' : 'wechat';
            const detail = { norm, name: contact?.name || String(nameOrNorm || ''), app: targetApp, draft: String(draft || '').slice(0, 500), autoSend: false };
            if (!norm) return { ok: false, reason: '缺少联系人', ...detail };
            try { window.dispatchEvent(new CustomEvent('stll:open-chat', { detail })); } catch { /* ignore */ }
            try {
                import('./ui-shell.js').then((m) => {
                    if (typeof m.openLifeLinkShell === 'function') m.openLifeLinkShell(targetApp);
                }).catch(() => {});
            } catch { /* ignore */ }
            try {
                const appBtn = document.querySelector(`#ll-overlay [data-open-app="${targetApp}"]`);
                if (appBtn) appBtn.click();
                const row = Array.from(document.querySelectorAll('#ll-overlay [data-peer]'))
                    .find((el) => String(el.dataset.peer || '').toLowerCase() === norm);
                if (row) row.click();
                const input = document.getElementById('ll-c-in');
                if (input && detail.draft && !input.value.trim()) input.value = detail.draft;
            } catch { /* ignore */ }
            return { ok: true, ...detail };
        },
        /** 双装联动「约 TA」：只读地点表 / 发位置对话框 / 结构化日历赴约，均不自动发送 */
        listLinkPromptTasks: () => PROMPT_TASKS.map((t) => ({ id: t.id, label: t.label })),
        getLinkPromptEntries: (taskId) => getTaskPromptEntries(String(taskId || '')),
        saveLinkPromptEntries: (taskId, entries) => { saveTaskPromptEntries(String(taskId || ''), Array.isArray(entries) ? entries : []); return true; },
        resetLinkPromptEntries: (taskId) => { resetTaskPromptEntries(String(taskId || '')); return true; },
        listPlaces: async () => {
            try { return (await loadMeetupOps()).listMeetupPlaces(); } catch { return []; }
        },
        openShareLocation: async (nameOrNorm, opts = {}) => {
            try { return await (await loadMeetupOps()).openShareLocation(nameOrNorm, opts || {}); }
            catch (err) { return { ok: false, reason: err?.message || '发位置失败' }; }
        },
        planMeetup: async (nameOrNorm, opts = {}) => {
            try { return await (await loadMeetupOps()).planMeetup(nameOrNorm, opts || {}); }
            catch (err) { return { ok: false, reason: err?.message || '赴约安排失败' }; }
        },
        /** 好友申请：走 D30 剧情时钟冷却，AI 判定仍由 friendRequest 任务处理 */
        requestFriend: async (nameOrNorm, { note = '', affection = 50, platform = 'wechat' } = {}) => {
            try {
                const mod = await import('./social-relations.js');
                const r = mod.sendFriendRequest(nameOrNorm, { note: String(note || '').slice(0, 120), platform });
                if (r?.ok) {
                    // D37 闸门：等扫描排空后 AI 判定（降级按好感阈值），结果经 setRequestResult + stll:event 通知
                    // displayName 用 resolveLinkContact 查显示名（非归一化 norm），否则 AI 提示词丢角色人设
                    const contact = bridge.resolveLinkContact(nameOrNorm);
                    const displayName = contact?.name || nameOrNorm;
                    const wiring = await import('./gate-wiring.js');
                    wiring.enqueueFriendRequestJudge({ nameOrNorm: displayName, note: String(note || ''), affection, platform }, '');
                }
                return { ok: Boolean(r?.ok), cooling: Boolean(r?.cooling), reason: r?.reason || '' };
            } catch (err) {
                return { ok: false, cooling: false, reason: err?.message || '申请失败' };
            }
        },
    });
    window.STLifeLinkBridge = bridge;
    try { window.dispatchEvent(new CustomEvent('stll:bridge-ready', { detail: { version: BRIDGE_VERSION } })); } catch { /* ignore */ }
    return bridge;
}
