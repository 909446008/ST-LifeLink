/**
 * ST-LifeLink · 设置页（三档模型路由、MVU 自动探测与路径覆写、全双工开关与数据管理）
 */

import { escapeHtml, bindSoftConfirm } from './utils.js';
import { getSettings, saveSettings, LIFELINK_TASKS, addLocalAiProfile, deleteLocalAiProfile, exportLifeLinkSettings } from './settings.js';
import { getChatState, createEmptyChatState } from './storage.js';
import { listAvailableModelChoices } from './ai-router.js';
import { getEffectiveMvuPaths, syncFromMvuToLifeLink } from './mvu-sync.js';
import { scanStoryFloorAndSync, syncPromptInjectionToST } from './story-sync.js';
import { hasBubbleBridge, speakViaTts } from './bridge-client.js';
import { getVoiceCacheStats, clearAllVoiceBlobs } from './audio-store.js';
import { formatFileSize } from './media-attach.js';

export function renderSettingsApp(root, { rerender, notify }) {
    const s = getSettings();
    const choices = listAvailableModelChoices();
    const mvu = getEffectiveMvuPaths();
    const optsHtml = (cur) => choices.map((c) => `<option value="${escapeHtml(c.value)}" ${c.value === cur ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('');

    root.innerHTML = `
        <div class="ll-pane">
            <div class="ll-pane-head">
                <b>设置</b>
                <span class="ll-chip">${hasBubbleBridge() ? '已联动 BubbleSkin' : '独立运行'}</span>
            </div>

            <div class="ll-sec-title">正楼双向同步</div>
            <div class="ll-card-col">
                <label class="ll-chk"><input type="checkbox" id="ll-s-inj" ${s.autoInjectToStory ? 'checked' : ''}/> 下楼前注入手机近况</label>
                <label class="ll-chk"><input type="checkbox" id="ll-s-scan" ${s.autoSyncFromStory ? 'checked' : ''}/> 回楼后自动同步正楼动作</label>
                <label class="ll-chk"><input type="checkbox" id="ll-s-pushbs" ${s.autoSyncToBubbleSkin ? 'checked' : ''}/> 人物档案自动回传 BubbleSkin</label>
                <label class="ll-chk"><input type="checkbox" id="ll-s-notif" ${s.enableNotifications ? 'checked' : ''}/> 顶部轻通知横幅</label>
                <div style="display:flex; gap:6px; margin-top:4px;">
                    <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-s-scan-now">扫描最新楼层</button>
                    <button type="button" class="ll-btn-xs" id="ll-s-mvu-now">同步 MVU 变量</button>
                </div>
            </div>

            <div class="ll-sec-title">模型路由</div>
            <div class="ll-card-col">
                <div class="ll-seg" id="ll-s-rmode">
                    <button type="button" class="${s.modelRoutingMode === 'unified' ? 'active' : ''}" data-m="unified">一键统一</button>
                    <button type="button" class="${s.modelRoutingMode === 'split' ? 'active' : ''}" data-m="split">主副分流</button>
                    <button type="button" class="${s.modelRoutingMode === 'custom' ? 'active' : ''}" data-m="custom">按功能单配</button>
                </div>
                <div id="ll-s-rbody" class="ll-form-grid"></div>
                <div style="display:flex; justify-content:space-between; align-items:center; margin-top:4px;">
                    <small class="ll-muted">独立模型 (${s.localAiProfiles.length})</small>
                    <button type="button" class="ll-btn-xs" id="ll-s-add-ai">添加独立模型</button>
                </div>
                <div id="ll-s-local-ai"></div>
            </div>

            <div class="ll-sec-title">MVU / 状态栏映射（${mvu.foundRoot ? '已探测变量源' : '当前会话无变量源'}）</div>
            <div class="ll-card-col ll-form-grid">
                <label class="ll-chk"><input type="checkbox" id="ll-s-mvu-auto" ${s.mvuAutoDetect !== false ? 'checked' : ''}/> 自动识别常见键名</label>
                <label class="ll-chk"><input type="checkbox" id="ll-s-mvu-write" ${s.mvuAllowDirectWrite ? 'checked' : ''}/> 允许直写已绑定余额路径（默认软回写）</label>
                ${[
                    ['money', '余额路径', mvu.detected?.money],
                    ['backpack', '背包路径', mvu.detected?.backpack],
                    ['affectionRoot', '好感/关系路径', mvu.detected?.affectionRoot],
                    ['worldTime', '剧情时间路径', mvu.detected?.worldTime],
                ].map(([k, lb, autoVal]) => `
                    <div class="ll-field">
                        <span>${lb}</span>
                        <input class="ll-input ll-mvu-in" data-k="${k}" placeholder="${escapeHtml(autoVal || '留空自动探测')}" value="${escapeHtml(s.mvuPathOverrides?.[k] || '')}" />
                    </div>
                `).join('')}
            </div>

            <div class="ll-sec-title">语音通道</div>
            <div class="ll-card-col ll-form-grid">
                <div class="ll-seg" id="ll-s-ttsmode">
                    <button type="button" class="${(s.ttsMode || 'bridge') === 'bridge' ? 'active' : ''}" data-tm="bridge">跟随 BubbleSkin</button>
                    <button type="button" class="${s.ttsMode === 'independent' ? 'active' : ''}" data-tm="independent">独立接口</button>
                    <button type="button" class="${s.ttsMode === 'browser' ? 'active' : ''}" data-tm="browser">浏览器内置</button>
                </div>
                ${s.ttsMode === 'independent' ? `
                    <div class="ll-field"><span>TTS 接口地址</span><input class="ll-input" id="ll-s-ttsurl" placeholder="https://tts.apizy.icu/v1/audio/speech" value="${escapeHtml(s.ttsApiUrl || '')}" /></div>
                    <div class="ll-field"><span>API Key（同源可留空）</span><input class="ll-input" type="password" id="ll-s-ttskey" value="${escapeHtml(s.ttsApiKey || '')}" /></div>
                ` : ''}
                <div><button type="button" class="ll-btn-xs" id="ll-s-ttstest">试听语音</button></div>
            </div>

            <div class="ll-sec-title">语音输入与本地音频缓存</div>
            <div class="ll-card-col ll-form-grid">
                <div class="ll-seg" id="ll-s-stteng">
                    <button type="button" class="${s.sttEngine === 'browser' ? 'active' : ''}" data-se="browser">浏览器识别</button>
                    <button type="button" class="${(s.sttEngine || 'auto') === 'auto' ? 'active' : ''}" data-se="auto">自动双轨</button>
                    <button type="button" class="${s.sttEngine === 'whisper' ? 'active' : ''}" data-se="whisper">Whisper</button>
                </div>
                ${s.sttEngine !== 'browser' ? `
                    <div style="display:flex; gap:5px; flex-wrap:wrap;">
                        <button type="button" class="ll-btn-xs ll-stt-pre" data-u="/_whisper/v1/audio/transcriptions" data-m="whisper-large-v3-turbo">云酒馆同源</button>
                        <button type="button" class="ll-btn-xs ll-stt-pre" data-u="https://whisper.apizy.icu/v1/audio/transcriptions" data-m="whisper-large-v3-turbo">私有中转</button>
                        <button type="button" class="ll-btn-xs ll-stt-pre" data-u="https://api.groq.com/openai/v1/audio/transcriptions" data-m="whisper-large-v3-turbo">Groq 免费</button>
                        <button type="button" class="ll-btn-xs ll-stt-pre" data-u="https://api.siliconflow.cn/v1/audio/transcriptions" data-m="FunAudioLLM/SenseVoiceSmall">硅基流动</button>
                    </div>
                    <div class="ll-field"><span>Whisper 接口地址</span><input class="ll-input" id="ll-s-stturl" value="${escapeHtml(s.sttApiUrl || '')}" /></div>
                    <div class="ll-field"><span>模型与密钥（同源可留空）</span><div style="display:flex; gap:6px;"><input class="ll-input" id="ll-s-sttmod" value="${escapeHtml(s.sttModel || 'whisper-large-v3-turbo')}" /><input class="ll-input" type="password" id="ll-s-sttkey" placeholder="API Key" value="${escapeHtml(s.sttApiKey || '')}" /></div></div>
                ` : ''}
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                    <small class="ll-muted" id="ll-s-audstat">正在统计浏览器语音缓存…</small>
                    <button type="button" class="ll-btn-xs ll-btn-danger" id="ll-s-audclr">清空语音缓存</button>
                </div>
            </div>

            <div class="ll-sec-title">数据</div>
            <div style="display:flex; gap:8px;">
                <button type="button" class="ll-btn-xs" id="ll-s-exp">导出配置</button>
                <button type="button" class="ll-btn-xs ll-btn-danger" id="ll-s-reset">重置当前会话手机</button>
            </div>
        </div>
    `;

    root.querySelector('#ll-s-inj').onchange = (e) => { s.autoInjectToStory = e.target.checked; saveSettings(); syncPromptInjectionToST(); };
    root.querySelector('#ll-s-scan').onchange = (e) => { s.autoSyncFromStory = e.target.checked; saveSettings(); };
    root.querySelector('#ll-s-pushbs').onchange = (e) => { s.autoSyncToBubbleSkin = e.target.checked; saveSettings(); };
    root.querySelector('#ll-s-notif').onchange = (e) => { s.enableNotifications = e.target.checked; saveSettings(); };

    root.querySelector('#ll-s-scan-now').onclick = async (e) => {
        const btn = e.currentTarget; btn.disabled = true; btn.textContent = '扫描中…';
        try {
            const r = await scanStoryFloorAndSync({ floorIndex: null });
            notify(r.parsed ? `同步完成（${r.applied || 0} 项更新）` : '当前楼层暂无可同步增量');
            rerender();
        } catch (err) {
            notify(`扫描失败：${err.message}`, 'error');
        } finally {
            btn.disabled = false; btn.textContent = '扫描最新楼层';
        }
    };
    root.querySelector('#ll-s-mvu-now').onclick = () => {
        const r = syncFromMvuToLifeLink();
        notify(r.synced ? `MVU 同步完成（${r.changes} 项）` : '当前会话未检测到 MVU 变量');
        rerender();
    };

    root.querySelectorAll('#ll-s-rmode button').forEach((b) => {
        b.onclick = () => { s.modelRoutingMode = b.dataset.m; saveSettings(); rerender(); };
    });

    const rbody = root.querySelector('#ll-s-rbody');
    if (s.modelRoutingMode === 'unified') {
        rbody.innerHTML = `<div class="ll-field"><span>全局模型</span><select class="ll-select" id="ll-r-uni">${optsHtml(s.unifiedModelRef)}</select></div>`;
        rbody.querySelector('#ll-r-uni').onchange = (e) => { s.unifiedModelRef = e.target.value; saveSettings(); };
    } else if (s.modelRoutingMode === 'split') {
        rbody.innerHTML = `
            <div class="ll-field"><span>文笔主模型</span><select class="ll-select" id="ll-r-main">${optsHtml(s.mainModelRef)}</select></div>
            <div class="ll-field"><span>轻量快模型</span><select class="ll-select" id="ll-r-lite">${optsHtml(s.liteModelRef)}</select></div>
        `;
        rbody.querySelector('#ll-r-main').onchange = (e) => { s.mainModelRef = e.target.value; saveSettings(); };
        rbody.querySelector('#ll-r-lite').onchange = (e) => { s.liteModelRef = e.target.value; saveSettings(); };
    } else {
        rbody.innerHTML = LIFELINK_TASKS.map((t) => `
            <div class="ll-field"><span>${t.label}</span><select class="ll-select ll-r-task" data-t="${t.id}">${optsHtml(s.taskModelRefs[t.id] || 'auto')}</select></div>
        `).join('');
        rbody.querySelectorAll('.ll-r-task').forEach((sel) => {
            sel.onchange = () => { s.taskModelRefs[sel.dataset.t] = sel.value; saveSettings(); };
        });
    }

    root.querySelector('#ll-s-add-ai').onclick = () => {
        const name = window.prompt('方案名称：', `独立模型 ${s.localAiProfiles.length + 1}`);
        if (!name) return;
        const apiUrl = window.prompt('OpenAI 兼容接口地址（如 https://api.openai.com/v1）：', '') || '';
        const model = window.prompt('模型 ID：', '') || '';
        const apiKey = window.prompt('API Key（可留空）：', '') || '';
        addLocalAiProfile({ name, apiUrl, model, apiKey });
        rerender();
    };
    const localBox = root.querySelector('#ll-s-local-ai');
    s.localAiProfiles.forEach((p) => {
        const row = document.createElement('div');
        row.className = 'll-card-row';
        row.innerHTML = `<div class="ll-row-main"><b>${escapeHtml(p.name)}</b><small>${escapeHtml(p.model || p.apiUrl || '未配置')}</small></div><button type="button" class="ll-btn-xs ll-btn-danger">删除</button>`;
        bindSoftConfirm(row.querySelector('.ll-btn-danger'), () => { deleteLocalAiProfile(p.id); rerender(); });
        localBox.appendChild(row);
    });

    root.querySelector('#ll-s-mvu-auto').onchange = (e) => { s.mvuAutoDetect = e.target.checked; saveSettings(); rerender(); };
    root.querySelector('#ll-s-mvu-write').onchange = (e) => { s.mvuAllowDirectWrite = e.target.checked; saveSettings(); };
    root.querySelectorAll('.ll-mvu-in').forEach((inp) => {
        inp.onchange = () => { s.mvuPathOverrides[inp.dataset.k] = inp.value.trim(); saveSettings(); };
    });

    root.querySelectorAll('#ll-s-ttsmode button').forEach((b) => {
        b.onclick = () => { s.ttsMode = b.dataset.tm; saveSettings(); rerender(); };
    });
    const ttsUrlIn = root.querySelector('#ll-s-ttsurl');
    if (ttsUrlIn) ttsUrlIn.onchange = (e) => { s.ttsApiUrl = e.target.value.trim(); saveSettings(); };
    const ttsKeyIn = root.querySelector('#ll-s-ttskey');
    if (ttsKeyIn) ttsKeyIn.onchange = (e) => { s.ttsApiKey = e.target.value.trim(); saveSettings(); };
    root.querySelector('#ll-s-ttstest').onclick = () => speakViaTts({ name: '林晚', gender: 'female', text: '微信语音通道测试正常。' });

    root.querySelectorAll('#ll-s-stteng button').forEach((b) => {
        b.onclick = () => { s.sttEngine = b.dataset.se; saveSettings(); rerender(); };
    });
    root.querySelectorAll('.ll-stt-pre').forEach((b) => {
        b.onclick = () => { s.sttApiUrl = b.dataset.u; s.sttModel = b.dataset.m; saveSettings(); rerender(); };
    });
    const sttUrlIn = root.querySelector('#ll-s-stturl');
    if (sttUrlIn) sttUrlIn.onchange = (e) => { s.sttApiUrl = e.target.value.trim(); saveSettings(); };
    const sttModIn = root.querySelector('#ll-s-sttmod');
    if (sttModIn) sttModIn.onchange = (e) => { s.sttModel = e.target.value.trim(); saveSettings(); };
    const sttKeyIn = root.querySelector('#ll-s-sttkey');
    if (sttKeyIn) sttKeyIn.onchange = (e) => { s.sttApiKey = e.target.value.trim(); saveSettings(); };

    const audStat = root.querySelector('#ll-s-audstat');
    const refreshAudStat = () => getVoiceCacheStats().then((stInfo) => {
        if (audStat) audStat.textContent = `浏览器语音缓存：${stInfo.count} 条 · ${formatFileSize(stInfo.bytes)}`;
    });
    refreshAudStat();
    bindSoftConfirm(root.querySelector('#ll-s-audclr'), async () => {
        await clearAllVoiceBlobs();
        notify('已清空浏览器本地语音缓存');
        refreshAudStat();
    });

    root.querySelector('#ll-s-exp').onclick = () => {
        const blob = new Blob([JSON.stringify(exportLifeLinkSettings(), null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'ST-LifeLink-config.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1500);
        notify('已导出脱敏配置');
    };
    bindSoftConfirm(root.querySelector('#ll-s-reset'), () => {
        const st = getChatState();
        Object.assign(st, createEmptyChatState());
        saveSettings(); syncPromptInjectionToST(); rerender();
        notify('当前会话手机数据已重置');
    });
}
