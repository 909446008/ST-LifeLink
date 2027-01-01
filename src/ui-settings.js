/**
 * ST-LifeLink · 设置页（5 段清爽子页签：通用 / 模型 / 生图 / 提示词 / 语音与同步，零 window.prompt）
 */

import { escapeHtml, bindSoftConfirm } from './utils.js';
import { detectDeviceClass, readSharedFormFactor, resolveFormFactor } from './form-factor.js';
import { applyLifeLinkTheme } from './theme.js';
import { getSettings, saveSettings, LIFELINK_TASKS, addLocalAiProfile, deleteLocalAiProfile, exportLifeLinkSettings, importLifeLinkSettings } from './settings.js';
import { getChatState, createEmptyChatState, triggerSessionResetHooks } from './storage.js';
import { listAvailableModelChoices, fetchModelsForLocalProfile, testLocalAiProfile } from './ai-router.js';
import { getEffectiveMvuPaths, syncFromMvuToLifeLink } from './mvu-sync.js';
import { scanStoryFloorAndSync, syncPromptInjectionToST } from './story-sync.js';
import { hasBubbleBridge, getBubbleBridge, speakViaTts, stopTtsPlayback, getEffectiveLifeLinkTtsLabel } from './bridge-client.js';
import { listLocalAiCalls, clearLocalAiCalls } from './ai-call-log.js';
import { getVoiceCacheStats, clearAllVoiceBlobs } from './audio-store.js';
import { getMediaCacheStats, clearAllMediaBlobs } from './media-store.js';
import { formatFileSize } from './media-attach.js';
import { renderPromptsSettingsPane } from './ui-settings-prompts.js';
import { renderEcoSettingsPane } from './ui-settings-eco.js';
import { renderWorldSettingsPane } from './ui-settings-world.js';
import { refreshSyncPanel } from './ui-sync-panel.js';
import { enhanceCustomSelects } from './ui-select.js';

let activeSettingsTab = 'general'; // general | model | eco | image | prompts | voice
let liveSaveTimer = null;

const DEVICE_LABEL = Object.freeze({ phone: '手机', tablet: '平板', desktop: '电脑' });
const MODE_LABEL = Object.freeze({ auto: '自动', phone: '手机', tablet: '平板', desktop: '电脑' });
const MODE_RANK = Object.freeze({ phone: 0, tablet: 1, desktop: 2 });
const MODE_OPTIONS = Object.freeze(['auto', 'phone', 'tablet', 'desktop']);

function readSettingsFormFactor() {
    const shared = readSharedFormFactor();
    let deviceClass = 'desktop';
    if (shared && typeof shared.detectDeviceClass === 'function') {
        try { deviceClass = shared.detectDeviceClass(window); } catch { deviceClass = detectDeviceClass(window); }
    } else {
        deviceClass = detectDeviceClass(window);
    }
    if (!Object.prototype.hasOwnProperty.call(MODE_RANK, deviceClass)) deviceClass = 'desktop';
    const overlay = typeof document !== 'undefined' ? document.getElementById('ll-overlay') : null;
    const containerWidth = Number(overlay?.clientWidth) || Number(window.innerWidth) || 1280;
    let tier = resolveFormFactor({ deviceClass, containerWidth }).tier;
    if (deviceClass === 'tablet' && tier === 'phone') tier = 'tablet';
    return { deviceClass, containerWidth, tier };
}

function effectiveModeOf(deviceClass, tier, s) {
    const tierSafe = deviceClass === 'tablet' && tier === 'phone' ? 'tablet' : tier;
    if (s.lockDeviceMode) return tierSafe;
    const pref = s.shellMode || 'auto';
    if (Object.prototype.hasOwnProperty.call(MODE_RANK, pref)) {
        const rank = Math.min(MODE_RANK[pref], MODE_RANK[tierSafe]);
        return rank === 2 ? 'desktop' : rank === 1 ? 'tablet' : 'phone';
    }
    return tierSafe;
}

function bindLiveField(el, applyFn) {
    if (!el) return;
    el.addEventListener('input', () => {
        applyFn(el.value);
        if (liveSaveTimer) clearTimeout(liveSaveTimer);
        liveSaveTimer = setTimeout(() => { liveSaveTimer = null; saveSettings(); }, 250);
    });
    el.addEventListener('change', () => {
        if (liveSaveTimer) { clearTimeout(liveSaveTimer); liveSaveTimer = null; }
        applyFn(el.value);
        saveSettings();
    });
}

const DUAL_HIDDEN_TABS = ['model', 'image', 'prompts', 'voice'];

