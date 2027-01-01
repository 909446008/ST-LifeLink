/**
 * ST-LifeLink · 打车（Apple HIG 三端原生结构）
 * macOS：行程面板（出发地/目的地 + 车型列表 + 叫车）+ 地图路线预览 + 可选 Inspector
 * iPadOS：行程面板 + 路线预览双栏；iOS：地址与车型列表压栈进入行程追踪页
 * 撤销旧版「三张车型卡 + 底部胶囊 + 整栏叫车说明」的占位结构。
 */

import { escapeHtml, uid } from './utils.js';
import { formatWorldMoney } from './world-profile-session.js';
import { getChatState, saveChatState, adjustWallet } from './storage.js';
import { notifyUi } from './sync-gate.js';
import { openFormDialog } from './ui-dialog.js';
import { ensureGeo, currentPlace, timelineSnapshot } from './geo-engine.js';
import { runLifeLinkAi } from './ai-router.js';
import { parseJsonLoose } from './utils.js';
import {
    RIDE_TIERS, estimateRide, generateDriver, requestRide,
    rideSnapshot, advanceRide, cancelRide, finishRide, getActiveRide, listRideHistory,
} from './ride-engine.js';
import { higTier, higToolbar, higBtn, higNavBar, openHigMenu, attachHigContextMenu } from './ui-hig-kit.js';
import { installRideFoodStyles, routeMapSvg, escapeAttr, attachHigDividers } from './ui-ridefood-kit.js';

const state = {
    fromId: '',
    toId: '',
    tier: 'express',
    inspector: false,
    phoneStage: 'list',
    aiCandidates: [],
    aiLoading: false,
};

function wm(st, n) { return formatWorldMoney(n, st?.wallet?.currency || '¥'); }

function resetIfNeeded(st) {
    const g = ensureGeo(st);
    const cur = currentPlace(st);
    const ids = new Set((g.places || []).map((p) => p.id));
    if (state.fromId && !ids.has(state.fromId)) state.fromId = '';
    if (state.toId && !ids.has(state.toId)) state.toId = '';
    if (!state.fromId) state.fromId = cur?.id || '';
    if (!state.toId) {
        const first = (g.places || []).find((p) => p.id !== state.fromId);
        state.toId = first ? first.id : '';
    }
    if (state.fromId === state.toId) state.toId = '';
}

async function loadAiCandidates(st, rerender, notify) {
    if (state.aiLoading) return;
    state.aiLoading = true;
    rerender();
    const places = ensureGeo(st).places || [];
    const names = places.map((p) => p.name);
    try {
        const raw = await runLifeLinkAi({
            task: 'rideHail',
            systemPrompt: '你是剧情模拟器的出行助手。只能从给定地点列表中推荐 2~3 个符合当前剧情的目的地，不得编造新地点，只输出 JSON 数组。',
            userPrompt: `剧情时间：${st.worldTime?.date || ''} ${st.worldTime?.time || ''}；当前位置：${currentPlace(st)?.name || '未知'}；可选地点：${names.join('、')}。推荐 2~3 个目的地名称，输出 JSON：{"names":["地点名"]}`,
            temperature: 0.7,
        });
        const p = parseJsonLoose(raw);
        const list = Array.isArray(p?.names) ? p.names : Array.isArray(p) ? p : [];
        state.aiCandidates = list
            .map((n) => places.find((x) => x.name === String(n || '').trim()))
            .filter((x) => x && x.id !== state.fromId && x.id !== state.toId)
            .slice(0, 3);
    } catch {
        state.aiCandidates = [];
    }
    state.aiLoading = false;
    if (notify && !state.aiCandidates.length) notify('AI 未给出候选，可直接从地点列表选择');
    rerender();
}

function tierRows(st, fromId, toId) {
    const cur = st.wallet?.currency || '¥';
    return Object.values(RIDE_TIERS).map((t) => {
        const km = fromId && toId ? distanceKmOf(st, fromId, toId) : 0;
        const durationMin = km ? Math.max(4, Math.round(km * 2.6 + 3)) : 0;
        const fare = km ? Math.max(t.minFare, Math.round((t.base + t.perKm * km + t.perMin * durationMin) * 10) / 10) : t.base;
        const eta = 2 + (Math.abs(hashStr(`${fromId}|${toId}|${t.id}`)) % 5);
        return `<button type="button" class="ll-rf-row${state.tier === t.id ? ' is-on' : ''}" data-tier="${t.id}">
            <span class="ll-rf-row-main"><b>${t.label}</b><small>${eta} 分钟到达 · ${km ? `${km} 公里 · 约 ${durationMin} 分钟` : '选择目的地后估算'}</small></span>
            <span class="ll-rf-row-meta"><b>${wm(st, fare)}</b>${km ? '' : '起步'}</span>
        </button>`;
    }).join('');
}

