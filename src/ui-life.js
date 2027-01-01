/**
 * ST-LifeLink · 生活效率应用 v2.3（日历转发至 ui-calendar.js / 备忘录待办排程联动 / 钱包背包与挂闲鱼直达）
 */

import { escapeHtml, uid, bindSoftConfirm } from './utils.js';
import { formatWorldMoney } from './world-profile-session.js';
import { getChatState, saveChatState, adjustWallet, upsertBackpackItem, recordPendingStoryEvent } from './storage.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { tryDirectWriteMvuBalance } from './mvu-sync.js';
import { openFormDialog } from './ui-dialog.js';
import { generateQuest, rollInitialWalletBalance } from './life-engine.js';
import { enqueueGenerateQuest, enqueueRollWallet } from './gate-wiring.js';
import { listItemToXianyu } from './commerce-engine.js';
import { getListLayout } from './ui-size-class.js';
export { renderCalendarApp } from './ui-calendar.js';

let selectedNoteId = '';
let noteMobileDetail = false;

export function renderNotesApp(root, { rerender, notify }) {
    const st = getChatState();
    const layout = getListLayout(root);
    if (selectedNoteId && !st.notes.some((n) => n.id === selectedNoteId)) selectedNoteId = '';
    const stacked = layout.stacked;

    const addNote = async () => {
        const res = await openFormDialog({
            title: '新建备忘录',
            fields: [
                { name: 'title', label: '标题 / 待办', required: true },
                { name: 'content', label: '补充内容', type: 'textarea', rows: 3 },
            ],
            submitText: '保存',
        });
        if (!res?.title) return;
        const created = { id: uid('nt'), title: res.title, content: res.content || '', isTodo: true, done: false, updatedAt: Date.now(), source: 'user' };
        st.notes.unshift(created);
        selectedNoteId = created.id;
        recordPendingStoryEvent(`你在手机备忘录记下：「${res.title}」`, { type: 'note' });
        saveChatState(); syncPromptInjectionToST(); rerender();
    };

    const planNote = async (n) => {
        const res = await openFormDialog({
            title: `排入日历 · ${n.title}`,
            fields: [
                { name: 'date', label: '日期 (YYYY-MM-DD)', value: n.dueDate || st.worldTime.date, required: true },
                { name: 'time', label: '时间（可选）', placeholder: '如 14:00' },
            ],
            submitText: '排入日历',
        });
        if (!res?.date) return;
        n.dueDate = res.date;
        st.calendar.push({ id: uid('cal'), date: res.date, time: res.time || '', title: n.title, note: n.content || '', relatedName: '', noteId: n.id, done: false, source: 'user' });
        st.calendar.sort((a, b) => `${a.date} ${a.time || '99:99'}`.localeCompare(`${b.date} ${b.time || '99:99'}`));
        saveChatState(); notify?.(`已安排到 ${res.date}`); rerender();
    };

    const removeNote = (btn, n) => bindSoftConfirm(btn, () => {
        st.notes = st.notes.filter((x) => x.id !== n.id);
        saveChatState();
        if (selectedNoteId === n.id) selectedNoteId = '';
        noteMobileDetail = false;
        rerender();
    });

    function bindNoteRow(row, n) {
        row.querySelector('input').onchange = (e) => { n.done = e.target.checked; saveChatState(); rerender(); };
        const planBtn = row.querySelector('[data-a="plan"]');
        if (planBtn) planBtn.onclick = (e) => { e.stopPropagation(); planNote(n); };
        const delBtn = row.querySelector('.ll-btn-danger');
        if (delBtn) removeNote(delBtn, n);
        row.onclick = (e) => {
            if (e.target.closest?.('button, input')) return;
            selectedNoteId = n.id;
            noteMobileDetail = true;
            rerender();
        };
    }

    function paintList(container) {
        container.innerHTML = `<div class="ll-pane ll-nt-pane"><div class="ll-pane-head"><b>备忘录与待办</b><button type="button" class="ll-btn-xs ll-btn-pri" id="ll-nt-add">新建</button></div><div class="ll-list" id="ll-nt-list"></div></div>`;
        container.querySelector('#ll-nt-add').onclick = addNote;
        const listEl = container.querySelector('#ll-nt-list');
        if (!st.notes.length) { listEl.innerHTML = '<div class="ll-empty-sm">暂无备忘录</div>'; return; }
        st.notes.forEach((n) => {
            const row = document.createElement('div');
            row.className = `ll-card-row ll-nt-item ${n.done ? 'is-done' : ''}${selectedNoteId === n.id ? ' is-sel' : ''}`;
            row.dataset.id = n.id;
            row.innerHTML = `
                <input type="checkbox" ${n.done ? 'checked' : ''} />
                <div class="ll-row-main">
                    <div class="ll-row-title"><b>${escapeHtml(n.title)}</b>${n.dueDate ? `<span class="ll-note-due">已排 ${escapeHtml(n.dueDate)}</span>` : ''}</div>
                    ${n.content ? `<small>${escapeHtml(n.content)}</small>` : ''}
                </div>
                <div class="ll-row-acts">
                    ${!n.done ? '<button type="button" class="ll-btn-xs" data-a="plan">排日期</button>' : ''}
                    <button type="button" class="ll-btn-xs ll-btn-danger">删除</button>
                </div>
            `;
            bindNoteRow(row, n);
            listEl.appendChild(row);
        });
    }

    function paintDetail(container, n) {
        container.innerHTML = `
            <div class="ll-pane ll-nt-detailpane">
                <div class="ll-pane-head">
                    ${stacked ? '<button type="button" class="ll-btn-xs" id="ll-nt-back">‹ 备忘录</button>' : ''}
                    <b>${escapeHtml(n.title)}</b>
                </div>
                <div class="ll-nt-detail-body">
                    <label class="ll-nt-check"><input type="checkbox" ${n.done ? 'checked' : ''} /><span>${n.done ? '已完成' : '未完成'}</span></label>
                    <div class="ll-nt-content">${n.content ? escapeHtml(n.content) : '（无补充内容）'}</div>
                    ${n.dueDate ? `<div class="ll-note-due">已排 ${escapeHtml(n.dueDate)}</div>` : ''}
                    <div class="ll-nt-detail-acts">
                        ${!n.done ? '<button type="button" class="ll-btn-xs" data-a="plan">排日期</button>' : ''}
                        <button type="button" class="ll-btn-xs ll-btn-danger">删除</button>
                    </div>
                </div>
            </div>
        `;
        const backBtn = container.querySelector('#ll-nt-back');
        if (backBtn) backBtn.onclick = () => { noteMobileDetail = false; rerender(); };
        container.querySelector('.ll-nt-check input').onchange = (e) => { n.done = e.target.checked; saveChatState(); rerender(); };
        const planBtn = container.querySelector('[data-a="plan"]');
        if (planBtn) planBtn.onclick = () => planNote(n);
        removeNote(container.querySelector('.ll-btn-danger'), n);
    }

    if (stacked) {
        const selected = noteMobileDetail ? st.notes.find((n) => n.id === selectedNoteId) : null;
        if (selected) { paintDetail(root, selected); return; }
        noteMobileDetail = false;
        paintList(root);
        return;
    }

    const selected = st.notes.find((n) => n.id === selectedNoteId) || null;
    root.innerHTML = `
        <div class="ll-nt-wrap" data-layout="${layout.mode}">
            <section class="ll-nt-side" id="ll-nt-side"></section>
            <section class="ll-nt-detail" id="ll-nt-detail"></section>
        </div>
    `;
    paintList(root.querySelector('#ll-nt-side'));
    const detailEl = root.querySelector('#ll-nt-detail');
    if (selected) paintDetail(detailEl, selected);
    else detailEl.innerHTML = '<div class="ll-pane ll-nt-detailpane"><div class="ll-empty-sm">从左侧选择备忘录查看内容</div></div>';
}