export function renderSettingsApp(root, { rerender, notify, onShellModeChanged }) {
    const prevBodyScroll = root.querySelector('#ll-set-body')?.scrollTop || 0;
    const s = getSettings();
    const bridged = hasBubbleBridge();
    if (bridged && DUAL_HIDDEN_TABS.includes(activeSettingsTab)) activeSettingsTab = 'general';
    const tabs = bridged
        ? [['general', '通用'], ['eco', '生态'], ['world', '世界观']]
        : [['general', '通用'], ['model', '模型'], ['eco', '生态'], ['world', '世界观'], ['image', '生图'], ['prompts', '提示词'], ['voice', '语音与同步'], ['log', '调用日志']];
    root.innerHTML = `
        <div class="ll-set-wrap">
            <div class="ll-set-nav">
                ${tabs.map(([id, label]) => `<button type="button" class="${activeSettingsTab === id ? 'active' : ''}" data-st="${id}">${label}</button>`).join('')}
                <div class="ll-set-nav-foot" id="ll-set-nav-foot"></div>
            </div>
            <div class="ll-pane" id="ll-set-body"></div>
        </div>
    `;
    root.querySelectorAll('[data-st]').forEach((b) => {
        b.onclick = () => { activeSettingsTab = b.dataset.st; renderSettingsApp(root, { rerender, notify, onShellModeChanged }); };
    });
    {
        const nf = root.querySelector('#ll-set-nav-foot');
        if (nf) {
            const nff = readSettingsFormFactor();
            const navEff = effectiveModeOf(nff.deviceClass, nff.tier, s);
            const navTag = s.lockDeviceMode ? '已锁定' : (s.shellMode && s.shellMode !== 'auto' ? '预览' : '自动');
            nf.textContent = `形态：${MODE_LABEL[navEff] || '电脑'}（${navTag}）`;
        }
    }
    const body = root.querySelector('#ll-set-body');
    const localRerender = () => {
        const keepTop = body.scrollTop;
        renderSettingsApp(root, { rerender, notify, onShellModeChanged });
        const nextBody = root.querySelector('#ll-set-body');
        if (nextBody && keepTop > 0) nextBody.scrollTop = keepTop;
    };
    if (prevBodyScroll > 0) requestAnimationFrame(() => { body.scrollTop = prevBodyScroll; });

    if (activeSettingsTab === 'general') {
        const ff = readSettingsFormFactor();
        const devLabel = DEVICE_LABEL[ff.deviceClass] || '电脑';
        const effectiveMode = effectiveModeOf(ff.deviceClass, ff.tier, s);
        const effLabel = MODE_LABEL[effectiveMode] || '电脑';
        const devRank = MODE_RANK[ff.deviceClass];
        const rankToMode = (r) => (r === 2 ? 'desktop' : r === 1 ? 'tablet' : 'phone');
        const rawPref = MODE_OPTIONS.includes(s.shellMode) ? s.shellMode : 'auto';
        const curPref = s.lockDeviceMode ? 'auto'
            : rawPref === 'auto' ? 'auto' : rankToMode(Math.min(MODE_RANK[rawPref], MODE_RANK[ff.tier]));
        const modeButtonsHtml = MODE_OPTIONS.map((opt) => {
            const need = opt === 'auto' ? -1 : MODE_RANK[opt];
            const overDevice = need > devRank;
            const locked = Boolean(s.lockDeviceMode) && opt !== 'auto';
            const disabled = overDevice || locked;
            const active = opt === curPref;
            const title = overDevice ? `当前设备上限为${devLabel}，不可选择${MODE_LABEL[opt]}`
                : locked ? '已锁定为当前设备形态' : '';
            return `<button type="button" class="${active ? 'active' : ''}" data-sm="${opt}" ${disabled ? 'disabled' : ''}${title ? ` title="${escapeHtml(title)}"` : ''}>${MODE_LABEL[opt]}</button>`;
        }).join('');
        const ffNote = ff.deviceClass === 'desktop'
            ? '形态由设备与面板宽度自动判定（电脑 / 平板 / 手机），面板变窄会自动降档，无需手动设置。以下选项仅用于预览与排查。'
            : ff.deviceClass === 'tablet'
                ? '当前设备上限为平板，可选自动、手机、平板，更高档位不可用；面板变窄会自动降档。以下选项仅用于预览与排查。'
                : '当前设备上限为手机，仅可使用手机形态，更高档位不可用。以下选项仅用于预览与排查。';
        const lockNote = s.lockDeviceMode ? '已锁定为当前设备形态：忽略手动选项，按设备上限与面板宽度自动切换。' : '';
        const bridged = hasBubbleBridge();
        const b = bridged ? getBubbleBridge() : null;
        const charCount = bridged ? (b?.listCharacters?.()?.length || 0) : 0;
        const followBs = bridged && s.followBubbleTheme !== false;
        const linkTags = [];
        if (charCount > 0) linkTags.push(`${charCount} 角色`);
        if (followBs) linkTags.push('主题');
        if ((s.ttsMode || 'bridge') === 'bridge' && b?.tts?.isReady?.()) linkTags.push('语音');
        const linkBarHtml = bridged
            ? `<div class="ll-link-bar is-on"><span class="ll-link-main"><i class="ll-link-dot"></i>BubbleSkin</span><span class="ll-link-tags">${linkTags.map((t) => `<span class="ll-link-tag">${escapeHtml(t)}</span>`).join('') || '<span class="ll-link-tag">已连接</span>'}</span></div>`
            : `<div class="ll-link-bar"><span class="ll-link-main"><i class="ll-link-dot"></i>独立模式</span><span class="ll-link-tags"><span class="ll-link-tag">未连接 BubbleSkin</span></span></div>`;

        const appearanceFields = [
            bridged ? `<div class="ll-field"><span>外观同步</span><div class="ll-seg" id="ll-g-fbt" style="grid-template-columns:1fr 1fr;"><button type="button" class="${followBs ? 'active' : ''}" data-fb="1">跟随 BubbleSkin</button><button type="button" class="${!followBs ? 'active' : ''}" data-fb="0">独立设置</button></div></div>` : '',
            !followBs ? `<div class="ll-field"><span>皮肤主题</span><div class="ll-seg" id="ll-g-skin" style="grid-template-columns:1fr 1fr;"><button type="button" class="${(s.panelSkinMode || 'host') !== 'builtin' ? 'active' : ''}" data-sk="host">跟随酒馆</button><button type="button" class="${s.panelSkinMode === 'builtin' ? 'active' : ''}" data-sk="builtin">内置主题</button></div></div>` : '',
            bridged ? `<div class="ll-field"><span>聊天气泡</span><div class="ll-seg" id="ll-g-bbl" style="grid-template-columns:1fr 1fr;"><button type="button" class="${s.chatBubbleTheme === 'bubbleskin' ? 'active' : ''}" data-bb="bubbleskin">气泡皮肤</button><button type="button" class="${s.chatBubbleTheme === 'native' ? 'active' : ''}" data-bb="native">原生简洁</button></div></div>` : '',
        ].filter(Boolean).join('');

        body.innerHTML = `
            ${linkBarHtml}
            ${appearanceFields ? `<div class="ll-card-col ll-form-grid"><b>外观</b>${appearanceFields}</div>` : ''}
            <div class="ll-card-col ll-form-grid">
                <b>入口与通知</b>
                <label class="ll-chk"><input type="checkbox" id="ll-g-fab" ${s.fabVisible !== false ? 'checked' : ''}/> 显示悬浮球入口</label>
                <label class="ll-chk"><input type="checkbox" id="ll-g-notif" ${s.enableNotifications ? 'checked' : ''}/> 顶部轻通知横幅</label>
            </div>
            <details class="ll-adv" id="ll-g-adv">
                <summary class="ll-adv-sum"><span>高级 · 形态与诊断</span><b class="ll-adv-cur" id="ll-g-ff-effective">${escapeHtml(effLabel)}</b></summary>
                <div class="ll-adv-body">
                    <div class="ll-ff-inline">
                        <span>设备上限 <b id="ll-g-ff-device">${escapeHtml(devLabel)}</b></span>
                        <span>当前形态 <b>${escapeHtml(effLabel)}</b></span>
                        <span>面板宽度 <b id="ll-g-ff-width">${Math.round(ff.containerWidth)} px</b></span>
                    </div>
                    <div class="ll-ff-note" id="ll-g-ff-note">${escapeHtml(ffNote)}</div>
                    <div class="ll-field">
                        <span>预览形态</span>
                        <div class="ll-seg ll-seg-quad" id="ll-g-mode" role="group" aria-label="预览形态">${modeButtonsHtml}</div>
                    </div>
                    ${lockNote ? `<div class="ll-ff-note" id="ll-g-ff-locknote">${escapeHtml(lockNote)}</div>` : ''}
                    <label class="ll-chk"><input type="checkbox" id="ll-g-lockdev" ${s.lockDeviceMode ? 'checked' : ''}/> 锁定为当前设备形态</label>
                </div>
            </details>
            <div class="ll-card-col">
                <b>配置与数据</b>
                <div class="ll-btn-row">
                    <button type="button" class="ll-btn-xs" id="ll-s-imp">导入配置</button>
                    <button type="button" class="ll-btn-xs" id="ll-s-exp">导出配置</button>
                    <button type="button" class="ll-btn-xs" id="ll-s-resetpos">重置窗口尺寸</button>
                    <button type="button" class="ll-btn-xs ll-btn-danger" id="ll-s-reset">重置当前会话</button>
                </div>
            </div>
        `;
        body.querySelectorAll('#ll-g-fbt button').forEach((b) => {
            b.onclick = () => {
                s.followBubbleTheme = b.dataset.fb === '1';
                saveSettings();
                applyLifeLinkTheme(document.getElementById('ll-overlay'), document.getElementById('ll-fab'));
                localRerender();
            };
        });
        body.querySelectorAll('#ll-g-skin button').forEach((b) => {
            b.onclick = () => {
                s.panelSkinMode = b.dataset.sk;
                saveSettings();
                body.querySelectorAll('#ll-g-skin button').forEach((x) => x.classList.toggle('active', x.dataset.sk === s.panelSkinMode));
                applyLifeLinkTheme(document.getElementById('ll-overlay'), document.getElementById('ll-fab'));
            };
        });
        body.querySelectorAll('#ll-g-bbl button').forEach((b) => { b.onclick = () => { s.chatBubbleTheme = b.dataset.bb; saveSettings(); localRerender(); }; });
        const applyShellPref = () => {
            s.shellBounds = null;
            saveSettings();
            if (typeof onShellModeChanged === 'function') onShellModeChanged();
            else rerender();
        };
        body.querySelectorAll('#ll-g-mode button').forEach((b) => {
            if (b.disabled) return;
            b.onclick = () => {
                s.shellMode = b.dataset.sm;
                applyShellPref();
            };
        });
        body.querySelector('#ll-g-lockdev').onchange = (e) => {
            s.lockDeviceMode = e.target.checked;
            if (s.lockDeviceMode) s.shellMode = 'auto';
            applyShellPref();
        };
        body.querySelector('#ll-g-fab').onchange = (e) => {
            s.fabVisible = e.target.checked;
            saveSettings();
            const fab = document.getElementById('ll-fab');
            if (fab) fab.style.display = s.fabVisible !== false ? 'flex' : 'none';
        };
        body.querySelector('#ll-g-notif').onchange = (e) => { s.enableNotifications = e.target.checked; saveSettings(); };
        body.querySelector('#ll-s-resetpos').onclick = () => { s.shellBounds = null; saveSettings(); rerender(); notify('已恢复默认窗口尺寸'); };
        body.querySelector('#ll-s-exp').onclick = () => {
            const blob = new Blob([JSON.stringify(exportLifeLinkSettings(), null, 2)], { type: 'application/json' });
            const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'ST-LifeLink-config.json'; a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1500);
            notify('已导出脱敏配置');
        };
        bindSoftConfirm(body.querySelector('#ll-s-imp'), () => {
            const inp = document.createElement('input');
            inp.type = 'file';
            inp.accept = '.json,application/json';
            inp.onchange = async () => {
                const f = inp.files?.[0];
                if (!f) return;
                try {
                    importLifeLinkSettings(JSON.parse(await f.text()));
                    applyLifeLinkTheme(document.getElementById('ll-overlay'), document.getElementById('ll-fab'));
                    rerender();
                    notify('配置已导入（原配置已自动备份）');
                } catch (err) {
                    notify(`导入失败：${err.message}`, 'error');
                }
            };
            inp.click();
        }, { confirmText: '覆盖导入？' });
        bindSoftConfirm(body.querySelector('#ll-s-reset'), () => {
            Object.assign(getChatState(), createEmptyChatState());
            triggerSessionResetHooks();
            saveSettings(); syncPromptInjectionToST(); rerender(); notify('当前会话数据已重置');
        });
        return;
    }

    if (activeSettingsTab === 'eco') {
        renderEcoSettingsPane(body, { rerender, notify });
        return;
    }

    if (activeSettingsTab === 'world') {
        renderWorldSettingsPane(body, { notify, localRerender, rerender });
        return;
    }

    if (activeSettingsTab === 'model') {
        const choices = listAvailableModelChoices();
        const optsHtml = (cur) => choices.map((c) => `<option value="${escapeHtml(c.value)}" ${c.value === cur ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('');
        body.innerHTML = `
            <div class="ll-card-col ll-form-grid">
                <b>模型路由</b>
                <div class="ll-seg" id="ll-s-rmode">
                    <button type="button" class="${s.modelRoutingMode === 'unified' ? 'active' : ''}" data-m="unified">一键统一</button>
                    <button type="button" class="${s.modelRoutingMode === 'split' ? 'active' : ''}" data-m="split">主副分流</button>
                    <button type="button" class="${s.modelRoutingMode === 'custom' ? 'active' : ''}" data-m="custom">按功能单配</button>
                </div>
                <div id="ll-s-rbody" class="ll-form-grid"></div>
            </div>
            <div class="ll-card-col">
                <div class="ll-pane-head"><b>独立模型配置 (${s.localAiProfiles.length})</b><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-s-add-ai">新增方案</button></div>
                <div id="ll-s-local-ai" class="ll-list"></div>
            </div>
        `;
        body.querySelectorAll('#ll-s-rmode button').forEach((b) => { b.onclick = () => { s.modelRoutingMode = b.dataset.m; saveSettings(); localRerender(); }; });
        const rbody = body.querySelector('#ll-s-rbody');
        if (s.modelRoutingMode === 'unified') {
            rbody.innerHTML = `<div class="ll-field"><span>全局模型</span><select class="ll-select" id="ll-r-uni">${optsHtml(s.unifiedModelRef)}</select></div>`;
            rbody.querySelector('#ll-r-uni').onchange = (e) => { s.unifiedModelRef = e.target.value; saveSettings(); };
        } else if (s.modelRoutingMode === 'split') {
            rbody.innerHTML = `<div class="ll-field"><span>文笔主模型</span><select class="ll-select" id="ll-r-main">${optsHtml(s.mainModelRef)}</select></div><div class="ll-field"><span>轻量快模型</span><select class="ll-select" id="ll-r-lite">${optsHtml(s.liteModelRef)}</select></div>`;
            rbody.querySelector('#ll-r-main').onchange = (e) => { s.mainModelRef = e.target.value; saveSettings(); };
            rbody.querySelector('#ll-r-lite').onchange = (e) => { s.liteModelRef = e.target.value; saveSettings(); };
        } else {
            rbody.innerHTML = LIFELINK_TASKS.map((t) => `<div class="ll-field"><span>${t.label}</span><select class="ll-select ll-r-task" data-t="${t.id}">${optsHtml(s.taskModelRefs[t.id] || 'auto')}</select></div>`).join('');
            rbody.querySelectorAll('.ll-r-task').forEach((sel) => { sel.onchange = () => { s.taskModelRefs[sel.dataset.t] = sel.value; saveSettings(); }; });
        }
        body.querySelector('#ll-s-add-ai').onclick = () => { addLocalAiProfile({ name: `方案 ${s.localAiProfiles.length + 1}` }); localRerender(); };
        const localBox = body.querySelector('#ll-s-local-ai');
        if (s.localAiProfiles.length === 0) {
            localBox.innerHTML = '<div class="ll-empty-sm">暂无独立方案，默认复用 BubbleSkin 模型池</div>';
        } else {
            s.localAiProfiles.forEach((p) => {
                const card = document.createElement('div'); card.className = 'll-card-col ll-form-grid ll-subcard';
                card.innerHTML = `
                    <div class="ll-pane-head">
                        <input class="ll-input ll-input-inline" data-f="name" value="${escapeHtml(p.name)}" />
                        <div class="ll-btn-row">
                            <button type="button" class="ll-btn-xs" data-a="fetch">获取模型</button>
                            <button type="button" class="ll-btn-xs" data-a="test">测试连接</button>
                            <button type="button" class="ll-btn-xs ll-btn-danger" data-a="del">删除</button>
                        </div>
                    </div>
                    <div class="ll-field"><span>接口地址</span><input class="ll-input" data-f="apiUrl" placeholder="https://api.openai.com/v1" value="${escapeHtml(p.apiUrl || '')}" /></div>
                    <div class="ll-field"><span>API Key</span><input class="ll-input" type="password" data-f="apiKey" value="${escapeHtml(p.apiKey || '')}" /></div>
                    <div class="ll-field"><span>模型 ID</span><input class="ll-input" data-f="model" list="ll-dl-${p.id}" placeholder="输入或选择模型" value="${escapeHtml(p.model || '')}" /><datalist id="ll-dl-${p.id}">${(p.fetchedModels || []).map((m) => `<option value="${escapeHtml(m)}"></option>`).join('')}</datalist></div>
                    <div class="ll-status-line" data-st></div>
                `;
                const stEl = card.querySelector('[data-st]');
                card.querySelectorAll('[data-f]').forEach((inp) => { bindLiveField(inp, (v) => { p[inp.dataset.f] = v.trim(); }); });
                card.querySelector('[data-a="fetch"]').onclick = async () => {
                    stEl.textContent = '正在获取模型列表…'; stEl.className = 'll-status-line';
                    try {
                        const list = await fetchModelsForLocalProfile(p);
                        p.fetchedModels = list;
                        if (!p.model) p.model = list[0];
                        saveSettings();
                        stEl.textContent = `已获取 ${list.length} 个模型`; stEl.className = 'll-status-line is-ok';
                        localRerender();
                    } catch (err) { stEl.textContent = `获取失败：${err.message}`; stEl.className = 'll-status-line is-err'; }
                };
                card.querySelector('[data-a="test"]').onclick = async () => {
                    stEl.textContent = '测试连接中…'; stEl.className = 'll-status-line';
                    try { const r = await testLocalAiProfile(p); stEl.textContent = `已连接 · ${r.ms} ms`; stEl.className = 'll-status-line is-ok'; }
                    catch (err) { stEl.textContent = `连接失败：${err.message}`; stEl.className = 'll-status-line is-err'; }
                };
                bindSoftConfirm(card.querySelector('[data-a="del"]'), () => { deleteLocalAiProfile(p.id); localRerender(); });
                localBox.appendChild(card);
            });
        }
        enhanceCustomSelects(body);
        return;
    }

    if (activeSettingsTab === 'image') {
        const bridgeImgs = getBubbleBridge()?.listImageProfiles?.() || [];
        const ind = s.independentImage || (s.independentImage = { engine: 'metheus', apiUrl: '/_metheus/img/generate', apiKey: '', model: 'MOSS', width: 512, height: 512, steps: 4 });
        body.innerHTML = `
            <div class="ll-card-col ll-form-grid">
                <b>配图生图通道</b>
                <div class="ll-seg" id="ll-img-ch" style="grid-template-columns:1fr 1fr;">
                    <button type="button" class="${(s.imageChannel || 'bridge') === 'bridge' ? 'active' : ''}" data-ic="bridge">复用 BubbleSkin 生图</button>
                    <button type="button" class="${s.imageChannel === 'independent' ? 'active' : ''}" data-ic="independent">独立生图接口</button>
                </div>
                ${(s.imageChannel || 'bridge') === 'bridge' && bridgeImgs.length > 0 ? `
                    <div class="ll-field"><span>指定 BubbleSkin 引擎</span><select class="ll-select" id="ll-img-bp"><option value="">使用默认生图引擎</option>${bridgeImgs.map((x) => `<option value="${escapeHtml(x.id)}" ${s.bridgeImageProfileId === x.id ? 'selected' : ''}>${escapeHtml(x.name)}</option>`).join('')}</select></div>
                ` : ''}
                ${s.imageChannel === 'independent' ? `
                    <div class="ll-field"><span>引擎类型</span><select class="ll-select" id="ll-img-eng"><option value="metheus" ${ind.engine === 'metheus' ? 'selected' : ''}>Metheus-Qing</option><option value="openai" ${ind.engine === 'openai' ? 'selected' : ''}>OpenAI 兼容</option></select></div>
                    <div class="ll-field"><span>生图地址</span><input class="ll-input" id="ll-img-url" value="${escapeHtml(ind.apiUrl || '')}" /></div>
                    <div class="ll-field"><span>密钥 / Token</span><input class="ll-input" type="password" id="ll-img-key" value="${escapeHtml(ind.apiKey || '')}" /></div>
                    <div class="ll-field"><span>模型与步数</span><div style="display:flex; gap:6px;"><input class="ll-input" id="ll-img-mod" value="${escapeHtml(ind.model || '')}" /><input class="ll-input" type="number" id="ll-img-stp" style="width:78px;" value="${Number(ind.steps) || 4}" /></div></div>
                ` : ''}
                <div class="ll-field">
                    <span>每波自动生图上限（其余支持手动点图生成）</span>
                    <div class="ll-seg" id="ll-img-lim" style="grid-template-columns:repeat(4,1fr);">
                        ${[0, 1, 2, 3].map((n) => `<button type="button" class="${Number(s.autoGenImageLimit ?? 1) === n ? 'active' : ''}" data-n="${n}">${n === 0 ? '全手动' : `${n} 张`}</button>`).join('')}
                    </div>
                </div>
                <div style="display:flex; justify-content:space-between; align-items:center; padding-top:4px; border-top:1px solid var(--ll-border-soft);">
                    <small class="ll-muted" id="ll-img-stat">统计配图缓存中…</small>
                    <button type="button" class="ll-btn-xs ll-btn-danger" id="ll-img-clr">清空配图缓存</button>
                </div>
            </div>
        `;
        body.querySelectorAll('#ll-img-ch button').forEach((b) => { b.onclick = () => { s.imageChannel = b.dataset.ic; saveSettings(); localRerender(); }; });
        body.querySelectorAll('#ll-img-lim button').forEach((b) => { b.onclick = () => { s.autoGenImageLimit = Number(b.dataset.n); saveSettings(); localRerender(); }; });
        const bpSel = body.querySelector('#ll-img-bp'); if (bpSel) bpSel.onchange = (e) => { s.bridgeImageProfileId = e.target.value; saveSettings(); };
        const eSel = body.querySelector('#ll-img-eng'); if (eSel) eSel.onchange = (e) => { ind.engine = e.target.value; saveSettings(); };
        bindLiveField(body.querySelector('#ll-img-url'), (v) => { ind.apiUrl = v.trim(); });
        bindLiveField(body.querySelector('#ll-img-key'), (v) => { ind.apiKey = v.trim(); });
        bindLiveField(body.querySelector('#ll-img-mod'), (v) => { ind.model = v.trim(); });
        bindLiveField(body.querySelector('#ll-img-stp'), (v) => { ind.steps = Math.max(1, Number(v) || 4); });
        const imgStat = body.querySelector('#ll-img-stat');
        const refreshImgStat = () => getMediaCacheStats().then((i) => { if (imgStat) imgStat.textContent = `本地配图缓存：${i.count} 张 · ${formatFileSize(i.bytes)}`; });
        refreshImgStat();
        bindSoftConfirm(body.querySelector('#ll-img-clr'), async () => { await clearAllMediaBlobs(); notify('已清空配图缓存'); refreshImgStat(); });
        enhanceCustomSelects(body);
        return;
    }

    if (activeSettingsTab === 'prompts') {
        renderPromptsSettingsPane(body, { notify });
        return;
    }
    if (activeSettingsTab === 'log') {
        const logs = listLocalAiCalls();
        body.innerHTML = `<div class="ll-card-col ll-form-grid">
            <div class="ll-pane-head"><div><b>调用日志</b><span class="ll-chip" style="margin-left:6px;">${logs.length} 条</span></div><button type="button" class="ll-btn-xs" id="ll-log-clear">清空</button></div>
            <div class="ll-log-list">${logs.length ? logs.map((r) => `
                <details class="ll-log-item"><summary><b>${escapeHtml(r.task || '任务')}</b><span>${r.durationMs || 0} ms · ${r.inputTokens || 0} → ${r.outputTokens || 0} tok · ${r.status === 'error' ? '失败' : '成功'}</span></summary>
                <pre class="ll-log-code">【提示词】\n${escapeHtml((r.prompt || []).map((m) => `[${m.role || 'user'}]\n${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}`).join('\n\n'))}\n\n【回复】\n${escapeHtml(r.response || r.error || '')}</pre></details>`).join('') : '<div class="ll-empty-sm">暂无调用记录</div>'}</div>
        </div>`;
        body.querySelector('#ll-log-clear').onclick = () => { clearLocalAiCalls(); notify?.('已清空调用日志'); renderSettingsApp(root, { rerender, notify, onShellModeChanged }); };
        return;
    }

    // voice & sync
    const mvu = getEffectiveMvuPaths();
    body.innerHTML = `
        <div class="ll-card-col ll-form-grid">
            <div class="ll-pane-head">
                <div><b>语音播报（TTS）</b><span class="ll-chip" style="margin-left:6px;">${escapeHtml(getEffectiveLifeLinkTtsLabel())}</span></div>
                <div style="display:flex; gap:6px;"><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-s-ttstest">试听</button><button type="button" class="ll-btn-xs" id="ll-s-ttsstop">停止</button></div>
            </div>
            <div class="ll-seg" id="ll-s-ttsmode">
                <button type="button" class="${(s.ttsMode || 'bridge') === 'bridge' ? 'active' : ''}" data-tm="bridge">跟随 BubbleSkin</button>
                <button type="button" class="${s.ttsMode === 'independent' ? 'active' : ''}" data-tm="independent">独立接口</button>
                <button type="button" class="${s.ttsMode === 'browser' ? 'active' : ''}" data-tm="browser">浏览器内置</button>
            </div>
            ${s.ttsMode === 'independent' ? `
                <div style="display:flex; gap:5px; flex-wrap:wrap;"><button type="button" class="ll-btn-xs ll-tts-pre" data-u="/_edgetts/v1/audio/speech">同源代理</button><button type="button" class="ll-btn-xs ll-tts-pre" data-u="https://api.openai.com/v1/audio/speech">OpenAI 标准</button></div>
                <div class="ll-field"><span>TTS 接口地址</span><input class="ll-input" id="ll-s-ttsurl" placeholder="https://your-tts.example.com/v1/audio/speech" value="${escapeHtml(s.ttsApiUrl || '')}" /></div>
                <div class="ll-field"><span>API Key（跨站/APK 必填）</span><input class="ll-input" type="password" id="ll-s-ttskey" value="${escapeHtml(s.ttsApiKey || '')}" /></div>
            ` : ''}
            <div class="ll-status-line" id="ll-tts-status"></div>
            <label class="ll-chk"><input type="checkbox" id="ll-s-chattts" ${s.chatAutoTts ? 'checked' : ''}/> 微信 / QQ 收到回复自动朗读（当前聊天页生效）</label>
        </div>
        <div class="ll-card-col ll-form-grid">
            <b>语音转写（STT）与本地语音库</b>
            <div class="ll-seg" id="ll-s-stteng">
                <button type="button" class="${s.sttEngine === 'browser' ? 'active' : ''}" data-se="browser">浏览器识别</button>
                <button type="button" class="${(s.sttEngine || 'auto') === 'auto' ? 'active' : ''}" data-se="auto">自动双轨</button>
                <button type="button" class="${s.sttEngine === 'whisper' ? 'active' : ''}" data-se="whisper">Whisper</button>
            </div>
            ${s.sttEngine !== 'browser' ? `
                <div style="display:flex; gap:5px; flex-wrap:wrap;"><button type="button" class="ll-btn-xs ll-stt-pre" data-u="/_whisper/v1/audio/transcriptions" data-m="whisper-large-v3-turbo">同源代理</button><button type="button" class="ll-btn-xs ll-stt-pre" data-u="https://api.groq.com/openai/v1/audio/transcriptions" data-m="whisper-large-v3-turbo">Groq</button><button type="button" class="ll-btn-xs ll-stt-pre" data-u="https://api.siliconflow.cn/v1/audio/transcriptions" data-m="FunAudioLLM/SenseVoiceSmall">硅基流动</button><button type="button" class="ll-btn-xs ll-stt-pre" data-u="https://api.openai.com/v1/audio/transcriptions" data-m="whisper-1">OpenAI</button></div>
                <div class="ll-field"><span>Whisper 地址</span><input class="ll-input" id="ll-s-stturl" placeholder="https://your-whisper.example.com/v1/audio/transcriptions" value="${escapeHtml(s.sttApiUrl || '')}" /></div>
                <div class="ll-field"><span>模型与密钥</span><div style="display:flex; gap:6px;"><input class="ll-input" id="ll-s-sttmod" value="${escapeHtml(s.sttModel || '')}" /><input class="ll-input" type="password" id="ll-s-sttkey" placeholder="API Key" value="${escapeHtml(s.sttApiKey || '')}" /></div></div>
            ` : ''}
            <div style="display:flex; justify-content:space-between; align-items:center;"><small class="ll-muted" id="ll-s-audstat">统计中…</small><button type="button" class="ll-btn-xs ll-btn-danger" id="ll-s-audclr">清空语音缓存</button></div>
        </div>
        <div class="ll-card-col ll-form-grid">
            <div class="ll-pane-head"><b>正楼与 MVU 同步</b><span class="ll-chip">${mvu.foundRoot ? '已探测 MVU' : '无 MVU 变量'}</span></div>
            <label class="ll-chk"><input type="checkbox" id="ll-s-inj" ${s.autoInjectToStory ? 'checked' : ''}/> 下楼前注入手机近况</label>
            <label class="ll-chk"><input type="checkbox" id="ll-s-scan" ${s.autoSyncFromStory ? 'checked' : ''}/> 回楼后自动同步正楼动作</label>
            <label class="ll-chk"><input type="checkbox" id="ll-s-pushbs" ${s.autoSyncToBubbleSkin ? 'checked' : ''}/> 人物记忆自动回传 BubbleSkin</label>
            <label class="ll-chk"><input type="checkbox" id="ll-s-mvu-write" ${s.mvuAllowDirectWrite ? 'checked' : ''}/> 允许直写余额路径（默认软回写）</label>
            <div style="display:flex; gap:6px;"><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-s-scan-now">扫描最新楼层</button><button type="button" class="ll-btn-xs" id="ll-s-mvu-now">同步 MVU</button></div>
            <div class="ll-field"><span>重 Roll 对账</span><div class="ll-seg" id="ll-s-rollpol" style="grid-template-columns:repeat(3,1fr);">
                <button type="button" class="${(s.syncRollPolicy || 'ask') === 'ask' ? 'active' : ''}" data-rp="ask">每次询问</button>
                <button type="button" class="${s.syncRollPolicy === 'auto-revert' ? 'active' : ''}" data-rp="auto-revert">自动回退并重扫</button>
                <button type="button" class="${s.syncRollPolicy === 'notify' ? 'active' : ''}" data-rp="notify">只提醒，不处理</button>
            </div></div>
            <label class="ll-chk"><input type="checkbox" id="ll-s-syncpill" ${s.syncPanelVisible !== false ? 'checked' : ''}/> 显示同步状态与对账入口</label>
            ${[['money', '余额路径', mvu.detected?.money], ['backpack', '背包路径', mvu.detected?.backpack], ['affectionRoot', '好感路径', mvu.detected?.affectionRoot]].map(([k, lb, av]) => `<div class="ll-field"><span>${lb}</span><input class="ll-input ll-mvu-in" data-k="${k}" placeholder="${escapeHtml(av || '自动探测')}" value="${escapeHtml(s.mvuPathOverrides?.[k] || '')}" /></div>`).join('')}
        </div>
    `;
    const stLine = body.querySelector('#ll-tts-status');
    body.querySelectorAll('#ll-s-ttsmode button').forEach((b) => { b.onclick = () => { s.ttsMode = b.dataset.tm; saveSettings(); localRerender(); }; });
    body.querySelectorAll('.ll-tts-pre').forEach((b) => { b.onclick = () => { s.ttsApiUrl = b.dataset.u; saveSettings(); localRerender(); }; });
    bindLiveField(body.querySelector('#ll-s-ttsurl'), (v) => { s.ttsApiUrl = v.trim(); });
    bindLiveField(body.querySelector('#ll-s-ttskey'), (v) => { s.ttsApiKey = v.trim(); });
    body.querySelector('#ll-s-ttsstop').onclick = () => { stopTtsPlayback(); stLine.textContent = '已停止'; stLine.className = 'll-status-line'; };
    const chatTtsChk = body.querySelector('#ll-s-chattts');
    if (chatTtsChk) chatTtsChk.onchange = (e) => { s.chatAutoTts = e.target.checked; saveSettings(); };
    body.querySelector('#ll-s-ttstest').onclick = () => {
        const t0 = performance.now(); stLine.textContent = '请求语音中…'; stLine.className = 'll-status-line';
        speakViaTts({
            name: '林晚', gender: 'female', text: '语音通道连接正常。',
            onStart: () => { stLine.textContent = `播放中 · ${Math.round(performance.now() - t0)} ms`; stLine.className = 'll-status-line is-ok'; },
            onEnd: () => { if (stLine.classList.contains('is-ok')) stLine.textContent = '试听完成'; },
            onError: (err) => { stLine.textContent = `失败：${err?.message || '未知错误'}`; stLine.className = 'll-status-line is-err'; },
        });
    };
    body.querySelectorAll('#ll-s-stteng button').forEach((b) => { b.onclick = () => { s.sttEngine = b.dataset.se; saveSettings(); localRerender(); }; });
    body.querySelectorAll('.ll-stt-pre').forEach((b) => { b.onclick = () => { s.sttApiUrl = b.dataset.u; s.sttModel = b.dataset.m; saveSettings(); localRerender(); }; });
    bindLiveField(body.querySelector('#ll-s-stturl'), (v) => { s.sttApiUrl = v.trim(); });
    bindLiveField(body.querySelector('#ll-s-sttmod'), (v) => { s.sttModel = v.trim(); });
    bindLiveField(body.querySelector('#ll-s-sttkey'), (v) => { s.sttApiKey = v.trim(); });
    const audStat = body.querySelector('#ll-s-audstat');
    const refreshAud = () => getVoiceCacheStats().then((i) => { if (audStat) audStat.textContent = `本地语音缓存：${i.count} 条 · ${formatFileSize(i.bytes)}`; });
    refreshAud();
    bindSoftConfirm(body.querySelector('#ll-s-audclr'), async () => { await clearAllVoiceBlobs(); notify('已清空语音缓存'); refreshAud(); });
    body.querySelector('#ll-s-inj').onchange = (e) => { s.autoInjectToStory = e.target.checked; saveSettings(); syncPromptInjectionToST(); };
    body.querySelector('#ll-s-scan').onchange = (e) => { s.autoSyncFromStory = e.target.checked; saveSettings(); };
    body.querySelector('#ll-s-pushbs').onchange = (e) => { s.autoSyncToBubbleSkin = e.target.checked; saveSettings(); };
    body.querySelector('#ll-s-mvu-write').onchange = (e) => { s.mvuAllowDirectWrite = e.target.checked; saveSettings(); };
    body.querySelector('#ll-s-scan-now').onclick = async (e) => {
        const b = e.currentTarget; b.disabled = true; b.textContent = '扫描中…';
        try { const r = await scanStoryFloorAndSync({ floorIndex: null }); notify(r.parsed ? `同步完成（${r.applied || 0} 项）` : '暂无新增量'); rerender(); }
        catch (err) { notify(`扫描失败：${err.message}`, 'error'); }
        finally { b.disabled = false; b.textContent = '扫描最新楼层'; }
    };
    body.querySelector('#ll-s-mvu-now').onclick = () => { const r = syncFromMvuToLifeLink(); notify(r.synced ? `MVU 同步 ${r.changes} 项` : '未检测到 MVU 变量'); localRerender(); };
    body.querySelectorAll('#ll-s-rollpol button').forEach((b) => {
        b.onclick = () => {
            s.syncRollPolicy = b.dataset.rp;
            saveSettings();
            localRerender();
        };
    });
    body.querySelector('#ll-s-syncpill').onchange = (e) => {
        s.syncPanelVisible = e.target.checked;
        saveSettings();
        try { refreshSyncPanel(); } catch { /* ignore */ }
    };
    body.querySelectorAll('.ll-mvu-in').forEach((inp) => { bindLiveField(inp, (v) => { s.mvuPathOverrides[inp.dataset.k] = v.trim(); }); });
}
