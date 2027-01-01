/**
 * ST-LifeLink · 外卖引擎（L7 / D33 commerce 特化）
 * 职责：商家与菜品 AI 生成（foodOrder 任务 + 本地兜底）、购物车计价（配送费按商家确定性推导，估价即实价）、
 *       六段订单状态机（已下单→商家接单→商家备餐→骑手取餐→骑手配送→送达，声明式按剧情时间差推导，刷新自动补推）、
 *       下单即扣款（adjustWallet source=food）、取消限取餐前并全额退款、送达自动入背包、代点推微信消息。
 * 约束：订单存 chatState.food（不动 shop.tbOrders，避免与淘宝物流推进钩子纠缠）；
 *       时间轴用 geo-engine 声明式状态机（key 固定 'delivery_active'，与 ui-geo 横幅对齐）；
 *       不改 storage.js / ai-router.js / ui-shell.js / life-engine.js 任何既有路径；
 *       送达等注入事件不含金额明细（PLAN L7 验收口径）。
 * 剧情模拟：不产生任何真实下单行为。
 */

import { uid, parseJsonLoose, formatMoney } from './utils.js';
import {
    getChatState, saveChatState, recordPendingStoryEvent,
    adjustWallet, upsertBackpackItem, appendChatMessage,
} from './storage.js';
import { bumpAppBadge } from './badges.js';
import { notifyUi } from './sync-gate.js';
import { recordEcoEvent } from './eco-event-bus.js';
import { formatWorldMoney } from './world-profile-session.js';
import {
    ensureGeo, currentPlace, startTimeline, timelineSnapshot, advanceStoryMinutes,
} from './geo-engine.js';
import { deriveTimelineStage } from './world-clock.js';
import { runLifeLinkAi } from './ai-router.js';
import { getDefaultAddress } from './commerce-store.js';

const FOOD_HISTORY_MAX = 20;

/* ---------------- 状态仓 ---------------- */

function ensureFood(st) {
    if (!st.food || typeof st.food !== 'object') st.food = { merchants: [], merchantsAt: '', active: null, history: [] };
    const f = st.food;
    if (!Array.isArray(f.merchants)) f.merchants = [];
    if (!Array.isArray(f.history)) f.history = [];
    if (!f.active || typeof f.active !== 'object') f.active = null;
    return f;
}

function nowTs(st) {
    const wt = st?.worldTime || {};
    return `${wt.date || ''} ${wt.time || ''}`.trim();
}

function idHash(s) {
    let h = 0;
    const str = String(s || '');
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
    return h;
}

function round2(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
}

/* ---------------- 商家与菜品生成 ---------------- */

/** 结合剧情上下文由 AI 动态生成商家与菜品；AI 明确无法生成时返回空数组，不写死固定商家 */
export async function generateMerchants(st = getChatState(), { query = '' } = {}) {
    const cur = currentPlace(st);
    const wt = st?.worldTime || {};
    const balance = Number(st?.wallet?.balance || 0);
    const currency = st?.wallet?.currency || '¥';
    const contacts = (st?.contacts || []).filter((c) => c.status === 'friend').slice(0, 6).map((c) => `${c.name}(${c.relation || '熟人'})`).join('、');
    const context = [
        `剧情时间：${wt.date || ''} ${wt.weekday || ''} ${wt.time || ''}`,
        `当前位置：${cur?.name || '未知'}${cur?.note ? `（${cur.note}）` : ''}`,
        `钱包预算：约 ${balance} ${currency}`,
        `熟人：${contacts || '暂无'}`,
        query ? `用户搜索或换一批倾向：${String(query).slice(0, 40)}` : '',
    ].filter(Boolean).join('；');
    let list = [];
    try {
        const raw = await runLifeLinkAi({
            task: 'foodOrder',
            systemPrompt: '你是剧情模拟器的外卖平台运营系统。只输出一个 JSON 对象，不要任何解释或代码块标记。商家名、菜名、价格、分类必须贴合给定世界观、位置、时间与预算；绝不输出真实品牌或固定样例店名。',
            userPrompt: `${context}。生成 3~6 家贴合当前情境的外卖商家，每家 4~8 道菜品，覆盖不同分类（热销 / 主食 / 饮品 / 甜品等）。输出 JSON：{"merchants":[{"name":"店名","category":"分类","rating":4.6,"monthlySales":320,"distanceKm":1.2,"deliveryMin":25,"dishes":[{"name":"菜名","desc":"短描述","price":18,"category":"热销"}]}]}，价格为正数，rating 3.5~5.0，monthlySales 为正整数。`,
            temperature: 0.95,
        });
        const p = parseJsonLoose(raw);
        const rawList = Array.isArray(p?.merchants) ? p.merchants : [];
        for (const m of rawList) {
            const name = String(m?.name || '').trim().slice(0, 14);
            const dishes = (Array.isArray(m?.dishes) ? m.dishes : [])
                .map((d) => ({
                    name: String(d?.name || '').trim().slice(0, 18),
                    price: Math.max(1, Math.min(9999, Math.round(Number(d?.price) || 0))),
                    desc: String(d?.desc || '').trim().slice(0, 24),
                    category: String(d?.category || '热销').trim().slice(0, 10) || '热销',
                }))
                .filter((d) => d.name && d.price > 0);
            if (name && dishes.length >= 3) {
                list.push({
                    id: uid('mer'), name,
                    category: String(m?.category || '美食').trim().slice(0, 10) || '美食',
                    rating: Math.max(3.5, Math.min(5, Math.round((Number(m?.rating) || 4.6) * 10) / 10)),
                    monthlySales: Math.max(1, Math.round(Number(m?.monthlySales) || 100)),
                    distanceKm: Math.max(0.1, Math.round((Number(m?.distanceKm) || 1.2) * 10) / 10),
                    deliveryMin: Math.max(10, Math.min(90, Math.round(Number(m?.deliveryMin) || 25))),
                    dishes: dishes.slice(0, 8).map((d) => ({ ...d, id: uid('dish') })),
                });
            }
        }
    } catch { /* 模型不可用或解析失败 → 返回空，由 UI 提供重试入口 */ }
    return list.slice(0, 6);
}

