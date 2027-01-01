/**
 * ST-LifeLink · 打车引擎（L8 / D33）
 * 职责：估价（距离 + 时间 / 车型计价）、司机信息 AI 生成（rideHail 任务 + 本地兜底）、
 *       六态行程单（叫车→接单→接驾→上车→行驶→到达，声明式按剧情时间差推导，刷新自动补推）、
 *       到达后真实更新当前位置、剧情事件登记、行程注入片段。
 * 约束：时间轴用 geo-engine 声明式状态机（key 固定 'ride_active'，与 ui-geo 横幅对齐）；
 *       不改动 storage.js / ai-router.js / ui-shell.js 任何既有路径；
 *       行程费用仅展示不扣款（钱包扣费归 L7 外卖一并接入 life-engine）。
 * 剧情模拟：不产生任何真实叫车行为。
 */

import { uid } from './utils.js';
import { getChatState, saveChatState, recordPendingStoryEvent, adjustWallet } from './storage.js';
import { recordEcoEvent } from './eco-event-bus.js';
import { ensureGeo, currentPlace, setCurrentPlace, startTimeline, timelineSnapshot, characterPlace, advanceStoryMinutes } from './geo-engine.js';
import { deriveTimelineStage } from './world-clock.js';
import { runLifeLinkAi } from './ai-router.js';
import { notifyUi } from './sync-gate.js';
import { formatWorldMoney } from './world-profile-session.js';
import { parseJsonLoose } from './utils.js';

/** 车型计价表：虚构城市定价，base 起步 / perKm 每公里 / perMin 每分钟 / min 最低消费（D33：估价按距离与时间算） */
export const RIDE_TIERS = {
    express: { id: 'express', label: '快车', base: 8, perKm: 1.8, perMin: 0.3, minFare: 10 },
    premium: { id: 'premium', label: '专车', base: 14, perKm: 3.2, perMin: 0.5, minFare: 16 },
    carpool: { id: 'carpool', label: '拼车', base: 5, perKm: 1.2, perMin: 0.2, minFare: 6 },
};

const RIDE_HISTORY_MAX = 20;
const CITY_SPAN_KM = 14; // 地图坐标系 0-100 对应虚构城市约 14km 直径

/* ---------------- 估价 ---------------- */

function idHash(s) {
    let h = 0;
    const str = String(s || '');
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
    return h;
}

/** 两地点距离（km）：有坐标用坐标换算，缺坐标用 id 确定性伪距离（同一对地点永远同一个数） */
export function distanceBetweenPlaces(st, fromPlaceId, toPlaceId) {
    const g = ensureGeo(st);
    const a = (g.places || []).find((p) => p.id === fromPlaceId);
    const b = (g.places || []).find((p) => p.id === toPlaceId);
    if (!a || !b) return 0;
    if (a.x != null && a.y != null && b.x != null && b.y != null) {
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        return Math.round((d / 100) * CITY_SPAN_KM * 10) / 10;
    }
    const pseudo = 1.2 + ((idHash(`${a.id}>${b.id}`) % 92) / 10);
    return Math.round(pseudo * 10) / 10;
}

/** 单趟估价：距离 + 时间双分量（D33）、费用、预计行车分钟 */
export function estimateRide(st, { toPlaceId, tier = 'express' } = {}) {
    const cur = currentPlace(st);
    const km = distanceBetweenPlaces(st, cur?.id || '', toPlaceId);
    const t = RIDE_TIERS[tier] || RIDE_TIERS.express;
    const durationMin = Math.max(4, Math.round(km * 2.6 + 3));
    const fare = Math.max(t.minFare, Math.round((t.base + t.perKm * km + t.perMin * durationMin) * 10) / 10);
    return { distanceKm: km, fare, durationMin, tier: t };
}

/* ---------------- 司机信息 ---------------- */

const DRIVER_SURNAMES = ['陈', '李', '王', '张', '刘', '杨', '周', '吴', '郑', '赵'];
const DRIVER_MODELS = ['银灰色轩逸', '黑色凯美瑞', '白色朗逸', '深蓝秦PLUS', '灰色雅阁', '白色卡罗拉', '黑色帕萨特'];

function plateChar(pool, seed) {
    return pool.charAt(seed % pool.length);
}