function hashStr(s) {
    let h = 0;
    for (let i = 0; i < String(s).length; i++) h = (h * 31 + String(s).charCodeAt(i)) >>> 0;
    return h;
}

function distanceKmOf(st, fromId, toId) {
    const g = ensureGeo(st);
    const a = (g.places || []).find((p) => p.id === fromId);
    const b = (g.places || []).find((p) => p.id === toId);
    if (!a || !b) return 0;
    if (a.x != null && a.y != null && b.x != null && b.y != null) {
        return Math.round((Math.hypot(a.x - b.x, a.y - b.y) / 100) * 14 * 10) / 10;
    }
    return Math.round((1.2 + (hashStr(`${a.id}>${b.id}`) % 92) / 10) * 10) / 10;
}

function stepsHtml(st) {
    const tl = timelineSnapshot(st, 'ride_active');
    if (!tl) return '';
    return `<div class="ll-rf-steps">${tl.steps.map((s, i) => {
        const cls = i <= tl.idx ? 'is-done' : (i === tl.idx + 1 ? 'is-now' : '');
        return `<div class="ll-rf-step ${cls}"><i></i><b>${escapeHtml(s.label)}</b><small>${i <= tl.idx ? '已完成' : (cls === 'is-now' ? '进行中' : `约 ${s.minutes} 分钟`)}</small></div>`;
    }).join('')}</div>`;
}

function historyRows(st) {
    const list = listRideHistory(st, 4);
    if (!list.length) return '';
    return `<div class="ll-rf-grp">近期行程</div>${list.map((r) => `
        <div class="ll-rf-row" style="cursor:default"><span class="ll-rf-row-main"><b>${escapeHtml(r.fromName || '出发地')} → ${escapeHtml(r.toName)}</b><small>${escapeHtml(r.createdAt)} · ${escapeHtml(r.tierLabel)}</small></span><span class="ll-rf-row-meta">${wm(st, r.fare)}</span></div>
    `).join('')}`;
}

function renderRoutePane(root, st, ride, snap) {
    const g = ensureGeo(st);
    const from = ride
        ? (g.places || []).find((p) => p.id === ride.fromPlaceId) || { name: ride.fromName }
        : (g.places || []).find((p) => p.id === state.fromId);
    const to = ride
        ? (g.places || []).find((p) => p.id === ride.toPlaceId) || { name: ride.toName }
        : (g.places || []).find((p) => p.id === state.toId);
    const est = !ride && state.fromId && state.toId && state.fromId !== state.toId
        ? estimateRide(st, { toPlaceId: state.toId, tier: state.tier }) : null;
    const box = root.querySelector('.ll-rf-route');
    if (!box) return;
    const isDone = ride?.status === 'done';
    const status = ride ? (isDone ? '已到达' : (snap?.stageLabel || '行程进行中')) : (est ? '路线预览' : '待选择目的地');
    box.innerHTML = `
        <div class="ll-rf-route-head"><span>${escapeHtml(status)}</span><span>${ride ? `${ride.distanceKm} 公里 · ${escapeHtml(ride.tierLabel)}` : (est ? `${est.distanceKm} 公里 · 约 ${est.durationMin} 分钟` : '选择出发地与目的地后显示路线')}</span></div>
        <div class="ll-rf-map">${routeMapSvg(from, to)}
            <span class="ll-rf-map-label from">起 · ${escapeHtml(from?.name || '未设定')}</span>
            ${to ? `<span class="ll-rf-map-label to">终 · ${escapeHtml(to.name)}</span>` : ''}
        </div>
        ${ride ? `
            <div class="ll-rf-kv"><span>司机</span><b>${escapeHtml(ride.driver?.driverSurname || '派单中')}师傅 · ${escapeHtml(ride.driver?.plate || '待分配')}</b></div>
            <div class="ll-rf-kv"><span>车型</span><b>${escapeHtml(ride.tierLabel)} · ${escapeHtml(ride.driver?.model || '')}</b></div>
            <div class="ll-rf-kv"><span>预估车费</span><b>${wm(st, ride.fare)}</b></div>
            ${stepsHtml(st)}
            <div class="ll-rf-sheet-acts">
                ${isDone
                    ? '<button type="button" class="ll-rf-cart-btn" data-act="settle">确认结单</button>'
                    : '<button type="button" class="ll-rf-cart-btn" data-act="advance">推进一步</button><button type="button" class="ll-btn-xs" data-act="cancel">取消行程</button>'}
            </div>
        ` : (est ? `
            <div class="ll-rf-kv"><span>出发地</span><b>${escapeHtml(from?.name || '未设定')}</b></div>
            <div class="ll-rf-kv"><span>目的地</span><b>${escapeHtml(to?.name || '')}</b></div>
            <div class="ll-rf-kv"><span>车型</span><b>${escapeHtml(est.tier.label)}</b></div>
            <div class="ll-rf-kv"><span>预估车费</span><b>${wm(st, est.fare)}</b></div>
        ` : '')}
        ${historyRows(st)}
    `;
    bindRouteActs(root, st, () => renderRideApp(root));
}

