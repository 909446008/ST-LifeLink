/**
 * ST-LifeLink · macOS 电脑端常驻桌面小组件层（时钟 / 钱包 / 委托任务）
 * - 独立底层常驻桌面，打开任意应用窗口也不会消失
 * - 高对比毛玻璃实底卡（在任意酒馆背景图上都清晰可读）
 * - 全部支持自由拖拽定位 + 右下角自由放大缩小，自动持久化
 */

import { escapeHtml } from './utils.js';
import { formatWorldMoney } from './world-profile-session.js';
import { getSettings, saveSettings } from './settings.js';
import { getChatState, saveChatState } from './storage.js';
import { advanceWorldDay, worldTimeSourceLabel } from './world-clock.js';
import { rollInitialWalletBalance } from './life-engine.js';
import { tryDirectWriteMvuBalance } from './mvu-sync.js';
import { buildQuestWidgetHtml, bindQuestWidgetEvents } from './ui-quest-widget.js';

export function getDefaultDesktopWidgets() {
    return {
        visible: true,
        items: {
            clock: { x: 22, y: 18, w: 256, h: 142 },
            wallet: { x: 22, y: 174, w: 256, h: 150 },
            quest: { x: 294, y: 18, w: 332, h: 258 },
        },
    };
}

function getWidgetStore() {
    const s = getSettings();
    const defs = getDefaultDesktopWidgets();
    if (!s.desktopWidgets || typeof s.desktopWidgets !== 'object') s.desktopWidgets = defs;
    if (s.desktopWidgets.visible === undefined) s.desktopWidgets.visible = true;
    if (!s.desktopWidgets.items || typeof s.desktopWidgets.items !== 'object') s.desktopWidgets.items = { ...defs.items };
    for (const k of Object.keys(defs.items)) {
        if (!s.desktopWidgets.items[k]) s.desktopWidgets.items[k] = { ...defs.items[k] };
    }
    return s.desktopWidgets;
}

function bindDragAndResize(cardEl, headEl, rzEl, stageEl, box, minW = 210, minH = 116) {
    headEl.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button, input')) return;
        e.stopPropagation();
        const sx = e.clientX, sy = e.clientY, ox = box.x, oy = box.y;
        const move = (ev) => {
            const maxX = Math.max(8, (stageEl.clientWidth || 960) - Math.min(box.w, 160));
            const maxY = Math.max(8, (stageEl.clientHeight || 560) - 60);
            box.x = Math.round(Math.max(8, Math.min(maxX, ox + (ev.clientX - sx))));
            box.y = Math.round(Math.max(8, Math.min(maxY, oy + (ev.clientY - sy))));
            cardEl.style.left = `${box.x}px`;
            cardEl.style.top = `${box.y}px`;
        };
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
            saveSettings();
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
    });

    rzEl.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        const sx = e.clientX, sy = e.clientY, ow = box.w, oh = box.h;
        const move = (ev) => {
            const maxW = Math.max(minW, (stageEl.clientWidth || 960) - box.x - 10);
            const maxH = Math.max(minH, (stageEl.clientHeight || 560) - box.y - 10);
            box.w = Math.round(Math.max(minW, Math.min(maxW, ow + (ev.clientX - sx))));
            box.h = Math.round(Math.max(minH, Math.min(maxH, oh + (ev.clientY - sy))));
            cardEl.style.width = `${box.w}px`;
            cardEl.style.height = `${box.h}px`;
        };
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
            saveSettings();
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
    });
}

function createWidgetCard(stageEl, key, title, box, bodyHtml, { minW = 210, minH = 116 } = {}) {
    const card = document.createElement('section');
    card.className = `ll-dwid ll-dwid-${key}`;
    card.dataset.wid = key;
    card.style.left = `${box.x}px`;
    card.style.top = `${box.y}px`;
    card.style.width = `${box.w}px`;
    card.style.height = `${box.h}px`;
    card.innerHTML = `
        <div class="ll-dwid-head" title="拖动调整位置">
            <span class="ll-dwid-title">${escapeHtml(title)}</span>
            <span class="ll-dwid-grip">⋮⋮</span>
        </div>
        <div class="ll-dwid-body">${bodyHtml}</div>
        <div class="ll-dwid-rz" title="拖动调整大小"></div>
    `;
    bindDragAndResize(card, card.querySelector('.ll-dwid-head'), card.querySelector('.ll-dwid-rz'), stageEl, box, minW, minH);
    return card;
}

