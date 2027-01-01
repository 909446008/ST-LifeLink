/**
 * ST-LifeLink · 设置页「世界观」面板（L10 / D35 接线）
 *
 * 三层开关（总开关 / 数据源 / 应用域）+ 已有数据策略 + 识别 / 编辑 / 导入导出 / 清除。
 * 报告与编辑器复用 ui-world-profile.js，挂在自己的全屏遮罩里（不入壳层 DOM，不抢 Esc）。
 */

import { escapeHtml, bindSoftConfirm } from './utils.js';
import { WORLDPROFILE_DATA_SOURCES, WORLDPROFILE_DOMAINS } from './settings.js';
import {
    getWorldProfileSettings, updateWorldProfileSettings, setWorldProfileEnabled,
    loadWorldProfile, loadWorldProfileMeta, saveWorldProfile, clearWorldProfile,
    runWorldProfileExtraction, applyWorldProfileExtraction, isWorldProfileStale,
} from './world-profile-session.js';
import { renderWorldProfileReport, renderWorldProfileEditor } from './ui-world-profile.js';
import { startWorldProfilePreview, getEffectiveWorldSettings } from './world-profile-session.js';
import { installWorldPreviewBanner } from './ui-world-preview-banner.js';
import { createEmptyWorldProfile, normalizeWorldProfile, serializeProfile, deserializeProfile } from './world-profile.js';
import { installOsStyles } from './ui-os-kit.js';
import { openOsPanel, closeOsPanel } from './ui-os-session.js';

const SOURCE_LABELS = Object.freeze({
    card: '角色卡',
    worldbook: '世界书（默认关，只取已启用且常驻或命中的条目）',
    opening: '首楼开场白',
});
const SOURCE_SHORT = Object.freeze({ card: '角色卡', worldbook: '世界书', opening: '开场白' });
const DOMAIN_LABELS = Object.freeze({
    era: '时代背景',
    calendar: '历法',
    festivals: '节庆与纪念日',
    currency: '货币体系',
    priceAnchors: '商品物价与报酬',
    appSkin: 'APP 别名与显隐',
    glossary: '术语表',
    titles: '称谓',
    tone: '口吻',
    delivery: '消息节奏与投递延迟',
    places: '初始地点表',
});
const POLICY_LABELS = Object.freeze({ overwrite: '覆盖', 'fill-empty': '只补空缺', skip: '放弃' });
const META_SOURCE_LABELS = Object.freeze({ ai: 'AI 识别', manual: '手动编辑', preset: '作者预置' });

/**
 * 打开报告 / 编辑器的非模态窗口（macOS NSPanel / iPadOS & iOS 附着 Sheet）。
 * 返回 { close, overlay }。onApply(domains, { picks }) / onCancel() / onChange(profile)
 */