export function renderBagWalletApp(root, { rerender, notify, openApp }) {
    const st = getChatState();
    const cur = st.wallet.currency || '¥';
    const owned = st.backpack.filter((x) => x.status !== 'sold' && x.qty > 0);
    const isInit = Boolean(st.wallet.initialized);
    root.innerHTML = `
        <div class="ll-pane">
            <div class="ll-wallet-hero">
                <div>
                    <small>零钱余额${st.wallet.originNote ? ` · ${escapeHtml(st.wallet.originNote)}` : ''}</small>
                    <div class="ll-wallet-num">${isInit ? escapeHtml(formatWorldMoney(st.wallet.balance, cur)) : '未推演'}</div>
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
        const b = e.currentTarget; const orig = b.textContent;
        b.disabled = true; b.textContent = '推演中…';
        try {
            const res = await enqueueRollWallet(chatId);
            tryDirectWriteMvuBalance(res.balance);
            notify(`已设定初始资金 ${formatWorldMoney(res.balance, res.currency)}`);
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
    if (!owned.length) bagEl.innerHTML = '<div class="ll-empty-sm">暂无物品</div>';
    else owned.forEach((it) => {
        const p = it.customPrice ?? it.estimatedPrice;
        const row = document.createElement('div'); row.className = 'll-card-row';
        row.innerHTML = `<div class="ll-row-main"><b>${escapeHtml(it.name)} ×${it.qty}</b><small>${it.desc ? `${escapeHtml(it.desc)} · ` : ''}参考价 ${escapeHtml(formatWorldMoney(p, cur))}</small></div><div class="ll-row-acts"><button type="button" class="ll-btn-xs" data-a="sell">挂闲鱼</button><button type="button" class="ll-btn-xs" data-a="price">改价</button><button type="button" class="ll-btn-xs" data-a="use">消耗</button></div>`;
        row.querySelector('[data-a="sell"]').onclick = async () => {
            const res = await openFormDialog({
                title: `挂闲鱼 · ${it.name}`,
                fields: [
                    { name: 'price', label: `挂售价 (${cur})`, type: 'number', value: String(Math.max(1, Math.round((p || 50) * 0.8))), required: true },
                    { name: 'desc', label: '转手文案（成色/出手原因）', value: it.desc || '九成新闲置出，同城可自提' },
                ],
                submitText: '发布上架',
            });
            if (!res || !Number.isFinite(res.price) || res.price <= 0) return;
            try {
                listItemToXianyu({ bagItemId: it.id, price: res.price, desc: res.desc });
                notify('已上架闲鱼');
                if (typeof openApp === 'function') openApp('xianyu');
                else rerender();
            } catch (err) { notify(err.message, 'error'); }
        };
        row.querySelector('[data-a="price"]').onclick = async () => {
            const res = await openFormDialog({ title: `修改估价 · ${it.name}`, fields: [{ name: 'v', label: `价格 (${cur})`, type: 'number', value: String(p || 0), required: true }], submitText: '保存' });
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
        row.innerHTML = `<div class="ll-row-main"><b>${escapeHtml(tx.reason)}</b><small>${escapeHtml(tx.time)}</small></div><b class="${tx.delta >= 0 ? 'll-num-pos' : 'll-num-neg'}">${tx.delta >= 0 ? '+' : ''}${escapeHtml(formatWorldMoney(tx.delta, cur))}</b>`;
        ledEl.appendChild(row);
    });
}