/** 确保商家列表存在（首次惰生成），返回 { merchants, generated } */
const LEGACY_MERCHANT_NAMES = new Set(['老张家常菜', '青禾轻食简餐', '暖冬奶茶铺', '老王小炒', '青禾轻食', '甜角奶茶']);

export async function ensureMerchants(st = getChatState()) {
    const f = ensureFood(st);
    if (f.merchants.length && f.merchants.every((m) => LEGACY_MERCHANT_NAMES.has(m?.name))) {
        f.merchants = []; // 清理旧本地兜底池，改由 AI 动态生成
    }
    if (f.merchants.length) return { merchants: f.merchants, generated: false };
    const merchants = await generateMerchants(st);
    f.merchants = merchants;
    f.merchantsAt = nowTs(st);
    saveChatState();
    return { merchants, generated: true };
}

/** 换一批 / 按搜索词重新生成商家（保留进行中订单） */
export async function regenerateMerchants(st = getChatState(), { query = '' } = {}) {
    const f = ensureFood(st);
    f.merchants = await generateMerchants(st, { query });
    f.merchantsAt = nowTs(st);
    saveChatState();
    return f.merchants;
}

export function listMerchants(st = getChatState()) {
    const f = ensureFood(st);
    if (f.merchants.length && f.merchants.every((m) => LEGACY_MERCHANT_NAMES.has(m?.name))) f.merchants = [];
    return f.merchants;
}

export function deliveryFeeOf(mer) {
    return 2 + (idHash(`${mer?.id || ''}f`) % 4);
}

/** 时长推导（分钟）：商家接单 1-2 / 备餐 8-15 / 取餐 5-8 / 配送 10-25，全部由商家 id 确定 */
function stageMinutes(mer) {
    const h = mer?.id || '';
    return {
        accept: 1 + (idHash(h) % 2),
        cook: 8 + (idHash(`${h}c`) % 8),
        pickup: 5 + (idHash(`${h}p`) % 4),
        deliver: Math.max(10, Math.round((Number(mer?.deliveryMin) || 25) * 0.6) + (idHash(`${h}d`) % 8)),
    };
}

/** 购物车估价：小计 + 配送费 + 预计送达总时长 */
export function estimateFood(st, { merchantId, items = [] } = {}) {
    const mer = ensureFood(st).merchants.find((m) => m.id === merchantId);
    if (!mer) return null;
    const subtotal = round2((items || []).reduce((a, i) => a + (Number(i.price) || 0) * (Number(i.qty) || 0), 0));
    const fee = deliveryFeeOf(mer);
    const m = stageMinutes(mer);
    return { subtotal, deliveryFee: fee, total: round2(subtotal + fee), etaMin: m.accept + m.cook + m.pickup + m.deliver, merchant: mer };
}

/* ---------------- 地址解析（送到默认地址或当前位置） ---------------- */