export function openWorldProfileDialog({
    mode = 'report', profile = null, report = null, defaultSelected = null,
    onApply = null, onCancel = null, onChange = null,
} = {}) {
    if (typeof document === 'undefined') return { close() {}, overlay: null };
    installOsStyles();
    document.getElementById('ll-wp-overlay')?.remove();
    const hostOverlay = document.getElementById('ll-overlay');
    const modeOf = hostOverlay
        ? (hostOverlay.classList.contains('ll-mode-phone') ? 'phone' : hostOverlay.classList.contains('ll-mode-tablet') ? 'tablet' : 'desktop')
        : 'standalone';
    const title = mode === 'editor' ? '世界观画像编辑' : '世界观画像识别报告';

    const box = document.createElement('div');
    box.className = 'll-wp-panel';
    box.style.cssText = 'display:flex;flex-direction:column;width:100%;height:100%;min-height:0;overflow:hidden;background:var(--ll-card);color:var(--ll-fg);';
    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;border-bottom:1px solid var(--ll-border-soft);position:sticky;top:0;background:var(--ll-panel);z-index:2;flex:0 0 auto;';
    bar.innerHTML = `${modeOf === 'desktop' ? '<span></span>' : `<b style="font-size:14px;">${escapeHtml(title)}</b>`}<button type="button" class="ll-btn-xs" data-wp-close>关闭</button>`;
    const mount = document.createElement('div');
    mount.id = 'll-wp-mount';
    mount.style.cssText = 'flex:1 1 auto;min-height:0;overflow:auto;';
    box.append(bar, mount);

    const overlay = document.createElement('div');
    overlay.id = 'll-wp-overlay';
    let cleanup = () => {};
    if (modeOf === 'desktop' && hostOverlay) {
        const panelId = 'world_profile_dialog';
        const stage = document.getElementById('ll-stage');
        const rect = stage?.getBoundingClientRect();
        const panel = openOsPanel({
            id: panelId, title, html: '', width: 880, height: 620,
            x: Math.max(16, Math.round(((rect?.width || 1100) - 880) / 2)),
            y: Math.max(36, Math.round(((rect?.height || 680) - 620) / 2)),
            stageEl: stage,
            onMount: (body) => { body.style.padding = '0'; body.appendChild(box); },
        });
        if (panel) panel.id = 'll-wp-overlay';
        overlay.dataset.mode = 'panel';
        cleanup = () => closeOsPanel(panelId);
    } else if (hostOverlay) {
        const sheetHost = document.createElement('div');
        sheetHost.className = `ll-os-sheet-host is-${modeOf}`;
        const sheet = document.createElement('div');
        sheet.className = 'll-os-sheet';
        sheet.style.cssText = 'height:90%;max-height:90%;';
        sheet.appendChild(box);
        sheetHost.appendChild(sheet);
        sheetHost.addEventListener('click', (ev) => { if (ev.target === sheetHost) { close(); fireCancel(); } });
        overlay.appendChild(sheetHost);
        hostOverlay.appendChild(overlay);
        cleanup = () => overlay.remove();
    } else {
        // 酒馆主界面独立调用：无黑幕的悬浮面板
        overlay.style.cssText = 'position:fixed;top:48px;right:24px;z-index:100140;width:min(980px,calc(100vw - 48px));height:min(80vh,720px);border:1px solid var(--ll-border,#333);border-radius:14px;box-shadow:0 18px 60px rgba(0,0,0,.45);';
        overlay.appendChild(box);
        document.body.appendChild(overlay);
        cleanup = () => overlay.remove();
    }
    const fireCancel = () => { if (typeof onCancel === 'function') onCancel(); };
    const onKey = (ev) => {
        if (ev.key !== 'Escape') return;
        ev.stopPropagation();
        close();
        fireCancel();
    };
    const close = () => {
        try { cleanup(); } catch { /* ignore */ }
        document.removeEventListener('keydown', onKey, true);
    };
    document.addEventListener('keydown', onKey, true);
    bar.querySelector('[data-wp-close]').onclick = () => { close(); fireCancel(); };
    overlay.addEventListener('mousedown', (ev) => { if (ev.target === overlay) { close(); fireCancel(); } });

    if (mode === 'editor') {
        renderWorldProfileEditor(mount, {
            profile: normalizeWorldProfile(profile || createEmptyWorldProfile()),
            onChange: (p) => { if (typeof onChange === 'function') onChange(p); },
        });
    } else {
        renderWorldProfileReport(mount, {
            profile: normalizeWorldProfile(profile || createEmptyWorldProfile()),
            report: report || {},
            defaultSelected: defaultSelected === null ? undefined : defaultSelected,
            onCancel: () => { close(); fireCancel(); },
            onApply: (domains, info) => { if (typeof onApply === 'function') onApply(domains, info || {}); },
            onPreview: (domains) => {
                installWorldPreviewBanner();
                close();
                startWorldProfilePreview(normalizeWorldProfile(profile), { domains });
                if (typeof rerender === 'function') { try { rerender(); } catch { /* ignore */ } }
            },
        });
    }
    return { close, overlay };
}