function bindRouteActs(root, st, rerender) {
    const adv = root.querySelector('[data-act="advance"]');
    if (adv) adv.onclick = () => { adv.disabled = true; advanceRide(st); rerender(); };
    const settle = root.querySelector('[data-act="settle"]');
    if (settle) settle.onclick = () => { finishRide(st); notifyUi('打车', '行程已归档', 'ride'); rerender(); };
    const cancel = root.querySelector('[data-act="cancel"]');
    if (cancel) cancel.onclick = () => { cancelRide(st); notifyUi('打车', '行程已取消', 'ride'); rerender(); };
}

async function confirmBooking(st, rerender, notify) {
    const places = ensureGeo(st).places || [];
    const from = places.find((p) => p.id === state.fromId);
    const to = places.find((p) => p.id === state.toId);
    if (!from || !to || from.id === to.id) { notify?.('请先选择完整的出发地与目的地'); return; }
    if (getActiveRide(st)) { notify?.('已有进行中的行程', 'error'); return; }
    const est = estimateRide(st, { toPlaceId: to.id, tier: state.tier });
    const res = await openFormDialog({
        title: `确认叫车 · ${from.name} → ${to.name}`,
        fields: [{ name: 'ok', label: '明细', type: 'textarea', rows: 3, value: `${est.tier.label} · ${est.distanceKm} 公里 · 约 ${est.durationMin} 分钟\n预估车费 ${wm(st, est.fare)}，确认后写入钱包与日历` }],
        submitText: '确认叫车',
    });
    if (!res) return;
    const pay = adjustWallet(-est.fare, `打车 · ${to.name}`, { source: 'ride' });
    if (!pay.ok) { notify?.(pay.error || '钱包余额不足', 'error'); return; }
    notifyUi('打车', '正在派单…', 'ride');
    const driver = await generateDriver({ distanceKm: est.distanceKm });
    try {
        const ride = requestRide(st, { toPlaceId: to.id, fromPlaceId: from.id, tier: state.tier, driver });
        state.phoneStage = 'detail';
        try {
            const { addCrossModuleEvent } = await import('./ui-calendar.js');
            addCrossModuleEvent({
                title: `乘车前往 ${to.name}`, date: st.worldTime?.date || '', time: st.worldTime?.time || '',
                note: `${from.name} → ${to.name} · ${est.tier.label}`, placeId: to.id, placeName: to.name,
                relatedName: '', source: 'story',
            });
        } catch { /* 日历联动失败不影响叫车 */ }
        notifyUi('打车', `${ride.driver.driverSurname || ''}师傅已接单，前往「${to.name}」`, 'ride');
    } catch (err) {
        adjustWallet(est.fare, `叫车失败退款 · ${to.name}`, { source: 'ride' });
        notifyUi('打车', err?.message || '叫车失败', 'ride');
    }
    rerender();
}

