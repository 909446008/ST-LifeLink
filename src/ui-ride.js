/**
 * ST-LifeLink · 打车 App 真身（L8 / D33）
 * 接管 ui-geo-shells.js 中 renderRideShellApp 的主体区。
 * 业务全在 ride-engine（估价 / 司机 AI / 行程状态机），本文件只做三端渲染与交互；
 * 地点卡「打车去这」与日历「叫车前往」入口共用同一套对话框（openQuickRideDialog）。
 * 三端：桌面三栏 / 平板两栏 / 手机单栏（列表经按钮弹层，与地图 App 同构）。
 */

import { escapeHtml } from './utils.js';
import { formatWorldMoney } from './world-profile-session.js';
import { getChatState } from './storage.js';
import { notifyUi } from './sync-gate.js';
import { openFormDialog } from './ui-dialog.js';
import { openAnchorMenu } from './ui-controls.js';
import { ensureGeo, currentPlace, timelineSnapshot } from './geo-engine.js';
import { appFormFactorOf } from './ui-size-class.js';
import {
    RIDE_TIERS, estimateRide, generateDriver, requestRide,
    rideSnapshot, advanceRide, cancelRide, finishRide, getActiveRide, listRideHistory,
} from './ride-engine.js';

let pickedToId = '';
let pickedTier = 'express';

function shellModeOf(root) {
    // 按自身容器宽度分档（桌面窗口缩窄跟随降档）；详见 ui-size-class.appFormFactorOf
    return appFormFactorOf(root);
}

/** 世界观金额显示：画像有货币体系则换算（修仙出灵石），否则回落钱包币种 */
const wm = (st, n) => formatWorldMoney(n, st?.wallet?.currency || '¥');

function tierSegHtml(st, curTier) {
    const cur = st?.wallet?.currency || '¥';
    return Object.values(RIDE_TIERS).map((t) => `
        <button type="button" class="ll-ride-tier ${t.id === curTier ? 'is-on' : ''}" data-tier="${t.id}">
            <b>${t.label}</b><small>起步 ${formatWorldMoney(t.base, cur)} · ${formatWorldMoney(t.perKm, cur)}/公里</small>
        </button>
    `).join('');
}

function placePickHtml(st, curId) {
    const g = ensureGeo(st);
    const list = (g.places || []).filter((p) => p.id !== curId);
    if (!list.length) return '<div class="ll-shell-empty-sm">地点表中没有可选目的地，先在地图 App 添加地点</div>';
    return list.map((p) => `
        <div class="ll-geo-row ${p.id === pickedToId ? 'is-cur' : ''}" data-to="${escapeHtml(p.id)}" role="button" tabindex="0">
            <b>${escapeHtml(p.name)}</b>
        </div>
    `).join('');
}

function stepsHtml(st) {
    const tl = timelineSnapshot(st, 'ride_active');
    if (!tl) return '';
    const rows = tl.steps.map((s, i) => {
        const state = i <= tl.idx ? 'is-done' : (i === tl.idx + 1 ? 'is-now' : '');
        const doneAt = i <= tl.idx ? tl.cur?.doneAt || '' : '';
        return `
            <div class="ll-ride-step ${state}">
                <i></i><b>${escapeHtml(s.label)}</b>
                <small>${state === 'is-done' ? escapeHtml(doneAt || '已完成') : (state === 'is-now' ? '进行中' : `约 ${s.minutes} 分钟`)}</small>
            </div>
        `;
    }).join('');
    return `<div class="ll-ride-steps">${rows}</div>`;
}

function activeRideHtml(st, ride, mode, snap) {
    const done = ride.status === 'done';
    // 行驶中相位的「下一步」就是本相位，不重复展示；其余相位显示下一转场与总剩余
    const nextText = snap?.snap?.next && snap.snap.next.id !== 'drive' ? ` · 下一步：${snap.snap.next.label}` : '';
    const stepText = done
        ? '已到达目的地'
        : (snap?.stageLabel ? `${snap.stageLabel}${nextText} · 总剩余约 ${snap.snap?.etaMin ?? 0} 分钟` : '行程进行中');
    return `
        <div class="ll-ride-driver">
            <div class="ll-ride-plate"><b>${escapeHtml(ride.driver.plate || '派单中')}</b><span>${escapeHtml(ride.driver.model || '')}</span></div>
            <div class="ll-ride-meta">${escapeHtml(ride.driver.driverSurname || '')}师傅 · ${escapeHtml(ride.tierLabel)} · ${ride.distanceKm} 公里 · 预估 ${wm(st, ride.fare)}</div>
        </div>
        ${stepsHtml(st)}
        <div class="ll-ride-now">${escapeHtml(stepText)}</div>
        ${done ? '' : '<div class="ll-ride-meta">行程随剧情时间推进：正楼扫描或手动推进剧情后，阶段自动前进；也可点「推进一步」。</div>'}
        <div class="ll-shell-acts">
            ${done
                ? `<button type="button" class="ll-btn-xs ll-btn-pri" data-act="settle">确认结单</button>`
                : `<button type="button" class="ll-btn-xs ll-btn-pri" data-act="advance">推进一步</button>
                   <button type="button" class="ll-btn-xs" data-act="cancel">取消行程</button>`}
            ${mode !== 'desktop' ? '' : ''}
        </div>
    `;
}