export function renderDesktopWidgetsLayer(layerEl, stageEl, { openApp, rerender, notify }) {
    const store = getWidgetStore();
    layerEl.style.display = store.visible ? 'block' : 'none';
    layerEl.innerHTML = '';
    if (!store.visible) return;

    const st = getChatState();
    const cur = st.wallet.currency || '¥';
    const ownedCount = (st.backpack || []).filter((x) => x.status !== 'sold' && x.qty > 0).length;

    // 1. 时钟与日期组件
    const clockCard = createWidgetCard(stageEl, 'clock', '剧情时钟', store.items.clock, `
        <div class="ll-dwid-time" data-dwid-time>${escapeHtml(st.worldTime.time || '')}</div>
        <div class="ll-dwid-sub" data-dwid-date>${escapeHtml(st.worldTime.date)} ${escapeHtml(st.worldTime.weekday || '')} · ${worldTimeSourceLabel(st.worldTime)}</div>
        <div class="ll-dwid-foot">
            <button type="button" class="ll-btn-xs" data-act="nextday">推进一天</button>
            <button type="button" class="ll-btn-xs" data-act="cal">日历</button>
        </div>
    `, { minW: 210, minH: 124 });
    clockCard.querySelector('[data-act="nextday"]').onclick = () => {
        const r = advanceWorldDay(st, 1);
        saveChatState(); rerender();
        if (r?.notes?.length) notify(r.notes.join('；'));
    };
    clockCard.querySelector('[data-act="cal"]').onclick = () => openApp('calendar');
    layerEl.appendChild(clockCard);

    // 2. 钱包与背包组件
    const walletCard = createWidgetCard(stageEl, 'wallet', '零钱与背包', store.items.wallet, `
        <div class="ll-dwid-money" data-dwid-money>${st.wallet.initialized ? escapeHtml(formatWorldMoney(st.wallet.balance, cur)) : '未推演'}</div>
        <div class="ll-dwid-sub" data-dwid-wsub>${st.wallet.originNote ? escapeHtml(st.wallet.originNote) : `背包 ${ownedCount} 件物品`}</div>
        <div class="ll-dwid-foot">
            <button type="button" class="ll-btn-xs ll-btn-pri" data-act="roll">${st.wallet.initialized ? '重摇' : 'AI 推演'}</button>
            <button type="button" class="ll-btn-xs" data-act="open" data-dwid-bag>钱包 (${ownedCount})</button>
        </div>
    `, { minW: 220, minH: 128 });
    walletCard.querySelector('[data-act="roll"]').onclick = async (e) => {
        const b = e.currentTarget; const orig = b.textContent;
        b.disabled = true; b.textContent = '推演中…';
        try {
            const res = await rollInitialWalletBalance();
            tryDirectWriteMvuBalance(res.balance);
            notify(`已设定初始资金 ${formatWorldMoney(res.balance, res.currency)}`);
            rerender();
        } catch (err) {
            notify(`推演失败：${err.message}`, 'error');
            b.disabled = false; b.textContent = orig;
        }
    };
    walletCard.querySelector('[data-act="open"]').onclick = () => openApp('wallet');
    layerEl.appendChild(walletCard);

    // 3. 委托任务组件（可拖拽、可放大缩小查看多条委托）
    const questCard = createWidgetCard(stageEl, 'quest', '委托任务', store.items.quest, buildQuestWidgetHtml(st, 'desktop'), { minW: 268, minH: 168 });
    bindQuestWidgetEvents(questCard, { rerender, notify });
    layerEl.appendChild(questCard);
}

/**
 * 窗口内发生消费、收款、推进一天时，原地无闪烁同步底层桌面小组件文字（不重建 DOM）
 */
export function syncDesktopWidgetsContent(layerEl) {
    if (!layerEl) return;
    const st = getChatState();
    const cur = st.wallet.currency || '¥';
    const ownedCount = (st.backpack || []).filter((x) => x.status !== 'sold' && x.qty > 0).length;
    const tEl = layerEl.querySelector('[data-dwid-time]');
    if (tEl) tEl.textContent = st.worldTime.time || '';
    const dEl = layerEl.querySelector('[data-dwid-date]');
    if (dEl) dEl.textContent = `${st.worldTime.date} ${st.worldTime.weekday || ''} · ${worldTimeSourceLabel(st.worldTime)}`;
    const mEl = layerEl.querySelector('[data-dwid-money]');
    if (mEl) mEl.textContent = st.wallet.initialized ? formatWorldMoney(st.wallet.balance, cur) : '未推演';
    const wsEl = layerEl.querySelector('[data-dwid-wsub]');
    if (wsEl) wsEl.textContent = st.wallet.originNote ? st.wallet.originNote : `背包 ${ownedCount} 件物品`;
    const bEl = layerEl.querySelector('[data-dwid-bag]');
    if (bEl) bEl.textContent = `钱包 (${ownedCount})`;
}
