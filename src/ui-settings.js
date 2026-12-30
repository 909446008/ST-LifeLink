/**
 * ST-LifeLink · 设置页（分段子页签：通用 / 模型 / 语音 / 同步，零长滚屏、切换不跳顶）
 */

import { escapeHtml, bindSoftConfirm } from './utils.js';
import { getSettings, saveSettings, LIFELINK_TASKS, addLocalAiProfile, deleteLocalAiProfile, exportLifeLinkSettings } from './settings.js';
import { getChatState, createEmptyChatState } from './storage.js';
import { listAvailableModelChoices } from './ai-router.js';
import { getEffectiveMvuPaths, syncFromMvuToLifeLink } from './mvu-sync.js';
import { scanStoryFloorAndSync, syncPromptInjectionToST } from './story-sync.js';
import { hasBubbleBridge, speakViaTts, stopTtsPlayback } from './bridge-client.js';
import { getVoiceCacheStats, clearAllVoiceBlobs } from './audio-store.js';
import { formatFileSize } from './media-attach.js';

let activeSettingsTab = 'general'; // general | model | voice | sync

export function renderSettingsApp(root, { rerender, notify }) {
    const s = getSettings();
    root.innerHTML = `
        <div class="ll-set-wrap">
            <div class="ll-set-nav">
                <button type="button" class="${activeSettingsTab === 'general' ? 'active' : ''}" data-st="general">外观与通用</button>
                <button type="button" class="${activeSettingsTab === 'model' ? 'active' : ''}" data-st="model">模型路由</button>
                <button type="button" class="${activeSettingsTab === 'voice' ? 'active' : ''}" data-st="voice">语音与转写</button>
                <button type="button" class="${activeSettingsTab === 'sync' ? 'active' : ''}" data-st="sync">正楼与 MVU</button>
            </div>
            <div class="ll-pane" id="ll-set-body"></div>
        </div>
    `;
    root.querySelectorAll('[data-st]').forEach((b) => {
        b.onclick = () => { activeSettingsTab = b.dataset.st; renderSettingsApp(root, { rerender, notify }); };
    });
    const body = root.querySelector('#ll-set-body');
    const localRerender = () => renderSettingsApp(root, { rerender, notify });

    if (activeSettingsTab === 'general') {
        body.innerHTML = `
            <div class="ll-card-col ll-form-grid">
                <div class="ll-pane-head"><b>界面外观</b><span class="ll-chip">${hasBubbleBridge() ? '已联动 BubbleSkin' : '独立运行'}</span></div>
                <div class="ll-field">
                    <span>皮肤主题</span>
                    <div class="ll-seg" id="ll-g-skin" style="grid-template-columns:1fr 1fr;">
                        <button type="button" class="${(s.panelSkinMode || 'host') !== 'builtin' ? 'active' : ''}" data-sk="host">跟随酒馆</button>
                        <button type="button" class="${s.panelSkinMode === 'builtin' ? 'active' : ''}" data-sk="builtin">内置苹果风</button>
                    </div>
                </div>
                <div class="ll-field">
                    <span>聊天气泡</span>
                    <div class="ll-seg" id="ll-g-bbl" style="grid-template-columns:1fr 1fr;">
                        <button type="button" class="${s.chatBubbleTheme === 'bubbleskin' ? 'active' : ''}" data-bb="bubbleskin">联动气泡皮肤</button>
                        <button type="button" class="${s.chatBubbleTheme === 'native' ? 'active' : ''}" data-bb="native">原生简洁</button>
                    </div>
                </div>
                <label class="ll-chk"><input type="checkbox" id="ll-g-fab" ${s.fabVisible !== false ? 'checked' : ''}/> 显示悬浮球入口</label>
                <label class="ll-chk"><input type="checkbox" id="ll-g-notif" ${s.enableNotifications ? 'checked' : ''}/> 顶部轻通知横幅</label>
            </div>
            <div class="ll-card-col">
                <b>会话数据</b>
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                    <button type="button" class="ll-btn-xs" id="ll-s-exp">导出脱敏配置</button>
                    <button type="button" class="ll-btn-xs" id="ll-s-resetpos">重置窗口位置</button>
                    <button type="button" class="ll-btn-xs ll-btn-danger" id="ll-s-reset">重置当前会话手机</button>
                </div>
            </div>
        `;
        body.querySelectorAll('#ll-g-skin button').forEach((b) => { b.onclick = () => { s.panelSkinMode = b.dataset.sk; saveSettings(); rerender(); }; });
        body.querySelectorAll('#ll-g-bbl button').forEach((b) => { b.onclick = () => { s.chatBubbleTheme = b.dataset.bb; saveSettings(); localRerender(); }; });
        body.querySelector('#ll-g-fab').onchange = (e) => { s.fabVisible = e.target.checked; saveSettings(); rerender(); };
        body.querySelector('#ll-g-notif').onchange = (e) => { s.enableNotifications = e.target.checked; saveSettings(); };
        body.querySelector('#ll-s-resetpos').onclick = () => { s.shellBounds = null; saveSettings(); rerender(); notify('已恢复默认窗口尺寸'); };
        body.querySelector('#ll-s-exp').onclick = () => {
            const blob = new Blob([JSON.stringify(exportLifeLinkSettings(), null, 2)], { type: 'application/json' });
            const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'ST-LifeLink-config.json'; a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1500);
            notify('已导出脱敏配置');
        };
        bindSoftConfirm(body.querySelector('#ll-s-reset'), () => {
            Object.assign(getChatState(), createEmptyChatState());
            saveSettings(); syncPromptInjectionToST(); rerender(); notify('当前会话手机已重置');
        });
        return;
    }

    if (activeSettingsTab === 'model') {
        const choices = listAvailableModelChoices();
        const optsHtml = (cur) => choices.map((c) => `<option value="${escapeHtml(c.value)}" ${c.value === cur ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('');
        body.innerHTML = `
            <div class="ll-card-col ll-form-grid">
                <div class="ll-seg" id="ll-s-rmode">
                    <button type="button" class="${s.modelRoutingMode === 'unified' ? 'active' : ''}" data-m="unified">一键统一</button>
                    <button type="button" class="${s.modelRoutingMode === 'split' ? 'active' : ''}" data-m="split">主副分流</button>
                    <button type="button" class="${s.modelRoutingMode === 'custom' ? 'active' : ''}" data-m="custom">按功能单配</button>
                </div>
                <div id="ll-s-rbody" class="ll-form-grid"></div>
            </div>
            <div class="ll-card-col">
                <div class="ll-pane-head"><b>独立模型池 (${s.localAiProfiles.length})</b><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-s-add-ai">新增</button></div>
                <div id="ll-s-local-ai" class="ll-list"></div>
            </div>
        `;
        body.querySelectorAll('#ll-s-rmode button').forEach((b) => { b.onclick = () => { s.modelRoutingMode = b.dataset.m; saveSettings(); localRerender(); }; });
        const rbody = body.querySelector('#ll-s-rbody');
        if (s.modelRoutingMode === 'unified') {
            rbody.innerHTML = `<div class="ll-field"><span>全局模型</span><select class="ll-select" id="ll-r-uni">${optsHtml(s.unifiedModelRef)}</select></div>`;
            rbody.querySelector('#ll-r-uni').onchange = (e) => { s.unifiedModelRef = e.target.value; saveSettings(); };
        } else if (s.modelRoutingMode === 'split') {
            rbody.innerHTML = `
                <div class="ll-field"><span>文笔主模型（聊天/社区）</span><select class="ll-select" id="ll-r-main">${optsHtml(s.mainModelRef)}</select></div>
                <div class="ll-field"><span>轻量快模型（扫描/估价）</span><select class="ll-select" id="ll-r-lite">${optsHtml(s.liteModelRef)}</select></div>
            `;
            rbody.querySelector('#ll-r-main').onchange = (e) => { s.mainModelRef = e.target.value; saveSettings(); };
            rbody.querySelector('#ll-r-lite').onchange = (e) => { s.liteModelRef = e.target.value; saveSettings(); };
        } else {
            rbody.innerHTML = LIFELINK_TASKS.map((t) => `<div class="ll-field"><span>${t.label}</span><select class="ll-select ll-r-task" data-t="${t.id}">${optsHtml(s.taskModelRefs[t.id] || 'auto')}</select></div>`).join('');
            rbody.querySelectorAll('.ll-r-task').forEach((sel) => { sel.onchange = () => { s.taskModelRefs[sel.dataset.t] = sel.value; saveSettings(); }; });
        }
        body.querySelector('#ll-s-add-ai').onclick = () => {
            const name = window.prompt('方案名称：', `独立模型 ${s.localAiProfiles.length + 1}`);
            if (!name) return;
            const apiUrl = window.prompt('OpenAI 兼容接口地址：', '') || '';
            const model = window.prompt('模型 ID：', '') || '';
            const apiKey = window.prompt('API Key（可留空）：', '') || '';
            addLocalAiProfile({ name, apiUrl, model, apiKey }); localRerender();
        };
        const localBox = body.querySelector('#ll-s-local-ai');
        if (s.localAiProfiles.length === 0) localBox.innerHTML = '<div class="ll-empty-sm">默认自动复用 BubbleSkin 模型池</div>';
        else s.localAiProfiles.forEach((p) => {
            const row = document.createElement('div'); row.className = 'll-card-row';
            row.innerHTML = `<div class="ll-row-main"><b>${escapeHtml(p.name)}</b><small>${escapeHtml(p.model || p.apiUrl || '未配置')}</small></div><button type="button" class="ll-btn-xs ll-btn-danger">删除</button>`;
            bindSoftConfirm(row.querySelector('.ll-btn-danger'), () => { deleteLocalAiProfile(p.id); localRerender(); });
            localBox.appendChild(row);
        });
        return;
    }

    if (activeSettingsTab === 'voice') {
        body.innerHTML = `
            <div class="ll-card-col ll-form-grid">
                <div class="ll-pane-head"><b>语音播报（TTS）</b><div style="display:flex; gap:6px;"><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-s-ttstest">试听</button><button type="button" class="ll-btn-xs" id="ll-s-ttsstop">停止</button></div></div>
                <div class="ll-seg" id="ll-s-ttsmode">
                    <button type="button" class="${(s.ttsMode || 'bridge') === 'bridge' ? 'active' : ''}" data-tm="bridge">跟随 BubbleSkin</button>
                    <button type="button" class="${s.ttsMode === 'independent' ? 'active' : ''}" data-tm="independent">独立接口</button>
                    <button type="button" class="${s.ttsMode === 'browser' ? 'active' : ''}" data-tm="browser">浏览器内置</button>
                </div>
                ${s.ttsMode === 'independent' ? `
                    <div style="display:flex; gap:5px; flex-wrap:wrap;">
                        <button type="button" class="ll-btn-xs ll-tts-pre" data-u="/_edgetts/v1/audio/speech">云酒馆同源</button>
                        <button type="button" class="ll-btn-xs ll-tts-pre" data-u="https://tts.apizy.icu/v1/audio/speech">私有域名 (APK推荐)</button>
                    </div>
                    <div class="ll-field"><span>TTS 接口地址</span><input class="ll-input" id="ll-s-ttsurl" placeholder="https://tts.apizy.icu/v1/audio/speech" value="${escapeHtml(s.ttsApiUrl || '')}" /></div>
                    <div class="ll-field"><span>API Key（手机 APK 跨站必填）</span><input class="ll-input" type="password" id="ll-s-ttskey" placeholder="从 tts.apizy.icu 控制台复制" value="${escapeHtml(s.ttsApiKey || '')}" /></div>
                ` : ''}
                <div class="ll-status-line" id="ll-tts-status"></div>
            </div>

            <div class="ll-card-col ll-form-grid">
                <b>语音输入转写（STT）</b>
                <div class="ll-seg" id="ll-s-stteng">
                    <button type="button" class="${s.sttEngine === 'browser' ? 'active' : ''}" data-se="browser">浏览器识别</button>
                    <button type="button" class="${(s.sttEngine || 'auto') === 'auto' ? 'active' : ''}" data-se="auto">自动双轨</button>
                    <button type="button" class="${s.sttEngine === 'whisper' ? 'active' : ''}" data-se="whisper">Whisper</button>
                </div>
                ${s.sttEngine !== 'browser' ? `
                    <div style="display:flex; gap:5px; flex-wrap:wrap;">
                        <button type="button" class="ll-btn-xs ll-stt-pre" data-u="/_whisper/v1/audio/transcriptions" data-m="whisper-large-v3-turbo">云酒馆同源</button>
                        <button type="button" class="ll-btn-xs ll-stt-pre" data-u="https://whisper.apizy.icu/v1/audio/transcriptions" data-m="whisper-large-v3-turbo">私有域名 (APK)</button>
                        <button type="button" class="ll-btn-xs ll-stt-pre" data-u="https://api.groq.com/openai/v1/audio/transcriptions" data-m="whisper-large-v3-turbo">Groq</button>
                        <button type="button" class="ll-btn-xs ll-stt-pre" data-u="https://api.siliconflow.cn/v1/audio/transcriptions" data-m="FunAudioLLM/SenseVoiceSmall">硅基流动</button>
                    </div>
                    <div class="ll-field"><span>Whisper 接口地址</span><input class="ll-input" id="ll-s-stturl" value="${escapeHtml(s.sttApiUrl || '')}" /></div>
                    <div class="ll-field"><span>模型与密钥</span><div style="display:flex; gap:6px;"><input class="ll-input" id="ll-s-sttmod" value="${escapeHtml(s.sttModel || 'whisper-large-v3-turbo')}" /><input class="ll-input" type="password" id="ll-s-sttkey" placeholder="API Key" value="${escapeHtml(s.sttApiKey || '')}" /></div></div>
                ` : ''}
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding-top:4px; border-top:1px solid var(--ll-border-soft);">
                    <small class="ll-muted" id="ll-s-audstat">统计中…</small>
                    <button type="button" class="ll-btn-xs ll-btn-danger" id="ll-s-audclr">清空语音缓存</button>
                </div>
            </div>
        `;
        const stLine = body.querySelector('#ll-tts-status');
        body.querySelectorAll('#ll-s-ttsmode button').forEach((b) => { b.onclick = () => { s.ttsMode = b.dataset.tm; saveSettings(); localRerender(); }; });
        body.querySelectorAll('.ll-tts-pre').forEach((b) => { b.onclick = () => { s.ttsApiUrl = b.dataset.u; saveSettings(); localRerender(); }; });
        const uIn = body.querySelector('#ll-s-ttsurl'); if (uIn) uIn.onchange = (e) => { s.ttsApiUrl = e.target.value.trim(); saveSettings(); };
        const kIn = body.querySelector('#ll-s-ttskey'); if (kIn) kIn.onchange = (e) => { s.ttsApiKey = e.target.value.trim(); saveSettings(); };
        body.querySelector('#ll-s-ttsstop').onclick = () => { stopTtsPlayback(); stLine.textContent = '已停止'; stLine.className = 'll-status-line'; };
        body.querySelector('#ll-s-ttstest').onclick = () => {
            const t0 = performance.now();
            stLine.textContent = '正在请求语音…'; stLine.className = 'll-status-line';
            speakViaTts({
                name: '林晚', gender: 'female', text: '语音通道连接正常，现在可以开始聊天了。',
                onStart: () => { stLine.textContent = `播放中 · ${Math.round(performance.now() - t0)} ms`; stLine.className = 'll-status-line is-ok'; },
                onEnd: () => { if (stLine.classList.contains('is-ok')) stLine.textContent = '试听完成'; },
                onError: (err) => { stLine.textContent = `试听失败：${err?.message || '未知错误'}`; stLine.className = 'll-status-line is-err'; },
            });
        };

        body.querySelectorAll('#ll-s-stteng button').forEach((b) => { b.onclick = () => { s.sttEngine = b.dataset.se; saveSettings(); localRerender(); }; });
        body.querySelectorAll('.ll-stt-pre').forEach((b) => { b.onclick = () => { s.sttApiUrl = b.dataset.u; s.sttModel = b.dataset.m; saveSettings(); localRerender(); }; });
        const su = body.querySelector('#ll-s-stturl'); if (su) su.onchange = (e) => { s.sttApiUrl = e.target.value.trim(); saveSettings(); };
        const sm = body.querySelector('#ll-s-sttmod'); if (sm) sm.onchange = (e) => { s.sttModel = e.target.value.trim(); saveSettings(); };
        const sk = body.querySelector('#ll-s-sttkey'); if (sk) sk.onchange = (e) => { s.sttApiKey = e.target.value.trim(); saveSettings(); };
        const audStat = body.querySelector('#ll-s-audstat');
        const refreshAud = () => getVoiceCacheStats().then((i) => { if (audStat) audStat.textContent = `本地语音缓存：${i.count} 条 · ${formatFileSize(i.bytes)}`; });
        refreshAud();
        bindSoftConfirm(body.querySelector('#ll-s-audclr'), async () => { await clearAllVoiceBlobs(); notify('已清空浏览器本地语音缓存'); refreshAud(); });
        return;
    }

    // sync
    const mvu = getEffectiveMvuPaths();
    body.innerHTML = `
        <div class="ll-card-col">
            <b>正楼全双工同步</b>
            <label class="ll-chk"><input type="checkbox" id="ll-s-inj" ${s.autoInjectToStory ? 'checked' : ''}/> 下楼前注入手机近况</label>
            <label class="ll-chk"><input type="checkbox" id="ll-s-scan" ${s.autoSyncFromStory ? 'checked' : ''}/> 回楼后自动同步正楼动作</label>
            <label class="ll-chk"><input type="checkbox" id="ll-s-pushbs" ${s.autoSyncToBubbleSkin ? 'checked' : ''}/> 人物记忆自动回传 BubbleSkin</label>
            <div style="display:flex; gap:6px; margin-top:4px;">
                <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-s-scan-now">扫描最新楼层</button>
                <button type="button" class="ll-btn-xs" id="ll-s-mvu-now">同步 MVU 变量</button>
            </div>
        </div>
        <div class="ll-card-col ll-form-grid">
            <div class="ll-pane-head"><b>MVU / 状态栏路径映射</b><span class="ll-chip">${mvu.foundRoot ? '已探测变量源' : '未探测到变量'}</span></div>
            <label class="ll-chk"><input type="checkbox" id="ll-s-mvu-auto" ${s.mvuAutoDetect !== false ? 'checked' : ''}/> 自动识别常见键名</label>
            <label class="ll-chk"><input type="checkbox" id="ll-s-mvu-write" ${s.mvuAllowDirectWrite ? 'checked' : ''}/> 允许直写已绑定余额路径（默认软回写）</label>
            ${[['money', '余额路径', mvu.detected?.money], ['backpack', '背包路径', mvu.detected?.backpack], ['affectionRoot', '好感/关系路径', mvu.detected?.affectionRoot], ['worldTime', '剧情时间路径', mvu.detected?.worldTime]].map(([k, lb, av]) => `
                <div class="ll-field"><span>${lb}</span><input class="ll-input ll-mvu-in" data-k="${k}" placeholder="${escapeHtml(av || '留空自动探测')}" value="${escapeHtml(s.mvuPathOverrides?.[k] || '')}" /></div>
            `).join('')}
        </div>
    `;
    body.querySelector('#ll-s-inj').onchange = (e) => { s.autoInjectToStory = e.target.checked; saveSettings(); syncPromptInjectionToST(); };
    body.querySelector('#ll-s-scan').onchange = (e) => { s.autoSyncFromStory = e.target.checked; saveSettings(); };
    body.querySelector('#ll-s-pushbs').onchange = (e) => { s.autoSyncToBubbleSkin = e.target.checked; saveSettings(); };
    body.querySelector('#ll-s-scan-now').onclick = async (e) => {
        const b = e.currentTarget; b.disabled = true; b.textContent = '扫描中…';
        try { const r = await scanStoryFloorAndSync({ floorIndex: null }); notify(r.parsed ? `同步完成（${r.applied || 0} 项）` : '暂无新增量'); rerender(); }
        catch (err) { notify(`扫描失败：${err.message}`, 'error'); }
        finally { b.disabled = false; b.textContent = '扫描最新楼层'; }
    };
    body.querySelector('#ll-s-mvu-now').onclick = () => { const r = syncFromMvuToLifeLink(); notify(r.synced ? `MVU 同步完成（${r.changes} 项）` : '未检测到 MVU 变量'); localRerender(); };
    body.querySelector('#ll-s-mvu-auto').onchange = (e) => { s.mvuAutoDetect = e.target.checked; saveSettings(); localRerender(); };
    body.querySelector('#ll-s-mvu-write').onchange = (e) => { s.mvuAllowDirectWrite = e.target.checked; saveSettings(); };
    body.querySelectorAll('.ll-mvu-in').forEach((inp) => { inp.onchange = () => { s.mvuPathOverrides[inp.dataset.k] = inp.value.trim(); saveSettings(); }; });
}