function resolveFoodAddress(st, addrMode) {
    if (addrMode === 'here') {
        const p = currentPlace(st);
        if (!p) throw new Error('未设定当前位置，先在地图 App 设置「我在这里」，或改送默认地址');
        return { label: p.name, detail: p.note || '' };
    }
    const addr = getDefaultAddress();
    if (!addr) throw new Error('地址簿为空，先在淘宝闲鱼添加收货地址，或改送当前位置');
    return { label: addr.label, detail: addr.detail || '' };
}

/* ---------------- 订单生命周期 ---------------- */

export function getActiveFoodOrder(st) {
    return ensureFood(st).active || null;
}

export function listFoodHistory(st, limit = 5) {
    return ensureFood(st).history.slice(-limit).reverse();
}

/** 展示相位（D33 六段：已下单→接单→制作→取餐→配送→送达）：区间制，0..4 */
export const FOOD_PHASES = ['等待商家接单', '商家备餐中', '骑手取餐中', '骑手配送中', '已送达'];

export function foodPhaseLabel(phaseIdx) {
    return FOOD_PHASES[Math.max(0, Math.min(FOOD_PHASES.length - 1, Number(phaseIdx) || 0))];
}

/**
 * 下单。items 来自购物车 [{dishId, name, price, qty}]；addrMode 'default'(地址簿默认) | 'here'(当前位置)；
 * giftPeer { norm, name } 为代点对象（推微信用户消息，餐品不入自己背包）。
 * 下单即扣款：余额不足抛错，订单不创建。
 */
export function placeFoodOrder(st, { merchantId, items = [], addrMode = 'default', giftPeer = null } = {}) {
    const f = ensureFood(st);
    const mer = f.merchants.find((m) => m.id === merchantId);
    if (!mer) throw new Error('商家不存在或已换一批，重新选择');
    const clean = (Array.isArray(items) ? items : [])
        .filter((i) => i && i.name && Number(i.qty) > 0)
        .map((i) => ({
            dishId: String(i.dishId || ''),
            name: String(i.name).slice(0, 20),
            price: Math.max(0, Number(i.price) || 0),
            qty: Math.min(9, Math.max(1, Math.round(Number(i.qty) || 1))),
        }));
    if (!clean.length) throw new Error('购物车是空的，先加购餐品');
    if (getActiveFoodOrder(st)) throw new Error('已有进行中的外卖订单，先送达或取消');
    const addr = resolveFoodAddress(st, addrMode);

    const cur = st.wallet?.currency || '¥';
    const est = estimateFood(st, { merchantId, items: clean });
    if (!est) throw new Error('商家不存在或已换一批，重新选择');
    const balance = Number(st.wallet?.balance || 0);
    if (balance < est.total) throw new Error(`钱包余额不足（需 ${formatWorldMoney(est.total, cur)}，余额 ${formatWorldMoney(balance, cur)}）`);
    const pay = adjustWallet(-est.total, `外卖 · ${mer.name}`, { source: 'food' });
    if (!pay.ok) throw new Error(pay.error || '扣款失败');

    const giftNorm = giftPeer?.norm ? String(giftPeer.norm) : '';
    const giftName = giftPeer?.name ? String(giftPeer.name) : '';
    const order = {
        id: uid('fo'),
        merchantId,
        merchantName: mer.name,
        merchantCategory: mer.category,
        items: clean,
        subtotal: est.subtotal,
        deliveryFee: est.deliveryFee,
        total: est.total,
        currency: cur,
        addrMode: addrMode === 'here' ? 'here' : 'default',
        addrLabel: addr.label,
        addrDetail: addr.detail,
        giftNorm,
        giftName,
        status: 'active',
        createdAt: nowTs(st),
    };

    const m = stageMinutes(mer);
    startTimeline(st, {
        key: 'delivery_active',
        label: `外卖 · ${mer.name}`,
        steps: [
            { id: 'accept', label: '商家接单', minutes: m.accept },
            { id: 'cook', label: '商家备餐', minutes: m.cook },
            { id: 'pickup', label: '骑手取餐', minutes: m.pickup },
            { id: 'deliver', label: '骑手配送', minutes: m.deliver },
            { id: 'arrive', label: '送达', minutes: 0 },
        ],
        note: `${clean.map((i) => `${i.name}×${i.qty}`).join('、')} · 配送中`,
    });

    f.active = order;
    const calId = uid('cal');
    order.calendarId = calId;
    st.calendar.push({
        id: calId, date: st.worldTime.date, time: st.worldTime.time,
        title: `等外卖 · ${mer.name}`, note: clean.map((i) => `${i.name}×${i.qty}`).join('、'),
        relatedName: giftName || '', done: false, source: 'food',
    });
    recordEcoEvent('', {
        app: 'food', type: 'food:ordered', floorIdx: null,
        payload: { orderId: order.id, merchantName: mer.name },
        inverse: [
            { kind: 'wallet_delta', delta: -est.total, reason: `外卖回退退款 · ${mer.name}`, source: 'food' },
            { kind: 'calendar_remove', id: calId },
            { kind: 'geo_timeline_remove', key: 'delivery_active' },
        ],
    });

    if (giftNorm) {
        appendChatMessage(giftNorm, {
            sender: 'user',
            kind: 'text',
            text: `给你点了「${mer.name}」的外卖：${clean.map((i) => `${i.name}×${i.qty}`).join('、')}，约 ${est.etaMin} 分钟后送到「${addr.label}」`,
            time: st.worldTime?.time || '',
            source: 'food',
        });
        recordPendingStoryEvent(`给「${giftName}」代点了外卖（${mer.name}：${clean.map((i) => `${i.name}×${i.qty}`).join('、')}，送到${addr.label}）`, { type: 'food', tier: 'core' });
    } else {
        recordPendingStoryEvent(`点了外卖（${mer.name}：${clean.map((i) => `${i.name}×${i.qty}`).join('、')}，送到${addr.label}）`, { type: 'food', tier: 'core' });
    }
    saveChatState();
    return order;
}