function renderPanel(root, st, rerender, notify, { phone = false } = {}) {
    const g = ensureGeo(st);
    const places = g.places || [];
    const panel = root.querySelector('.ll-rf-panel');
    if (!panel) return;
    const ready = Boolean(state.fromId && state.toId && state.fromId !== state.toId);
    const est = ready ? estimateRide(st, { toPlaceId: state.toId, tier: state.tier }) : null;
    panel.innerHTML = `
        ${!phone ? '<div class="ll-rf-grp">行程设置</div>' : ''}
        <label class="ll-rf-field"><span>出发地</span>
            <select data-f="from"><option value="">选择出发地</option>${places.map((p) => `<option value="${escapeHtml(p.id)}"${p.id === state.fromId ? ' selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}</select>
        </label>
        <label class="ll-rf-field"><span>目的地</span>
            <input data-f="to" list="ll-rf-places" value="${escapeAttr((places.find((p) => p.id === state.toId) || {}).name || '')}" placeholder="输入或选择地图地点" autocomplete="off" />
            <datalist id="ll-rf-places">${places.map((p) => `<option value="${escapeAttr(p.name)}"></option>`).join('')}</datalist>
        </label>
        <div class="ll-rf-grp">地图地点${state.aiCandidates.length ? ' · AI 推荐' : ''}</div>
        ${places.filter((p) => p.id !== state.fromId).slice(0, 6).map((p) => `
            <button type="button" class="ll-rf-row${p.id === state.toId ? ' is-on' : ''}" data-to="${escapeAttr(p.id)}">
                <span class="ll-rf-row-main"><b>${escapeHtml(p.name)}</b></span>
                ${state.aiCandidates.some((c) => c.id === p.id) ? '<span class="ll-rf-ai-tag">推荐</span>' : ''}
            </button>`).join('') || '<div class="ll-rf-empty"><span>地点表为空</span><small>先在「地图」添加常用地点</small></div>'}
        <button type="button" class="ll-btn-xs" data-act="ai" style="margin:6px 0" ${state.aiLoading ? 'disabled' : ''}>${state.aiLoading ? '正在生成候选…' : 'AI 推荐目的地'}</button>
        <div class="ll-rf-grp">车型</div>
        ${tierRows(st, state.fromId, state.toId)}
        <button type="button" class="ll-rf-primary" data-act="book" ${ready ? '' : 'disabled'}>${est ? `叫车 · ${wm(st, est.fare)}` : '叫车'}</button>
    `;
    panel.querySelector('[data-f="from"]').onchange = (e) => {
        state.fromId = e.target.value;
        if (state.fromId === state.toId) state.toId = '';
        rerender();
    };
    const toInput = panel.querySelector('[data-f="to"]');
    toInput.oninput = () => {
        const hit = places.find((p) => p.name === toInput.value.trim());
        state.toId = hit ? hit.id : '';
        const btn = panel.querySelector('[data-act="book"]');
        if (btn) btn.disabled = !state.toId || state.toId === state.fromId;
    };
    toInput.onchange = () => {
        const hit = places.find((p) => p.name === toInput.value.trim());
        state.toId = hit ? hit.id : '';
        rerender();
    };
    panel.querySelectorAll('[data-to]').forEach((b) => {
        b.onclick = () => { state.toId = b.dataset.to; rerender(); };
        attachHigContextMenu(b, [{ id: 'dest', label: '设为目的地' }], () => { state.toId = b.dataset.to; rerender(); });
    });
    panel.querySelectorAll('[data-tier]').forEach((b) => {
        b.onclick = () => { state.tier = b.dataset.tier; rerender(); };
    });
    panel.querySelector('[data-act="ai"]').onclick = () => loadAiCandidates(st, rerender, notify);
    panel.querySelector('[data-act="book"]').onclick = () => confirmBooking(st, rerender, notify);
}

function renderInspector(root, st, ride, snap, showInsp) {
    const insp = root.querySelector('.ll-hig-inspector');
    if (!insp) return;
    if (!showInsp) { insp.style.display = 'none'; return; }
    insp.style.display = '';
    const est = !ride && state.fromId && state.toId && state.fromId !== state.toId
        ? estimateRide(st, { toPlaceId: state.toId, tier: state.tier }) : null;
    insp.innerHTML = `
        <div class="ll-rf-grp" style="font-size:max(12.5px,.8125rem);padding:0 0 8px;border-bottom:1px solid var(--ll-border-soft)">${ride ? '行程说明' : '费用明细'}</div>
        <div class="ll-rf-grp">${ride ? '行程状态' : '预估'}</div>
        ${ride
            ? `<div class="ll-rf-kv"><span>阶段</span><b>${escapeHtml(snap?.stageLabel || '进行中')}</b></div>
               <div class="ll-rf-kv"><span>车费</span><b>${wm(st, ride.fare)}</b></div>
               <div class="ll-rf-kv"><span>距离</span><b>${ride.distanceKm} 公里</b></div>
               <div class="ll-rf-empty small" style="flex:0 0 auto;text-align:left;padding:10px 0">行程随剧情时间推进，到达后自动更新当前位置并同步日历；费用已写入钱包流水。</div>`
            : (est
                ? `<div class="ll-rf-kv"><span>起步价</span><b>${wm(st, est.tier.base)}</b></div>
                   <div class="ll-rf-kv"><span>里程费</span><b>${wm(st, est.tier.perKm)}/公里 × ${est.distanceKm}</b></div>
                   <div class="ll-rf-kv"><span>时长费</span><b>${wm(st, est.tier.perMin)}/分钟 × ${est.durationMin}</b></div>
                   <div class="ll-rf-kv"><span>预估合计</span><b>${wm(st, est.fare)}</b></div>`
                : '<div class="ll-rf-empty" style="flex:0 0 auto;padding:12px 0"><span>选择目的地后显示明细</span></div>')}
    `;
}

export function renderRideApp(root, { rerender, notify } = {}) {
    installRideFoodStyles();
    const st = getChatState();
    ensureGeo(st);
    const snap = rideSnapshot(st);
    const ride = getActiveRide(st);
    resetIfNeeded(st);
    const tier = higTier(root);
    const isPhone = tier === 'phone';
    const showInsp = state.inspector && tier === 'desktop';
    if (ride) state.phoneStage = 'detail';
    else if (state.phoneStage === 'detail') state.phoneStage = 'list';
    const rerenderLocal = () => renderRideApp(root, { rerender, notify });

    const more = higBtn('ll-rf-ride-more', 'ellipsis', '更多');
    const toolbar = isPhone
        ? higNavBar({
            title: state.phoneStage === 'detail' && ride ? '行程追踪' : '打车',
            backLabel: state.phoneStage === 'detail' && ride ? '打车' : '',
            backId: 'll-rf-ride-back',
            trailing: higBtn('ll-rf-ride-more', 'ellipsis', '更多'),
        })
        : higToolbar({
            title: '打车',
            subtitle: `${st.worldTime?.date || ''} ${st.worldTime?.time || ''}`,
            leading: higBtn('ll-rf-ride-refresh', 'arrowClockwise', '刷新 AI 推荐'),
            trailing: `${higBtn('ll-rf-ride-insp', 'infoCircle', '费用明细', { active: showInsp })}${more}`,
        });

    root.innerHTML = `
        <div class="ll-hig-app ll-rf-app" data-app="ride" data-hig="${tier}" data-stage="${isPhone ? state.phoneStage : 'main'}">
            ${toolbar}
            <div class="ll-rf-body">
                ${!isPhone ? `<aside class="ll-hig-rail ll-rf-panel"></aside><div class="ll-hig-divider" data-resize="rail"></div>` : ''}
                <main class="ll-hig-detail ll-rf-route"></main>
                ${showInsp ? '<div class="ll-hig-divider" data-resize="insp"></div>' : ''}
                <aside class="ll-hig-inspector"${showInsp ? '' : ' style="display:none"'}></aside>
            </div>
        </div>
    `;
    if (isPhone) {
        const rail = document.createElement('aside');
        rail.className = 'll-hig-rail ll-rf-panel';
        root.querySelector('.ll-rf-body').appendChild(rail);
        const back = root.querySelector('#ll-rf-ride-back');
        if (back) back.onclick = () => { state.phoneStage = 'list'; rerenderLocal(); };
    }
    const moreBtn = root.querySelector('#ll-rf-ride-more');
    if (moreBtn) moreBtn.onclick = (e) => openHigMenu({
        x: e.clientX, y: e.clientY,
        items: [
            { id: 'ai', label: 'AI 推荐目的地' },
            { id: 'insp', label: showInsp ? '收起费用明细' : '显示费用明细' },
        ],
        onPick: (id) => {
            if (id === 'ai') loadAiCandidates(st, rerenderLocal, notify);
            if (id === 'insp') { state.inspector = !state.inspector; rerenderLocal(); }
        },
    });
    const refreshBtn = root.querySelector('#ll-rf-ride-refresh');
    if (refreshBtn) refreshBtn.onclick = () => loadAiCandidates(st, rerenderLocal, notify);
    const inspBtn = root.querySelector('#ll-rf-ride-insp');
    if (inspBtn) inspBtn.onclick = () => { state.inspector = !state.inspector; rerenderLocal(); };

    if (isPhone && state.phoneStage === 'detail') renderRoutePane(root, st, ride, snap);
    else if (!isPhone) renderRoutePane(root, st, ride, snap);
    renderPanel(root, st, rerenderLocal, notify, { phone: isPhone });
    if (!isPhone) renderInspector(root, st, ride, snap, showInsp);
    attachHigDividers(root.querySelector('.ll-hig-app'), { listMin: 220, listMax: 340, inspMin: 240, inspMax: 380 });
}