/** AI 生成司机信息（D33：rideHail 任务，默认主模型路由）；失败 / 模型未启用时本地确定性兜底，绝不阻塞叫车 */
export async function generateDriver({ distanceKm } = {}) {
    const fallback = () => {
        const seed = Math.floor(Math.random() * 100000);
        return {
            plate: `A·${plateChar('23456789', seed)}${plateChar('ABCDEFGHJKLM', seed >> 3)}${plateChar('23456789', seed >> 6)}${plateChar('ABCDEFGHJKLM', seed >> 9)}${plateChar('23456789', seed >> 12)}`,
            model: DRIVER_MODELS[seed % DRIVER_MODELS.length],
            driverSurname: DRIVER_SURNAMES[(seed >> 4) % DRIVER_SURNAMES.length],
        };
    };
    try {
        const raw = await runLifeLinkAi({
            task: 'rideHail',
            systemPrompt: '你是剧情模拟器的网约车派单系统。只输出一个 JSON 对象，不要任何解释或代码块标记。',
            userPrompt: `虚构城市网约车派单。行程约 ${distanceKm} 公里。生成司机信息，字段：plate（车牌，格式如 A·3F7K9，城市代码用 A）、model（常见家用车型+颜色，如 银灰色轩逸）、driverSurname（司机姓氏，单字）。`,
            temperature: 0.9,
        });
        const p = parseJsonLoose(raw);
        const plate = String(p?.plate || '').trim();
        const model = String(p?.model || '').trim();
        const surname = String(p?.driverSurname || '').trim();
        if (!plate || !model || !surname) return fallback();
        return { plate, model, driverSurname: surname.slice(0, 1) };
    } catch {
        return fallback();
    }
}

/* ---------------- 行程单生命周期 ---------------- */

function ensureRides(st) {
    const g = ensureGeo(st);
    if (!g.rides) g.rides = { active: null, history: [] };
    if (!Array.isArray(g.rides.history)) g.rides.history = [];
    return g.rides;
}

export function getActiveRide(st) {
    return ensureRides(st).active || null;
}

export function listRideHistory(st, limit = 5) {
    return ensureRides(st).history.slice(-limit).reverse();
}

function tierLabel(id) {
    return (RIDE_TIERS[id] || RIDE_TIERS.express).label;
}

/**
 * 发起叫车。driver 由 generateDriver 预先生成传入；同地出发 / 已有行程时抛错。
 * 起点支持当前位置 / 显式 fromPlaceId / 角色位置（fromCharacter，未知即抛「位置未知」）。
 * D33 六态：叫车 → 接单 → 接驾 → 上车 → 行驶 → 到达；时间轴存 5 个转场步，
 * 阶段由剧情时间差声明式推导（rideSnapshot），刷新 / 重开自动补推。
 */
export function requestRide(st, { toPlaceId, fromPlaceId = '', fromCharacter = '', tier = 'express', driver = null, distanceKm = null, fare = null, durationMin = null } = {}) {
    const g = ensureGeo(st);
    const to = (g.places || []).find((p) => p.id === toPlaceId);
    if (!to) throw new Error('目的地不在地点表中');
    let from = fromPlaceId ? (g.places || []).find((p) => p.id === fromPlaceId) : currentPlace(st);
    if (fromCharacter) {
        const cp = characterPlace(st, fromCharacter);
        if (!cp) throw new Error(`「${fromCharacter}」位置未知，无法从 TA 那里出发`);
        from = cp.place;
    }
    if (from && from.id === toPlaceId) throw new Error('已在这个位置');
    if (getActiveRide(st)) throw new Error('已有进行中的行程，请先完成或取消');

    const est = estimateRide(st, { toPlaceId, tier });
    const km = distanceKm != null ? distanceKm : est.distanceKm;
    const t = est.tier;
    const ride = {
        id: uid('ride'),
        fromPlaceId: from?.id || '',
        fromName: from?.name || '',
        fromCharacter: fromCharacter ? String(fromCharacter) : '',
        toPlaceId,
        toName: to.name,
        tier: t.id,
        tierLabel: t.label,
        distanceKm: km,
        fare: fare != null ? fare : est.fare,
        durationMin: durationMin != null ? durationMin : est.durationMin,
        driver: driver || { plate: '', model: '', driverSurname: '' },
        status: 'active',
        createdAt: `${st.worldTime.date} ${st.worldTime.time}`,
    };

    // 六态中的 5 个转场步；行驶时长按距离 / 速度折算，接驾时长含确定性扰动
    startTimeline(st, {
        key: 'ride_active',
        label: `打车前往${to.name}`,
        steps: [
            { id: 'accept', label: '司机接单', minutes: 1 + (idHash(ride.id) % 2) },
            { id: 'pickup', label: '司机接驾', minutes: 3 + (idHash(`${ride.id}p`) % 5) },
            { id: 'board', label: '上车出发', minutes: 1 },
            { id: 'drive', label: '行驶中', minutes: ride.durationMin },
            { id: 'arrive', label: '到达目的地', minutes: 0 },
        ],
        note: `${t.label} · ${ride.driver.plate || '派单中'} · 预估 ${ride.fare} 元`,
    });

    ensureRides(st).active = ride;
    const calId = uid('cal');
    ride.calendarId = calId;
    const prevPlace = currentPlace(st) || null;
    st.calendar.push({
        id: calId, date: st.worldTime.date, time: st.worldTime.time,
        title: `打车前往「${to.name}」`, note: `${t.label} · 行程中`,
        relatedName: '', done: false, source: 'ride', placeId: to.id, placeName: to.name,
    });
    recordEcoEvent('', {
        app: 'ride', type: 'ride:called', floorIdx: null,
        payload: { rideId: ride.id, toName: to.name, fare: ride.fare },
        inverse: [
            { kind: 'calendar_remove', id: calId },
            { kind: 'geo_timeline_remove', key: 'ride_active' },
            { kind: 'geo_current_restore', before: prevPlace },
        ],
    });
    recordPendingStoryEvent(`用${t.label}叫车前往「${to.name}」（${ride.distanceKm} 公里）`, { type: 'ride', tier: 'core' });
    saveChatState();
    return ride;
}