function historyHtml(st) {
    const list = listRideHistory(st, 5);
    if (!list.length) return '';
    return `
        <div class="ll-shell-side-t">近期行程</div>
        ${list.map((r) => `
            <div class="ll-ride-hist">
                <b>${escapeHtml(r.fromName || '出发地')} → ${escapeHtml(r.toName)}</b>
                <small>${escapeHtml(r.createdAt)} · ${escapeHtml(r.tierLabel)} · ${wm(st, r.fare)} · ${({ active: '进行中', done: '已到达', cancelled: '已取消', settled: '已结单' })[r.status] || r.status}</small>
            </div>
        `).join('')}
    `;
}

function estimateText(st) {
    if (!pickedToId) return '选择目的地后显示预估';
    const est = estimateRide(st, { toPlaceId: pickedToId, tier: pickedTier });
    if (!est.distanceKm) return '选择目的地后显示预估';
    return `${est.tier.label} · ${est.distanceKm} 公里 · 预估 ${wm(st, est.fare)} · 行车约 ${est.durationMin} 分钟`;
}

/** 就地叫车对话框：地图地点卡与日历事件共用入口 */
export function openQuickRideDialog(st, toPlaceId, { rerender } = {}) {
    const g = ensureGeo(st);
    const to = (g.places || []).find((p) => p.id === toPlaceId);
    if (!to) { notifyUi('打车', '该地点不在地点表中', 'ride'); return; }
    const cur = currentPlace(st);
    if (cur && cur.id === toPlaceId) { notifyUi('打车', '已在这个位置', 'ride'); return; }
    if (getActiveRide(st)) { notifyUi('打车', '已有进行中的行程，请先在打车页完成或取消', 'ride'); return; }

    const est = estimateRide(st, { toPlaceId, tier: pickedTier });
    openFormDialog({
        title: `叫车前往「${to.name}」`,
        submitText: '确认叫车',
        fields: [
            { name: 'tier', label: `车型（${est.distanceKm} 公里：快车约 ${wm(st, estimateRide(st, { toPlaceId, tier: 'express' }).fare)} / 专车约 ${wm(st, estimateRide(st, { toPlaceId, tier: 'premium' }).fare)} / 拼车约 ${wm(st, estimateRide(st, { toPlaceId, tier: 'carpool' }).fare)}）`, type: 'select', value: pickedTier, options: Object.values(RIDE_TIERS).map((t) => ({ value: t.id, label: `${t.label}（起步 ${wm(st, t.base)} · ${wm(st, t.perKm)}/公里）` })) },
        ],
        onSubmit: async (vals) => {
            pickedTier = vals.tier || 'express';
            notifyUi('打车', '正在派单…', 'ride');
            const driver = await generateDriver({ distanceKm: est.distanceKm });
            try {
                const ride = requestRide(st, { toPlaceId, tier: pickedTier, driver });
                notifyUi('打车', `${ride.driver.driverSurname}师傅的 ${ride.driver.plate} 已接单，前往「${ride.toName}」`, 'ride');
            } catch (err) {
                notifyUi('打车', err?.message || '叫车失败', 'ride');
            }
            if (rerender) rerender();
        },
    });
}

