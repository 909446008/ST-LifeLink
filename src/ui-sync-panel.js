/**
 * ST-LifeLink · 同步状态面板（D36 / D37，自建 DOM + 独立 <style>，不改 style.css）
 * - 状态胶囊：已同步到第 N 楼 · 队列 N · 上次 HH:MM，含「立即同步 / 重试失败 / 暂停」
 * - 轻确认与差异清单：重 roll / 改字 / 删楼时列出 diff（最多 5 项 + 等 N 项），提供「回退并重扫」「保留现状」
 * - 对账清单：逐条 采纳 / 忽略 / 去处理
 * - 超时 / 连续失败：弹三选（按当前状态继续 / 重试扫描 / 取消）
 */

import { escapeHtml } from './utils.js';
import { getActiveChatId } from './utils.js';
import { getSettings } from './settings.js';
import { getChatState } from './storage.js';
import {
    getSyncState, subscribeSyncState, pauseSync, resumeSync, retryFailed, resolveFloorChange,
    resolveScanDecision, resolveSyncAnomaly, markDirty,
} from './sync-queue.js';
import { ANOMALY_TYPE_LABELS } from './sync-reconcile.js';
import { retryAction } from './sync-gate.js';

const STYLE_ID = 'll-sync-panel-style';
let mounted = false;
let unsub = null;
let renderTimer = null;
let lastState = null;

const els = { pill: null, panel: null, confirm: null, decision: null };