export function renderWorldSettingsPane(body, { notify, localRerender, rerender } = {}) {
    if (!body) return;
    const say = typeof notify === 'function' ? notify : () => {};
    const refreshShell = () => { if (typeof rerender === 'function') { try { rerender(); } catch { /* ignore */ } } };
    const rerenderPane = typeof localRerender === 'function' ? localRerender : () => {};
    const wp = getWorldProfileSettings();
    const profile = loadWorldProfile();
    const meta = loadWorldProfileMeta();
    let stale = false;
    try { stale = profile ? isWorldProfileStale() : false; } catch { stale = false; }

    const statusBits = [];
    if (!wp.enabled) statusBits.push('总开关关闭：界面与提示词按现代默认显示，画像保留不删、重开不重烧。');
    else if (!profile) statusBits.push('尚未识别：点「识别世界观」从勾选的数据源提取一次（手动触发，不自动烧钱）。');
    else statusBits.push(`已识别 · ${META_SOURCE_LABELS[meta?.source] || '未知来源'}${meta?.extractedAt ? ` · ${String(meta.extractedAt).slice(0, 10)}` : ''}`);
    if (stale) statusBits.push('角色卡 / 开场白 / 世界书有变化，可重新识别；手改锁定项不会被覆盖。');

    const activeDomains = WORLDPROFILE_DOMAINS.filter((k) => wp.domains[k]);

    body.innerHTML = `
        <div class="ll-card-col ll-form-grid">
            <div class="ll-pane-head"><b>世界观自适应</b><span class="ll-chip">${profile ? '已有画像' : '未识别'}</span></div>
            <label class="ll-chk"><input type="checkbox" id="ll-wp-en" ${wp.enabled ? 'checked' : ''}/> 启用世界观自适应（总开关）</label>
            <div class="ll-ff-note" id="ll-wp-status">${escapeHtml(statusBits.join(' '))}</div>
            <div class="ll-btn-row">
                <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-wp-run">识别世界观</button>
                <button type="button" class="ll-btn-xs" id="ll-wp-edit" ${profile ? '' : 'disabled'}>编辑画像</button>
                <button type="button" class="ll-btn-xs" id="ll-wp-export" ${profile ? '' : 'disabled'}>导出画像</button>
                <button type="button" class="ll-btn-xs" id="ll-wp-import">导入画像</button>
                <button type="button" class="ll-btn-xs ll-btn-danger" id="ll-wp-clear" ${profile ? '' : 'disabled'}>清除画像</button>
            </div>
            <div class="ll-status-line" id="ll-wp-line"></div>
        </div>
        <div class="ll-card-col ll-form-grid">
            <b>数据源</b>
            ${WORLDPROFILE_DATA_SOURCES.map((k) => `<label class="ll-chk"><input type="checkbox" data-wp-src="${k}" ${wp.sources[k] ? 'checked' : ''}/> ${escapeHtml(SOURCE_LABELS[k] || k)}</label>`).join('')}
            <div class="ll-ff-note">角色卡读描述 / 人设 / 场景 / 开场白；世界书读不到已启用状态时按空处理，可在画像编辑器里手动补。</div>
        </div>
        <div class="ll-card-col ll-form-grid">
            <b>应用域</b>
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:4px 10px;">
                ${WORLDPROFILE_DOMAINS.map((k) => `<label class="ll-chk"><input type="checkbox" data-wp-dom="${k}" ${wp.domains[k] ? 'checked' : ''}/> ${escapeHtml(DOMAIN_LABELS[k] || k)}</label>`).join('')}
            </div>
            <div class="ll-ff-note">未勾选的域保持现代默认；关闭总开关后所有派生显示回默认，画像与手改项保留。</div>
        </div>
        <div class="ll-card-col ll-form-grid">
            <b>已有数据策略</b>
            <div class="ll-seg" id="ll-wp-policy" style="grid-template-columns:repeat(3,1fr);">
                ${Object.keys(POLICY_LABELS).map((k) => `<button type="button" class="${wp.existingPolicy === k ? 'active' : ''}" data-pol="${k}">${POLICY_LABELS[k]}</button>`).join('')}
            </div>
            <div class="ll-ff-note">已有账本 / 手写地点 / 手动货币时：覆盖、只补空缺，或放弃本次应用。</div>
        </div>
    `;

    const line = body.querySelector('#ll-wp-line');
    const setLine = (text, cls = '') => {
        if (!line) return;
        line.textContent = text || '';
        line.className = `ll-status-line${cls ? ` ${cls}` : ''}`;
    };

    body.querySelector('#ll-wp-en').onchange = (e) => {
        setWorldProfileEnabled(e.target.checked);
        rerenderPane();
        refreshShell();
    };
    body.querySelectorAll('input[data-wp-src]').forEach((el) => {
        el.onchange = () => { updateWorldProfileSettings({ sources: { [el.dataset.wpSrc]: el.checked } }); };
    });
    body.querySelectorAll('input[data-wp-dom]').forEach((el) => {
        el.onchange = () => { updateWorldProfileSettings({ domains: { [el.dataset.wpDom]: el.checked } }); refreshShell(); };
    });
    body.querySelectorAll('#ll-wp-policy button').forEach((b) => {
        b.onclick = () => { updateWorldProfileSettings({ existingPolicy: b.dataset.pol }); rerenderPane(); };
    });

    const runBtn = body.querySelector('#ll-wp-run');
    runBtn.onclick = async () => {
        runBtn.disabled = true;
        runBtn.textContent = '识别中…';
        setLine('正在读取来源并请求模型…');
        try {
            const res = await runWorldProfileExtraction({});
            if (!res || !res.ok) {
                setLine(`识别失败：${res?.error || '未知错误'}`, 'is-err');
                say(`世界观识别失败：${res?.error || '未知错误'}`, 'error');
                return;
            }
            setLine(`识别完成：${res.report?.usedSources?.map((k) => SOURCE_SHORT[k] || k).join(' / ') || '无来源'}`, 'is-ok');
            openWorldProfileDialog({
                mode: 'report',
                profile: res.profile,
                report: res.report || {},
                defaultSelected: activeDomains,
                onApply: (domains, info) => {
                    const applied = applyWorldProfileExtraction({
                        extractedProfile: res.profile,
                        selectedDomains: domains,
                    });
                    if (applied.ok && applied.skipped) say('已有数据策略为「放弃」：本次未改动画像');
                    else if (applied.ok) say(`已应用 ${domains.length} 个维度${info?.picks?.length ? `，含 ${info.picks.length} 项冲突裁决` : ''}`);
                    else say(`应用失败：${applied.error || '未知错误'}`, 'error');
                    document.getElementById('ll-wp-overlay')?.remove();
                    rerenderPane();
                    refreshShell();
                },
                onCancel: () => { setLine('已取消本次识别结果'); },
            });
        } catch (err) {
            setLine(`识别失败：${err?.message || String(err)}`, 'is-err');
            say(`世界观识别失败：${err?.message || String(err)}`, 'error');
        } finally {
            runBtn.disabled = false;
            runBtn.textContent = '识别世界观';
        }
    };

    body.querySelector('#ll-wp-edit').onclick = () => {
        const cur = loadWorldProfile() || createEmptyWorldProfile();
        const m = loadWorldProfileMeta();
        openWorldProfileDialog({
            mode: 'editor',
            profile: cur,
            onChange: (next) => {
                const merged = normalizeWorldProfile({
                    ...next,
                    meta: {
                        ...(next?.meta || {}),
                        cacheKey: m?.cacheKey || next?.meta?.cacheKey || '',
                        openingId: m?.openingId || next?.meta?.openingId || '',
                    },
                });
                saveWorldProfile(merged, {
                    source: 'manual',
                    meta: { cacheKey: m?.cacheKey || '', openingId: m?.openingId || '', stale: Boolean(m?.stale) },
                });
            },
            onCancel: () => { rerenderPane(); refreshShell(); },
        });
    };

    body.querySelector('#ll-wp-export').onclick = () => {
        const p = loadWorldProfile();
        if (!p) return;
        const blob = new Blob([JSON.stringify(serializeProfile(p), null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'ST-LifeLink-worldprofile.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1500);
        say('已导出世界观画像');
    };

    bindSoftConfirm(body.querySelector('#ll-wp-import'), () => {
        const inp = document.createElement('input');
        inp.type = 'file';
        inp.accept = '.json,application/json';
        inp.onchange = async () => {
            const f = inp.files?.[0];
            if (!f) return;
            try {
                const parsed = deserializeProfile(await f.text());
                saveWorldProfile(parsed, { source: 'manual' });
                say('画像已导入');
                rerenderPane();
                refreshShell();
            } catch (err) {
                setLine(`导入失败：${err?.message || '文件无效'}`, 'is-err');
                say(`导入失败：${err?.message || '文件无效'}`, 'error');
            }
        };
        inp.click();
    }, { confirmText: '覆盖当前画像？' });

    bindSoftConfirm(body.querySelector('#ll-wp-clear'), () => {
        clearWorldProfile();
        say('已清除当前会话画像');
        rerenderPane();
        refreshShell();
    }, { confirmText: '清除画像？' });
}