export function renderRideApp(root) {
    const st = getChatState();
    const g = ensureGeo(st);
    const mode = shellModeOf(root);
    const cur = currentPlace(st);
    // 渲染先跑一次声明式快照：剧情时间已越过「到达」边界时自动收尾（更新位置、转 done）
    const snap = rideSnapshot(st);
    const ride = getActiveRide(st);

    if (ride && pickedToId && ride.status === 'active') pickedToId = '';
    if (!pickedToId) {
        const first = (g.places || []).find((p) => p.id !== cur?.id);
        pickedToId = first ? first.id : '';
    }

    const bookingHtml = ride ? '' : `
        <aside class="ll-shell-side">
            <div class="ll-shell-side-t">选择目的地</div>
            ${placePickHtml(st, cur?.id || '')}
        </aside>
        <main class="ll-shell-main">
            <div class="ll-geo-banner">
                <span class="ll-geo-banner-t">出发地：${escapeHtml(cur?.name || '未设定')}</span>
                ${mode !== 'desktop' ? '<button type="button" class="ll-btn-xs" data-act="list">目的地列表</button>' : ''}
            </div>
            <div class="ll-ride-tierseg">${tierSegHtml(st, pickedTier)}</div>
            <div class="ll-ride-est">${escapeHtml(estimateText(st))}</div>
            <div class="ll-shell-acts">
                <button type="button" class="ll-btn-xs ll-btn-pri" data-act="book" ${pickedToId ? '' : 'disabled'}>叫车</button>
            </div>
            ${historyHtml(st)}
        </main>
        <aside class="ll-shell-insp">
            <div class="ll-shell-side-t">叫车说明</div>
            <div class="ll-shell-empty-sm">剧情模拟叫车：选目的地与车型，派单后按剧情时间推进；到达后自动更新当前位置。费用仅展示，扣费接入随外卖钱包统一处理。</div>
        </aside>
    `;

    const activeHtml = ride ? `
        <aside class="ll-shell-side">
            <div class="ll-shell-side-t">行程</div>
            <div class="ll-geo-row is-cur"><b>${escapeHtml(ride.fromName || '出发地')} → ${escapeHtml(ride.toName)}</b></div>
        </aside>
        <main class="ll-shell-main">
            <div class="ll-geo-banner"><span class="ll-geo-banner-t">${ride.status === 'done' ? '已到达「' + escapeHtml(ride.toName) + '」' : '行程进行中'}${ride.status !== 'done' && snap?.stageLabel ? ` · ${escapeHtml(snap.stageLabel)}` : ''}</span></div>
            ${activeRideHtml(st, ride, mode, snap)}
            ${historyHtml(st)}
        </main>
        <aside class="ll-shell-insp">
            <div class="ll-shell-side-t">行程详情</div>
            <div class="ll-shell-empty-sm">到达目的地后会自动更新当前位置；到达后点「确认结单」归档行程。</div>
        </aside>
    ` : '';

    root.innerHTML = `
        <div class="ll-shell-app ll-shell-ride ll-shell-${mode}">
            <div class="ll-shell-head"><b>打车</b><span class="ll-shell-note">剧情模拟 · 不产生真实叫车</span></div>
            <div class="ll-shell-body">${bookingHtml}${activeHtml}</div>
        </div>
    `;

    const rerender = () => renderRideApp(root);

    root.querySelectorAll('[data-to]').forEach((el) => {
        el.addEventListener('click', () => { pickedToId = el.dataset.to || ''; rerender(); });
    });
    root.querySelectorAll('[data-tier]').forEach((el) => {
        el.addEventListener('click', () => { pickedTier = el.dataset.tier || 'express'; rerender(); });
    });
    const bookBtn = root.querySelector('[data-act="book"]');
    if (bookBtn) bookBtn.onclick = () => openQuickRideDialog(st, pickedToId, { rerender });

    const advBtn = root.querySelector('[data-act="advance"]');
    if (advBtn) advBtn.onclick = () => {
        advBtn.disabled = true;
        advanceRide(st); // 到达提示由引擎在到达分支统一推（含车费与位置更新），UI 层不重复弹
        rerender();
    };
    const settleBtn = root.querySelector('[data-act="settle"]');
    if (settleBtn) settleBtn.onclick = () => {
        finishRide(st);
        notifyUi('打车', '行程已归档', 'ride');
        rerender();
    };
    const cancelBtn = root.querySelector('[data-act="cancel"]');
    if (cancelBtn) cancelBtn.onclick = () => {
        cancelRide(st);
        notifyUi('打车', '行程已取消', 'ride');
        rerender();
    };
    const listBtn = root.querySelector('[data-act="list"]');
    if (listBtn) listBtn.onclick = () => {
        openAnchorMenu({
            anchor: listBtn,
            items: (g.places || []).filter((p) => p.id !== cur?.id).map((p) => ({ id: p.id, label: p.name })),
            onPick: (id) => { pickedToId = id; rerender(); },
        });
    };
}