/**
 * 订单快照：按当前剧情时间声明式推导阶段（刷新 / 重开零补推成本）。
 * 推导到「送达」时自动落送达效果（入背包 / 徽章 / 事件），幂等。
 */
export function foodSnapshot(st) {
    const f = ensureFood(st);
    const order = f.active;
    if (!order || order.status !== 'active') return null;
    const tl = st?.geo?.timelines?.['delivery_active'];
    if (!tl) return null;
    const now = { date: st?.worldTime?.date || '', time: st?.worldTime?.time || '' };
    const stage = deriveTimelineStage(tl.startedWt, now, tl.steps);
    if (stage.finished) {
        // 送达效果只落一次（active 单在转 done 后 snapshot 返回 null，不再重入）
        if (!order.giftNorm) {
            for (const i of order.items) {
                upsertBackpackItem({ name: i.name, qty: i.qty, desc: `${order.merchantName} 外卖`, estimatedPrice: i.price, source: 'food' });
            }
        }
        order.status = 'done';
        order.finishedAt = nowTs(st);
        bumpAppBadge('food', 1);
        recordPendingStoryEvent(
            order.giftNorm
                ? `给「${order.giftName}」代点的外卖（${order.merchantName}）已送达「${order.addrLabel}」`
                : `外卖已送达「${order.addrLabel}」（${order.merchantName}：${order.items.map((i) => `${i.name}×${i.qty}`).join('、')}）`,
            { type: 'food', tier: 'core' },
        );
        notifyUi('外卖', order.giftNorm
            ? `给「${order.giftName}」代点的外卖已送达「${order.addrLabel}」`
            : `「${order.merchantName}」的外卖已送达「${order.addrLabel}」`, 'food');
        // 轻脉冲：BubbleSkin 桌面组件监听（白名单 food:delivered → status），送达分支 status 翻转天然单次
        try {
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('stll:event', { detail: { type: 'food:delivered', payload: { merchant: order.merchantName, addr: order.addrLabel, gift: order.giftName || '' } } }));
            }
        } catch { /* ignore */ }
        saveChatState();
        return { order, delivered: true, phaseIdx: 4, phaseLabel: foodPhaseLabel(4), snap: null };
    }
    const phaseIdx = Math.min(4, (Number(stage.idx) || 0) + 1);
    // 转场轻提示：进入配送只推一次（幂等标记持久化），用户切去别的 App 也能看到进度
    if (phaseIdx >= 3 && !order.notifiedRiding) {
        order.notifiedRiding = true;
        saveChatState();
        notifyUi('外卖', `骑手已取餐，正在配送「${order.merchantName}」的外卖`, 'food');
    }
    return {
        order,
        delivered: false,
        phaseIdx,
        phaseLabel: foodPhaseLabel(phaseIdx),
        snap: timelineSnapshot(st, 'delivery_active'),
    };
}