/**
 * 六态展示（D33：叫车→接单→接驾→上车→行驶→到达）。
 * 声明式时间轴里「接单 / 到达」是时刻、「接驾 / 上车 / 行驶」是区间——
 * phaseIdx 取值 0..4：0 等待接单 / 1 司机接驾中 / 2 已到上车点 / 3 行驶中 / 4 已到达。
 */
export const RIDE_PHASES = ['等待接单', '司机接驾中', '已到上车点', '行驶中', '已到达'];

export function rideStageLabel(phaseIdx) {
    return RIDE_PHASES[Math.max(0, Math.min(RIDE_PHASES.length - 1, Number(phaseIdx) || 0))];
}

/** 由已完成步数（deriveTimelineStage 的 idx）折算展示相位：idx=-1→0，0→1，1→2，2→3，≥3（含 0 分钟到达步坍缩）→4 */
function phaseOfStageIdx(idx, finished) {
    if (finished) return 4;
    return Math.min(4, (Number(idx) || 0) + 1);
}

/**
 * 行程快照：按当前剧情时间声明式推导阶段（刷新 / 重开零补推成本）。
 * 推导到达「到达」态时自动落到达效果（更新位置、转 done、登记事件），幂等。
 */
export function rideSnapshot(st) {
    const rides = ensureRides(st);
    const ride = rides.active;
    if (!ride || ride.status !== 'active') return null;
    const tl = st?.geo?.timelines?.['ride_active'];
    if (!tl) return null;
    const now = { date: st?.worldTime?.date || '', time: st?.worldTime?.time || '' };
    const stage = deriveTimelineStage(tl.startedWt, now, tl.steps);
    if (stage.finished) {
        // 到达效果只落一次
        setCurrentPlace(st, ride.toPlaceId, { source: 'ride' });
        ride.status = 'done';
        ride.finishedAt = `${st.worldTime.date} ${st.worldTime.time}`;
        if (!ride.paid) {
            ride.paid = true;
            adjustWallet(-Number(ride.fare || 0), `打车 · ${ride.toName}`, { source: 'ride' });
            recordEcoEvent('', {
                app: 'ride', type: 'ride:arrived', floorIdx: null,
                payload: { rideId: ride.id, toName: ride.toName, fare: ride.fare },
                inverse: [
                    { kind: 'wallet_delta', delta: -Number(ride.fare || 0), reason: `打车回退退款 · ${ride.toName}`, source: 'ride' },
                    { kind: 'geo_timeline_remove', key: 'ride_active' },
                    { kind: 'calendar_remove', id: ride.calendarId || '' },
                ],
            });
        }
        if (ride.calendarId) {
            const ev = (st.calendar || []).find((x) => x && x.id === ride.calendarId);
            if (ev) { ev.done = true; ev.note = `已到达 · 车费已结清`; }
        }
        recordPendingStoryEvent(`打车到达「${ride.toName}」`, { type: 'ride', tier: 'core' });
        notifyUi('打车', `已到达「${ride.toName}」，当前位置已更新，车费 ${formatWorldMoney(ride.fare, st?.wallet?.currency || '¥')} 已扣`, 'ride');
        // 轻脉冲：BubbleSkin 桌面组件监听（白名单 ride:arrived → status），到达分支 status 翻转天然单次
        try {
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('stll:event', { detail: { type: 'ride:arrived', payload: { to: ride.toName } } }));
            }
        } catch { /* ignore */ }
        saveChatState();
        return { ride, arrived: true, stageIdx: 4, stageLabel: rideStageLabel(4), snap: null };
    }
    const phaseIdx = phaseOfStageIdx(stage.idx, false);
    // 转场轻提示：到上车点 / 已上车各只推一次（幂等标记持久化），用户切去别的 App 也能看到进度
    if (phaseIdx >= 2 && !ride.notifiedAtPickup) {
        ride.notifiedAtPickup = true;
        saveChatState();
        notifyUi('打车', `${ride.driver?.driverSurname || ''}师傅已到${ride.fromName ? `「${ride.fromName}」` : '上车点'}，请上车`, 'ride');
    }
    if (phaseIdx >= 3 && !ride.notifiedRiding) {
        ride.notifiedRiding = true;
        saveChatState();
        notifyUi('打车', `已上车，正在前往「${ride.toName}」`, 'ride');
    }
    return {
        ride,
        arrived: false,
        stageIdx: phaseIdx,
        stageLabel: rideStageLabel(phaseIdx),
        snap: timelineSnapshot(st, 'ride_active'),
    };
}

