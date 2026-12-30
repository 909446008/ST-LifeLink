/**
 * ST-LifeLink · 生活效率应用 v2.1（真月历网格日历 + 备忘录待办 + 多币种钱包与背包估价，零 window.prompt）
 */

import { escapeHtml, formatMoney, advanceDateString, uid, bindSoftConfirm } from './utils.js';
import { getChatState, saveChatState, adjustWallet, upsertBackpackItem, recordPendingStoryEvent, registerSessionResetHook } from './storage.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { tryDirectWriteMvuBalance } from './mvu-sync.js';
import { openFormDialog } from './ui-dialog.js';
import { rollInitialWalletBalance } from './life-engine.js';

let selectedCalDate = '';
registerSessionResetHook(() => { selectedCalDate = ''; });

function buildMonthGridHtml(worldDateStr, events, pickedDate) {
    const m = String(worldDateStr || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    const now = new Date();
    const y = m ? Number(m[1]) : now.getFullYear();
    const mo = m ? Number(m[2]) : (now.getMonth() + 1);
    const todayDay = m ? Number(m[3]) : now.getDate();
    const firstWk = new Date(y, mo - 1, 1).getDay();
    const daysInMonth = new Date(y, mo, 0).getDate();
    const evDates = new Set((events || []).map((e) => String(e.date || '').trim()));

    const cells = [];
    for (let i = 0; i < firstWk; i++) cells.push('<span class="ll-cal-cell is-empty"></span>');
    for (let d = 1; d <= daysInMonth; d++) {
        const ds = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const isToday = d === todayDay;
        const isPicked = pickedDate === ds;
        const hasEv = evDates.has(ds);
        cells.push(`<button type="button" class="ll-cal-cell ${isToday ? 'is-today' : ''} ${isPicked ? 'is-picked' : ''}" data-ds="${ds}"><span>${d}</span>${hasEv ? '<i class="ll-cal-dot"></i>' : ''}</button>`);
    }
    return `
        <div class="ll-cal-box">
            <div class="ll-cal-month">${y} 年 ${mo} 月</div>
            <div class="ll-cal-wk"><span>日</span><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span></div>
            <div class="ll-cal-grid">${cells.join('')}</div>
        </div>
    `;
}

export function renderCalendarApp(root, { rerender }) {
    const st = getChatState();
    const shownEvents = selectedCalDate ? st.calendar.filter((e) => e.date === selectedCalDate) : st.calendar;

    root.innerHTML = `
        <div class="ll-pane">
            <div class="ll-pane-head">
                <div><b>日历</b><span class="ll-sub-inline">${escapeHtml(st.worldTime.date)} ${escapeHtml(st.worldTime.weekday || '')}</span></div>
                <div style="display:flex; gap:6px;">
                    ${selectedCalDate ? '<button type="button" class="ll-btn-xs" id="ll-cal-all">全部</button>' : ''}
                    <button type="button" class="ll-btn-xs" id="ll-cal-next">推进一天</button>
                    <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-cal-add">新建日程</button>
                </div>
            </div>
            ${buildMonthGridHtml(st.worldTime.date, st.calendar, selectedCalDate)}
            <div class="ll-sec-title">${selectedCalDate ? `${selectedCalDate} 日程` : `全部日程 (${st.calendar.length})`}</div>
            <div class="ll-list" id="ll-cal-list"></div>
        </div>
    `;
    const allBtn = root.querySelector('#ll-cal-all');
    if (allBtn) allBtn.onclick = () => { selectedCalDate = ''; rerender(); };
    root.querySelectorAll('.ll-cal-cell[data-ds]').forEach((b) => {
        b.onclick = () => { selectedCalDate = selectedCalDate === b.dataset.ds ? '' : b.dataset.ds; rerender(); };
    });
    root.querySelector('#ll-cal-next').onclick = () => {
        const next = advanceDateString(st.worldTime.date, 1);
        st.worldTime.date = next.date;
        if (next.weekday) st.worldTime.weekday = next.weekday;
        st.worldTime.dayCount = (Number(st.worldTime.dayCount) || 1) + 1;
        saveChatState(); rerender();
    };
    root.querySelector('#ll-cal-add').onclick = async () => {
        const res = await openFormDialog({
            title: '新建日程',
            fields: [
                { name: 'title', label: '日程标题', required: true },
                { name: 'date', label: '日期', value: selectedCalDate || st.worldTime.date, required: true },
                { name: 'time', label: '时间（可选）', placeholder: '如 19:30' },
                { name: 'rel', label: '相关人物（可选）' },
            ],
            submitText: '保存',
        });
        if (!res?.title) return;
        st.calendar.unshift({ id: uid('cal'), date: res.date, time: res.time || '', title: res.title, note: '', relatedName: res.rel || '', done: false, source: 'user' });
        recordPendingStoryEvent(`你在手机日历新增日程：${res.date}「${res.title}」`, { type: 'calendar' });
        saveChatState(); syncPromptInjectionToST(); rerender();
    };

    const listEl = root.querySelector('#ll-cal-list');
    if (!shownEvents.length) { listEl.innerHTML = '<div class="ll-empty-sm">暂无日程，正楼里的约定会自动收录</div>'; return; }
    shownEvents.forEach((ev) => {
        const row = document.createElement('div');
        row.className = `ll-card-row ${ev.done ? 'is-done' : ''}`;
        row.innerHTML = `<input type="checkbox" ${ev.done ? 'checked' : ''} /><div class="ll-row-main"><b>${escapeHtml(ev.title)}</b><small>${escapeHtml(ev.date)} ${escapeHtml(ev.time || '')}${ev.relatedName ? ` · ${escapeHtml(ev.relatedName)}` : ''}</small></div><button type="button" class="ll-btn-xs ll-btn-danger">删除</button>`;
        row.querySelector('input').onchange = (e) => { ev.done = e.target.checked; saveChatState(); rerender(); };
        bindSoftConfirm(row.querySelector('.ll-btn-danger'), () => { st.calendar = st.calendar.filter((x) => x.id !== ev.id); saveChatState(); rerender(); });
        listEl.appendChild(row);
    });
}

export function renderNotesApp(root, { rerender }) {
    const st = getChatState();
    root.innerHTML = `<div class="ll-pane"><div class="ll-pane-head"><b>备忘录与待办</b><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-nt-add">新建</button></div><div class="ll-list" id="ll-nt-list"></div></div>`;
    root.querySelector('#ll-nt-add').onclick = async () => {
        const res = await openFormDialog({
            title: '新建备忘录',
            fields: [
                { name: 'title', label: '标题 / 待办', required: true },
                { name: 'content', label: '补充内容', type: 'textarea', rows: 3 },
            ],
            submitText: '保存',
        });
        if (!res?.title) return;
        st.notes.unshift({ id: uid('nt'), title: res.title, content: res.content || '', isTodo: true, done: false, updatedAt: Date.now(), source: 'user' });
        recordPendingStoryEvent(`你在手机备忘录记下：「${res.title}」`, { type: 'note' });
        saveChatState(); syncPromptInjectionToST(); rerender();
    };
    const listEl = root.querySelector('#ll-nt-list');
    if (!st.notes.length) { listEl.innerHTML = '<div class="ll-empty-sm">暂无备忘录</div>'; return; }
    st.notes.forEach((n) => {
        const row = document.createElement('div'); row.className = `ll-card-row ${n.done ? 'is-done' : ''}`;
        row.innerHTML = `<input type="checkbox" ${n.done ? 'checked' : ''} /><div class="ll-row-main"><b>${escapeHtml(n.title)}</b>${n.content ? `<small>${escapeHtml(n.content)}</small>` : ''}</div><button type="button" class="ll-btn-xs ll-btn-danger">删除</button>`;
        row.querySelector('input').onchange = (e) => { n.done = e.target.checked; saveChatState(); rerender(); };
        bindSoftConfirm(row.querySelector('.ll-btn-danger'), () => { st.notes = st.notes.filter((x) => x.id !== n.id); saveChatState(); rerender(); });
        listEl.appendChild(row);
    });
}

export function renderBagWalletApp(root, { rerender, notify }) {
    const st = getChatState();
    const cur = st.wallet.currency || '¥';
    const owned = st.backpack.filter((x) => x.status !== 'sold' && x.qty > 0);
    const isInit = Boolean(st.wallet.initialized);
    root.innerHTML = `
        <div class="ll-pane">
            <div class="ll-wallet-hero">
                <div>
                    <small>零钱余额${st.wallet.originNote ? ` · ${escapeHtml(st.wallet.originNote)}` : ''}</small>
                    <div class="ll-wallet-num">${isInit ? escapeHtml(formatMoney(st.wallet.balance, cur)) : '未推演'}</div>
                </div>
                <div style="display:flex; gap:6px; flex-wrap:wrap; justify-content:flex-end;">
                    <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-wl-roll">${isInit ? '重摇余额' : 'AI 推演'}</button>
                    <button type="button" class="ll-btn-xs" id="ll-wl-cur">币种</button>
                    <button type="button" class="ll-btn-xs" id="ll-wl-adj">记账</button>
                </div>
            </div>
            <div class="ll-pane-head" style="margin-top:4px;"><b>背包物品 (${owned.length})</b><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-bag-add">入包</button></div>
            <div class="ll-list" id="ll-bag-list"></div>
            <div class="ll-sec-title">近期账单</div>
            <div class="ll-list" id="ll-wl-ledger"></div>
        </div>
    `;
    root.querySelector('#ll-wl-roll').onclick = async (e) => {
        const b = e.currentTarget;
        const orig = b.textContent;
        b.disabled = true; b.textContent = '推演中…';
        try {
            const res = await rollInitialWalletBalance();
            tryDirectWriteMvuBalance(res.balance);
            notify(`已设定初始资金 ${formatMoney(res.balance, res.currency)}`);
            rerender();
        } catch (err) {
            notify(`推演失败：${err.message}`, 'error');
            b.disabled = false; b.textContent = orig;
        }
    };
    root.querySelector('#ll-wl-cur').onclick = async () => {
        const res = await openFormDialog({ title: '设置货币单位', fields: [{ name: 'c', label: '符号或单位', placeholder: '如 ¥、两银子、信用点、円', value: cur, required: true }], submitText: '保存' });
        if (res?.c) { st.wallet.currency = res.c.slice(0, 8); saveChatState(); rerender(); }
    };
    root.querySelector('#ll-wl-adj').onclick = async () => {
        const res = await openFormDialog({
            title: '手动记账',
            fields: [
                { name: 'amt', label: `金额（正数收入 / 负数支出，${cur}）`, type: 'number', value: '100', required: true },
                { name: 'reason', label: '说明', value: '剧情收支' },
            ],
            submitText: '入账',
        });
        if (!res || !Number.isFinite(res.amt) || res.amt === 0) return;
        const r = adjustWallet(res.amt, res.reason || '手动记账', { source: 'manual' });
        if (!r.ok) { notify(r.error, 'error'); return; }
        tryDirectWriteMvuBalance(r.balance); rerender();
    };
    root.querySelector('#ll-bag-add').onclick = async () => {
        const res = await openFormDialog({
            title: '物品入包',
            fields: [
                { name: 'name', label: '物品名称', required: true },
                { name: 'price', label: `参考估价 (${cur})`, type: 'number', value: '50' },
                { name: 'desc', label: '简介（可选）' },
            ],
            submitText: '存入',
        });
        if (!res?.name) return;
        upsertBackpackItem({ name: res.name, qty: 1, estimatedPrice: res.price || 0, desc: res.desc || '', source: 'manual' });
        rerender();
    };

    const bagEl = root.querySelector('#ll-bag-list');
    if (!owned.length) bagEl.innerHTML = '<div class="ll-empty-sm">背包空空如也</div>';
    else owned.forEach((it) => {
        const p = it.customPrice ?? it.estimatedPrice;
        const row = document.createElement('div'); row.className = 'll-card-row';
        row.innerHTML = `<div class="ll-row-main"><b>${escapeHtml(it.name)} ×${it.qty}</b><small>${it.desc ? `${escapeHtml(it.desc)} · ` : ''}参考价 ${escapeHtml(formatMoney(p, cur))}</small></div><div class="ll-row-acts"><button type="button" class="ll-btn-xs" data-a="price">改价</button><button type="button" class="ll-btn-xs" data-a="use">消耗</button></div>`;
        row.querySelector('[data-a="price"]').onclick = async () => {
            const res = await openFormDialog({ title: `修改「${it.name}」拟售价格`, fields: [{ name: 'v', label: `价格 (${cur})`, type: 'number', value: String(p || 0), required: true }], submitText: '保存' });
            if (res && Number.isFinite(res.v) && res.v >= 0) { it.customPrice = res.v; saveChatState(); rerender(); }
        };
        row.querySelector('[data-a="use"]').onclick = () => {
            it.qty = Math.max(0, (it.qty || 1) - 1); if (it.qty === 0) it.status = 'used';
            recordPendingStoryEvent(`消耗了背包物品「${it.name}」×1`, { type: 'backpack', mvuHint: `背包物品「${it.name}」数量减少 1` });
            saveChatState(); syncPromptInjectionToST(); rerender();
        };
        bagEl.appendChild(row);
    });

    const ledEl = root.querySelector('#ll-wl-ledger');
    if (!st.wallet.ledger.length) ledEl.innerHTML = '<div class="ll-empty-sm">暂无流水</div>';
    else st.wallet.ledger.slice(0, 10).forEach((tx) => {
        const row = document.createElement('div'); row.className = 'll-card-row';
        row.innerHTML = `<div class="ll-row-main"><b>${escapeHtml(tx.reason)}</b><small>${escapeHtml(tx.time)}</small></div><b class="${tx.delta >= 0 ? 'll-num-pos' : 'll-num-neg'}">${tx.delta >= 0 ? '+' : ''}${escapeHtml(formatMoney(tx.delta, cur))}</b>`;
        ledEl.appendChild(row);
    });
}