function ensureStyle() {
    if (typeof document === 'undefined') return;
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
.ll-sync-pill{position:fixed;left:10px;bottom:10px;z-index:100018;max-width:calc(100vw - 20px);box-sizing:border-box;display:flex;align-items:center;gap:6px;padding:6px 10px;border-radius:999px;border:1px solid rgba(127,127,127,.35);background:rgba(24,26,32,.86);color:#eef1f5;font-size:12px;line-height:1.3;cursor:pointer;user-select:none;box-shadow:0 4px 14px rgba(0,0,0,.22);backdrop-filter:blur(6px);font-family:inherit;}
.ll-sync-pill .ll-sync-txt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;}
.ll-sync-pill .ll-sync-dot{flex:0 0 auto;width:7px;height:7px;border-radius:50%;background:#4ade80;}
.ll-sync-pill.is-busy .ll-sync-dot{background:#facc15;}
.ll-sync-pill.is-err .ll-sync-dot{background:#f87171;}
.ll-sync-pill.is-paused .ll-sync-dot{background:#94a3b8;}
.ll-sync-panel{position:fixed;left:10px;bottom:48px;z-index:100082;width:min(400px,calc(100vw - 20px));max-height:min(60vh,460px);box-sizing:border-box;overflow:auto;padding:10px 12px;border-radius:12px;border:1px solid rgba(127,127,127,.35);background:#1b1e25;color:#eef1f5;font-size:12px;line-height:1.45;box-shadow:0 10px 26px rgba(0,0,0,.35);font-family:inherit;display:none;}
.ll-sync-panel.is-open{display:block;}
.ll-sync-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px;}
.ll-sync-title{font-weight:600;font-size:13px;}
.ll-sync-muted{color:#9aa4b2;}
.ll-sync-btns{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}
.ll-sync-btn{appearance:none;border:1px solid rgba(127,127,127,.45);background:transparent;color:#eef1f5;border-radius:7px;padding:4px 9px;font-size:12px;line-height:1.4;cursor:pointer;max-width:100%;white-space:normal;text-align:center;font-family:inherit;}
.ll-sync-btn:hover{background:rgba(127,127,127,.18);}
.ll-sync-btn.is-pri{background:#3b82f6;border-color:#3b82f6;color:#fff;}
.ll-sync-btn:disabled{opacity:.5;cursor:default;}
.ll-sync-list{display:flex;flex-direction:column;gap:6px;margin-top:6px;}
.ll-sync-item{border:1px solid rgba(127,127,127,.25);border-radius:9px;padding:7px 8px;display:flex;flex-direction:column;gap:5px;min-width:0;}
.ll-sync-item .ll-sync-tag{display:inline-block;font-size:11px;padding:1px 6px;border-radius:999px;border:1px solid rgba(127,127,127,.35);color:#cbd5e1;margin-right:4px;}
.ll-sync-item .ll-sync-line{word-break:break-word;}
.ll-sync-item .ll-sync-field{word-break:break-all;color:#9aa4b2;font-size:11px;}
.ll-sync-confirm{position:fixed;left:50%;transform:translateX(-50%);bottom:56px;z-index:100082;width:min(460px,calc(100vw - 20px));box-sizing:border-box;padding:12px 14px;border-radius:12px;border:1px solid rgba(250,204,21,.45);background:#1b1e25;color:#eef1f5;font-size:12px;line-height:1.5;box-shadow:0 10px 28px rgba(0,0,0,.4);display:none;font-family:inherit;}
.ll-sync-confirm.is-open{display:block;}
.ll-sync-confirm h4{margin:0 0 6px;font-size:13px;font-weight:600;}
.ll-sync-confirm ul{margin:4px 0 8px;padding-left:18px;}
.ll-sync-confirm li{word-break:break-word;}
.ll-sync-decision{position:fixed;left:50%;transform:translateX(-50%);bottom:56px;z-index:100083;width:min(440px,calc(100vw - 20px));box-sizing:border-box;padding:12px 14px;border-radius:12px;border:1px solid rgba(248,113,113,.5);background:#1b1e25;color:#eef1f5;font-size:12px;line-height:1.5;box-shadow:0 10px 28px rgba(0,0,0,.4);display:none;font-family:inherit;}
.ll-sync-decision.is-open{display:block;}
.ll-sync-decision h4{margin:0 0 6px;font-size:13px;font-weight:600;}
@media (max-width:520px){
  .ll-sync-panel,.ll-sync-confirm,.ll-sync-decision{left:8px;right:8px;width:auto;transform:none;}
  .ll-sync-confirm,.ll-sync-decision{bottom:52px;}
}
`;
    try { document.head.appendChild(style); } catch { /* ignore */ }
}

function fmtHHMM(ts) {
    if (!ts) return '--:--';
    const d = new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return '--:--';
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function resolveAppForAnomaly(a) {
    if (a.type === 'duplicate-message') return 'wechat';
    if (a.type === 'contact') return 'contacts';
    if (a.type === 'time') return 'calendar';
    if (a.type === 'backpack-calendar') return String(a.field || '').startsWith('backpack.') ? 'wallet' : 'calendar';
    if (a.type === 'wallet' || a.type === 'currency') return 'wallet';
    return '';
}

async function openAppForAnomaly(a) {
    const appId = resolveAppForAnomaly(a);
    if (!appId) return false;
    try {
        const mod = await import('./app-registry.js');
        return Boolean(mod.openAppByName?.(appId));
    } catch { return false; }
}

function renderPill(state) {
    if (!els.pill) return;
    const s = getSettings();
    if (s.syncPanelVisible === false) { els.pill.style.display = 'none'; return; }
    els.pill.style.display = '';
    const syncedIdx = Math.max(0, Number(state.lastSyncedIdx) || 0);
    const text = `已同步到第 ${syncedIdx} 楼 · 队列 ${Number(state.queueCount) || 0} · 上次 ${fmtHHMM(state.lastSyncedAt)}`;
    let cls = 'll-sync-pill';
    if (state.scanning || state.queueCount > 0) cls += ' is-busy';
    if (state.lastError || state.decision) cls += ' is-err';
    if (state.paused) cls = 'll-sync-pill is-paused';
    if (state.decision) cls = 'll-sync-pill is-err';
    els.pill.className = cls;
    const extra = [];
    if (state.scanning) extra.push('同步中');
    if (state.paused) extra.push('已暂停');
    if (state.decision) extra.push(state.decision.kind === 'timeout' ? '扫描超时' : '扫描失败');
    else if (state.lastError && !state.scanning) extra.push('上次失败');
    if (state.actions?.queued || state.actions?.failed) extra.push(`动作 ${state.actions.queued || 0}${state.actions.failed ? ` / 待重试 ${state.actions.failed}` : ''}`);
    if (state.anomalyCount) extra.push(`对账 ${state.anomalyCount}`);
    els.pill.innerHTML = `<span class="ll-sync-dot"></span><span class="ll-sync-txt">${escapeHtml(text)}${extra.length ? ` · ${escapeHtml(extra.join(' · '))}` : ''}</span>`;
    els.pill.title = '点击展开同步面板';
}

function renderExpanded(state) {
    if (!els.panel) return;
    const s = getSettings();
    const pendBtn = state.paused
        ? '<button type="button" class="ll-sync-btn is-pri" data-sync-act="resume">继续同步</button>'
        : '<button type="button" class="ll-sync-btn" data-sync-act="pause">暂停</button>';
    const anomalyRows = (state.anomalies || []).map((a) => {
        const label = ANOMALY_TYPE_LABELS[a.type] || a.type;
        return `
            <div class="ll-sync-item" data-anomaly-id="${escapeHtml(a.id)}">
                <div class="ll-sync-line"><span class="ll-sync-tag">${escapeHtml(label)}</span>${escapeHtml(a.label || a.field || '')}</div>
                <div class="ll-sync-field">字段 ${escapeHtml(a.field || '')} · 当前 ${escapeHtml(String(a.current ?? ''))} · 建议 ${escapeHtml(String(a.proposed ?? ''))}</div>
                <div class="ll-sync-btns">
                    <button type="button" class="ll-sync-btn is-pri" data-sync-act="anomaly-accept" data-id="${escapeHtml(a.id)}">采纳</button>
                    <button type="button" class="ll-sync-btn" data-sync-act="anomaly-ignore" data-id="${escapeHtml(a.id)}">忽略</button>
                    <button type="button" class="ll-sync-btn" data-sync-act="anomaly-open" data-id="${escapeHtml(a.id)}">去处理</button>
                </div>
            </div>`;
    }).join('');
    let actionRows = '';
    try {
        const st = getChatState(state.chatId);
        const failed = (st.pendingActions || []).filter((a) => a && a.status === 'failed');
        actionRows = failed.map((a) => `
            <div class="ll-sync-item" data-action-id="${escapeHtml(a.id)}">
                <div class="ll-sync-line"><span class="ll-sync-tag">动作</span>${escapeHtml(a.type)} 失败：${escapeHtml(String(a.error || '').slice(0, 80))}</div>
                <div class="ll-sync-btns">
                    <button type="button" class="ll-sync-btn is-pri" data-sync-act="action-retry" data-id="${escapeHtml(a.id)}">重试</button>
                </div>
            </div>`).join('');
    } catch { /* ignore */ }

    els.panel.innerHTML = `
        <div class="ll-sync-row">
            <span class="ll-sync-title">同步状态</span>
            <span class="ll-sync-muted">${state.gateOpen ? '派生动作已放行' : (state.hostGenerating ? '正文生成中' : '等待同步')} · rev ${Number(state.rev) || 0}</span>
        </div>
        <div class="ll-sync-row ll-sync-muted">
            <span>已同步到第 ${Math.max(0, Number(state.lastSyncedIdx) || 0)} 楼 · 队列 ${Number(state.queueCount) || 0} · 上次 ${fmtHHMM(state.lastSyncedAt)}</span>
        </div>
        ${state.lastError ? `<div class="ll-sync-row"><span class="ll-sync-muted">上次错误：${escapeHtml(state.lastError)}</span></div>` : ''}
        ${state.failed ? `<div class="ll-sync-row"><span class="ll-sync-muted">失败楼：第 ${escapeHtml(String(state.failed.idx))} 楼</span></div>` : ''}
        ${state.autoSync === false ? '<div class="ll-sync-row"><span class="ll-sync-muted">自动同步已关闭，仅校验指纹</span></div>' : ''}
        <div class="ll-sync-btns">
            <button type="button" class="ll-sync-btn is-pri" data-sync-act="sync-now">立即同步</button>
            <button type="button" class="ll-sync-btn" data-sync-act="retry-failed">重试失败</button>
            ${pendBtn}
        </div>
        <div class="ll-sync-row" style="margin-top:10px;margin-bottom:2px;"><span class="ll-sync-title">对账清单（${(state.anomalies || []).length}）</span></div>
        <div class="ll-sync-list" id="ll-sync-anomaly-list">${anomalyRows || '<span class="ll-sync-muted">暂无待处理项</span>'}</div>
        ${actionRows ? `<div class="ll-sync-row" style="margin-top:10px;margin-bottom:2px;"><span class="ll-sync-title">失败动作</span></div><div class="ll-sync-list">${actionRows}</div>` : ''}
    `;
    if (s.syncPanelVisible === false) els.panel.classList.remove('is-open');
}

function renderConfirm(state) {
    if (!els.confirm) return;
    const pc = state.pendingConfirm;
    if (!pc) { els.confirm.classList.remove('is-open'); els.confirm.innerHTML = ''; return; }
    const items = pc.items || [];
    const firstTitle = items[0]?.title || '正文楼层内容已变更';
    const moreFloors = items.length > 1 ? `（及之后共 ${items.length} 楼）` : '';
    const lines = pc.diffLines || [];
    const shown = lines.slice(0, 5);
    const more = lines.length - shown.length;
    els.confirm.innerHTML = `
        <h4>${escapeHtml(firstTitle)}${escapeHtml(moreFloors)}</h4>
        ${shown.length > 0
            ? `<div class="ll-sync-muted">LINK 曾从此楼同步：</div><ul>${shown.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}${more > 0 ? `<li>等 ${more} 项</li>` : ''}</ul>`
            : '<div class="ll-sync-muted">此楼没有基于旧正文的写入记录。</div>'}
        <div class="ll-sync-btns">
            <button type="button" class="ll-sync-btn is-pri" data-sync-act="sync-revert">回退并重扫</button>
            <button type="button" class="ll-sync-btn" data-sync-act="sync-keep">保留现状</button>
        </div>
    `;
    els.confirm.classList.add('is-open');
}

function renderDecision(state) {
    if (!els.decision) return;
    const d = state && state.decision;
    if (!d) { els.decision.classList.remove('is-open'); els.decision.innerHTML = ''; return; }
    const isTimeout = d.kind === 'timeout';
    els.decision.innerHTML = `
        <h4>${isTimeout ? '正文同步超时' : '正文同步连续失败'}</h4>
        <div class="ll-sync-muted">${escapeHtml(d.error || '')}</div>
        <div class="ll-sync-muted">${isTimeout ? '扫描等了太久没有返回' : '重试后仍然失败'}，派生动作（微信回复、日程等）先挂起。可以按当前状态继续，或再试一次扫描。</div>
        <div class="ll-sync-btns">
            <button type="button" class="ll-sync-btn is-pri" data-sync-act="decision-continue">按当前状态继续</button>
            <button type="button" class="ll-sync-btn" data-sync-act="decision-retry">重试扫描</button>
            <button type="button" class="ll-sync-btn" data-sync-act="decision-cancel">取消</button>
        </div>
    `;
    els.decision.classList.add('is-open');
}
export function renderSyncPanel(state) {
    if (!state) return;
    lastState = state;
    renderPill(state);
    renderExpanded(state);
    renderConfirm(state);
    renderDecision(state);
}

function scheduleRender(state) {
    lastState = state;
    if (renderTimer) return;
    renderTimer = setTimeout(() => {
        renderTimer = null;
        renderSyncPanel(lastState);
    }, 30);
}

async function handleAction(act, id, target) {
    const chatId = getActiveChatId();
    try {
        if (act === 'sync-now') {
            markDirty(chatId);
            await import('./sync-queue.js').then((m) => m.requestScanNow({ chatId }));
            return;
        }
        if (act === 'retry-failed') { retryFailed(chatId); return; }
        if (act === 'pause') { pauseSync(chatId); return; }
        if (act === 'resume') { resumeSync(chatId); return; }
        if (act === 'sync-revert') { resolveFloorChange('revert', { chatId }); return; }
        if (act === 'sync-keep') { resolveFloorChange('keep', { chatId }); return; }
        if (act === 'decision-continue') { resolveScanDecision('continue', { chatId }); return; }
        if (act === 'decision-retry') { resolveScanDecision('retry', { chatId }); return; }
        if (act === 'decision-cancel') { resolveScanDecision('cancel', { chatId }); return; }
        if (act === 'anomaly-accept') { resolveSyncAnomaly(id, 'accepted', chatId); return; }
        if (act === 'anomaly-ignore') { resolveSyncAnomaly(id, 'ignored', chatId); return; }
        if (act === 'anomaly-open') {
            const st = getChatState(chatId);
            const a = (st.syncAnomalies || []).find((x) => x && x.id === id);
            if (a) {
                const ok = await openAppForAnomaly(a);
                if (!ok) {
                    try { globalThis.toastr?.info?.('请前往对应应用处理', 'LifeLink'); } catch { /* ignore */ }
                }
            }
            return;
        }
        if (act === 'action-retry') { retryAction(id, chatId); return; }
    } catch (err) {
        try { console.warn('[LifeLink Sync]', err); } catch { /* ignore */ }
    }
}

function bindDelegation(root) {
    if (!root) return;
    root.addEventListener('click', (e) => {
        const btn = e.target?.closest?.('[data-sync-act]');
        if (!btn) return;
        e.stopPropagation();
        const act = btn.getAttribute('data-sync-act');
        const id = btn.getAttribute('data-id') || '';
        handleAction(act, id, btn);
    });
}

export function mountSyncPanel() {
    if (typeof document === 'undefined') return null;
    if (mounted && els.pill?.isConnected) return els.pill;
    ensureStyle();
    mounted = true;

    els.pill?.remove();
    els.panel?.remove();
    els.confirm?.remove();
    els.decision?.remove();

    const pill = document.createElement('div');
    pill.id = 'll-sync-pill';
    pill.className = 'll-sync-pill';
    pill.setAttribute('role', 'button');
    pill.tabIndex = 0;
    pill.addEventListener('click', () => {
        els.panel?.classList.toggle('is-open');
        try { markDirty(getActiveChatId()); } catch { /* ignore */ }
        renderSyncPanel(lastState || getSyncState(getActiveChatId()));
    });
    pill.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pill.click(); } });
    document.body.appendChild(pill);
    els.pill = pill;

    const panel = document.createElement('div');
    panel.id = 'll-sync-panel';
    panel.className = 'll-sync-panel';
    document.body.appendChild(panel);
    els.panel = panel;
    bindDelegation(panel);

    const confirm = document.createElement('div');
    confirm.id = 'll-sync-confirm';
    confirm.className = 'll-sync-confirm';
    confirm.setAttribute('role', 'alert');
    document.body.appendChild(confirm);
    els.confirm = confirm;
    bindDelegation(confirm);

    const decision = document.createElement('div');
    decision.id = 'll-sync-decision';
    decision.className = 'll-sync-decision';
    decision.setAttribute('role', 'alert');
    document.body.appendChild(decision);
    els.decision = decision;
    bindDelegation(decision);

    if (unsub) { try { unsub(); } catch { /* ignore */ } }
    unsub = subscribeSyncState((state) => scheduleRender(state));
    try { renderSyncPanel(getSyncState(getActiveChatId())); } catch { /* ignore */ }
    return pill;
}

/** 供测试 / 外部直接按当前状态刷新面板 */
export function refreshSyncPanel() {
    if (typeof document === 'undefined') return;
    try {
        const st = getSyncState(getActiveChatId());
        lastState = st;
        renderSyncPanel(st);
    } catch { /* ignore */ }
}

export function unmountSyncPanel() {
    if (renderTimer) { clearTimeout(renderTimer); renderTimer = null; }
    if (unsub) { try { unsub(); } catch { /* ignore */ } unsub = null; }
    for (const key of Object.keys(els)) {
        try { els[key]?.remove(); } catch { /* ignore */ }
        els[key] = null;
    }
    mounted = false;
}