/** 手动推进：把剧情时钟推到下一转场边界，随后由 foodSnapshot 按新时间自动推导（含送达收尾） */
export function advanceFoodOrder(st) {
    const f = ensureFood(st);
    const order = f.active;
    if (!order || order.status !== 'active') return null;
    const tl = st?.geo?.timelines?.['delivery_active'];
    if (!tl) return null;
    const now = { date: st?.worldTime?.date || '', time: st?.worldTime?.time || '' };
    const stage = deriveTimelineStage(tl.startedWt, now, tl.steps);
    if (stage.finished) return null;
    const targetAcc = tl.steps.slice(0, stage.idx + 2).reduce((a, s) => a + s.minutes, 0);
    advanceStoryMinutes(st, Math.max(1, targetAcc - Math.max(0, stage.elapsedMin)));
    return foodSnapshot(st);
}

/**
 * 取消订单：限「骑手取餐前」（商家接单 / 备餐阶段），全额退款；
 * 取餐后（配送阶段起）不可取消。
 */
export function cancelFoodOrder(st) {
    const f = ensureFood(st);
    const order = f.active;
    if (!order || order.status !== 'active') return null;
    const tl = st?.geo?.timelines?.['delivery_active'];
    const now = { date: st?.worldTime?.date || '', time: st?.worldTime?.time || '' };
    const stage = tl ? deriveTimelineStage(tl.startedWt, now, tl.steps) : null;
    if (stage && Number(stage.idx) >= 2) throw new Error('骑手已取餐，无法取消');
    ensureGeo(st);
    delete st.geo.timelines['delivery_active'];
    if (order.calendarId) st.calendar = (st.calendar || []).filter((x) => x && x.id !== order.calendarId);
    const prior = (st.ecoTimeline || []).find((e) => e && e.payload?.orderId === order.id && e.type === 'food:ordered' && e.status === 'active');
    if (prior) prior.status = 'cancelled';
    adjustWallet(order.total, `外卖取消退款 · ${order.merchantName}`, { source: 'food' });
    order.status = 'refunded';
    order.finishedAt = nowTs(st);
    f.history.push(order);
    if (f.history.length > FOOD_HISTORY_MAX) f.history.splice(0, f.history.length - FOOD_HISTORY_MAX);
    f.active = null;
    recordPendingStoryEvent(`取消了「${order.merchantName}」的外卖订单，餐款已全额退回`, { type: 'food', tier: 'ambient' });
    saveChatState();
    return order;
}

/** 收下订单：送达单归档入历史 */
export function settleFoodOrder(st) {
    const f = ensureFood(st);
    const order = f.active;
    if (!order || order.status !== 'done') return null;
    order.status = 'settled';
    f.history.push(order);
    if (f.history.length > FOOD_HISTORY_MAX) f.history.splice(0, f.history.length - FOOD_HISTORY_MAX);
    f.active = null;
    saveChatState();
    return order;
}

/* ---------------- 注入片段（L5 同步层落地后与 geoPromptSnippet 拼接接入；不含金额明细） ---------------- */

export function foodPromptSnippet(st) {
    const order = getActiveFoodOrder(st);
    if (!order) return '';
    const parts = [`进行中外卖：${order.merchantName}（${order.items.map((i) => `${i.name}×${i.qty}`).join('、')}），送到「${order.addrLabel}」`];
    if (order.giftName) parts.push(`为${order.giftName}代点`);
    if (order.status === 'done') parts.push('已送达');
    else {
        const snap = foodSnapshot(st);
        if (snap?.phaseLabel) parts.push(`当前状态：${snap.phaseLabel}`);
    }
    return parts.join('；');
}

/** QQ 拼单分享卡：把当前外卖订单作为拼单卡发进 QQ 群/好友，写入生态事件日志支持回退 */
export function shareFoodGroupBuy(st, { groupId = '', note = '' } = {}) {
    const order = getActiveFoodOrder(st);
    if (!order) return null;
    const groups = Array.isArray(st.qqGroups) ? st.qqGroups : [];
    const grp = (groupId && groups.find((g) => g && g.id === groupId)) || groups[0];
    if (!grp) return null;
    const mid = uid('qm');
    grp.messages.push({
        id: mid, author: '我', kind: 'groupbuy', app: 'food',
        text: note || `一起拼单？「${order.merchantName}」${order.items.map((i) => `${i.name}×${i.qty}`).join('、')}`,
        payload: { orderId: order.id, merchantName: order.merchantName, items: order.items.map((i) => i.name), status: 'open' },
        time: st.worldTime?.time || '',
    });
    order.sharedToGroup = grp.id;
    recordEcoEvent('', {
        app: 'food', type: 'food:groupbuy_shared', floorIdx: null,
        payload: { orderId: order.id, groupId: grp.id },
        inverse: { kind: 'qqgroup_message_remove', id: mid, groupId: grp.id },
    });
    saveChatState();
    return { id: mid, groupId: grp.id };
}