/** 手动推进：把剧情时钟推到下一转场边界，随后由 rideSnapshot 按新时间自动推导（含到达收尾） */
export function advanceRide(st) {
    const rides = ensureRides(st);
    const ride = rides.active;
    if (!ride || ride.status !== 'active') return null;
    const tl = st?.geo?.timelines?.['ride_active'];
    if (!tl) return null;
    const now = { date: st?.worldTime?.date || '', time: st?.worldTime?.time || '' };
    const stage = deriveTimelineStage(tl.startedWt, now, tl.steps);
    if (stage.finished) return null;
    const targetAcc = tl.steps.slice(0, stage.idx + 2).reduce((a, s) => a + s.minutes, 0);
    advanceStoryMinutes(st, Math.max(1, targetAcc - Math.max(0, stage.elapsedMin)));
    return rideSnapshot(st);
}

/** 取消行程：撤时间轴，单转取消入历史 */
export function cancelRide(st) {
    const rides = ensureRides(st);
    const ride = rides.active;
    if (!ride || ride.status !== 'active') return null;
    const g = ensureGeo(st);
    delete g.timelines['ride_active'];
    ride.status = 'cancelled';
    ride.finishedAt = `${st.worldTime.date} ${st.worldTime.time}`;
    if (ride.calendarId) st.calendar = (st.calendar || []).filter((x) => x && x.id !== ride.calendarId);
    rides.history.push(ride);
    if (rides.history.length > RIDE_HISTORY_MAX) rides.history.splice(0, rides.history.length - RIDE_HISTORY_MAX);
    rides.active = null;
    recordPendingStoryEvent(`取消了前往「${ride.toName}」的${tierLabel(ride.tier)}行程`, { type: 'ride', tier: 'ambient' });
    saveChatState();
    return ride;
}

/** 确认结单：行程入历史 */
export function finishRide(st) {
    const rides = ensureRides(st);
    const ride = rides.active;
    if (!ride || ride.status !== 'done') return null;
    ride.status = 'settled';
    rides.history.push(ride);
    if (rides.history.length > RIDE_HISTORY_MAX) rides.history.splice(0, rides.history.length - RIDE_HISTORY_MAX);
    rides.active = null;
    saveChatState();
    return ride;
}

/* ---------------- 注入片段（L5 同步层落地后与 geoPromptSnippet 拼接接入） ---------------- */

export function ridePromptSnippet(st) {
    const ride = getActiveRide(st);
    if (!ride) return '';
    const parts = [`进行中行程：${tierLabel(ride.tier)}前往「${ride.toName}」（${ride.distanceKm} 公里）`];
    if (ride.driver?.plate) parts.push(`车辆 ${ride.driver.plate}（${ride.driver.model || '未知车型'}，${ride.driver.driverSurname || ''}师傅）`);
    if (ride.status === 'done') parts.push('已到达目的地');
    else {
        const snap = rideSnapshot(st);
        if (snap?.stageLabel) parts.push(`当前状态：${snap.stageLabel}`);
    }
    return parts.join('；');
}
