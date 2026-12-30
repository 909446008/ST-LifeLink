/**
 * ST-LifeLink · 生活效率应用（日历、备忘录待办、统一钱包与背包估价）
 */

import { escapeHtml, formatMoney, advanceDateString, uid, bindSoftConfirm } from './utils.js';
import { getChatState, saveChatState, adjustWallet, upsertBackpackItem, recordPendingStoryEvent } from './storage.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { tryDirectWriteMvuBalance } from './mvu-sync.js';

export function renderCalendarApp(root, { rerender }) {
    const st = getChatState();
    root.innerHTML = `
        <div class="ll-pane">
            <div class="ll-pane-head">
                <div><b>日历</b><span class="ll-sub-inline">${escapeHtml(st.worldTime.date)} ${escapeHtml(st.worldTime.weekday || '')} ${escapeHtml(st.worldTime.time || '')}</span></div>
                <div style="display:flex; gap:6px;">
                    <button type="button" class="ll-btn-xs" id="ll-cal-next">推进一天</button>
                    <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-cal-add">新建日程</button>
                </div>
            </div>
            <div class="ll-list" id="ll-cal-list"></div>
        </div>
    `;
    root.querySelector('#ll-cal-next').onclick = () => {
        const next = advanceDateString(st.worldTime.date, 1);
        st.worldTime.date = next.date;
        if (next.weekday) st.worldTime.weekday = next.weekday;
        st.worldTime.dayCount = (Number(st.worldTime.dayCount) || 1) + 1;
        saveChatState(); rerender();
    };
    root.querySelector('#ll-cal-add').onclick = () => {
        const title = window.prompt('日程标题：', '');
        if (!title || !title.trim()) return;
        const date = window.prompt('日期：', st.worldTime.date) || st.worldTime.date;
        st.calendar.unshift({ id: uid('cal'), date: date.trim(), time: '', title: title.trim(), note: '', relatedName: '', done: false, source: 'user' });
        recordPendingStoryEvent(`你在手机日历新增日程：${date.trim()}「${title.trim()}」`, { type: 'calendar' });
        saveChatState(); syncPromptInjectionToST(); rerender();
    };
    const listEl = root.querySelector('#ll-cal-list');
    if (st.calendar.length === 0) {
        listEl.innerHTML = '<div class="ll-empty-sm">暂无日程，正楼里的约定会自动收录于此</div>';
        return;
    }
    st.calendar.forEach((ev) => {
        const row = document.createElement('div');
        row.className = `ll-card-row ${ev.done ? 'is-done' : ''}`;
        row.innerHTML = `
            <input type="checkbox" ${ev.done ? 'checked' : ''} />
            <div class="ll-row-main">
                <b>${escapeHtml(ev.title)}</b>
                <small>${escapeHtml(ev.date)} ${escapeHtml(ev.time || '')}${ev.relatedName ? ` · ${escapeHtml(ev.relatedName)}` : ''}</small>
            </div>
            <button type="button" class="ll-btn-xs ll-btn-danger">删除</button>
        `;
        row.querySelector('input').onchange = (e) => { ev.done = e.target.checked; saveChatState(); rerender(); };
        bindSoftConfirm(row.querySelector('.ll-btn-danger'), () => {
            st.calendar = st.calendar.filter((x) => x.id !== ev.id); saveChatState(); rerender();
        });
        listEl.appendChild(row);
    });
}

export function renderNotesApp(root, { rerender }) {
    const st = getChatState();
    root.innerHTML = `
        <div class="ll-pane">
            <div class="ll-pane-head">
                <b>备忘录与待办</b>
                <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-nt-add">新建</button>
            </div>
            <div class="ll-list" id="ll-nt-list"></div>
        </div>
    `;
    root.querySelector('#ll-nt-add').onclick = () => {
        const title = window.prompt('标题或待办内容：', '');
        if (!title || !title.trim()) return;
        const content = window.prompt('补充正文（可留空）：', '') || '';
        st.notes.unshift({ id: uid('nt'), title: title.trim(), content: content.trim(), isTodo: true, done: false, updatedAt: Date.now(), source: 'user' });
        recordPendingStoryEvent(`你在手机备忘录记下：「${title.trim()}」`, { type: 'note' });
        saveChatState(); syncPromptInjectionToST(); rerender();
    };
    const listEl = root.querySelector('#ll-nt-list');
    if (st.notes.length === 0) {
        listEl.innerHTML = '<div class="ll-empty-sm">暂无备忘录</div>';
        return;
    }
    st.notes.forEach((n) => {
        const row = document.createElement('div');
        row.className = `ll-card-row ${n.done ? 'is-done' : ''}`;
        row.innerHTML = `
            <input type="checkbox" ${n.done ? 'checked' : ''} />
            <div class="ll-row-main"><b>${escapeHtml(n.title)}</b>${n.content ? `<small>${escapeHtml(n.content)}</small>` : ''}</div>
            <button type="button" class="ll-btn-xs ll-btn-danger">删除</button>
        `;
        row.querySelector('input').onchange = (e) => { n.done = e.target.checked; saveChatState(); rerender(); };
        bindSoftConfirm(row.querySelector('.ll-btn-danger'), () => {
            st.notes = st.notes.filter((x) => x.id !== n.id); saveChatState(); rerender();
        });
        listEl.appendChild(row);
    });
}

export function renderBagWalletApp(root, { rerender, notify }) {
    const st = getChatState();
    const cur = st.wallet.currency || '¥';
    root.innerHTML = `
        <div class="ll-pane">
            <div class="ll-wallet-hero">
                <div>
                    <small>零钱余额</small>
                    <div class="ll-wallet-num">${escapeHtml(formatMoney(st.wallet.balance, cur))}</div>
                </div>
                <div style="display:flex; gap:6px;">
                    <button type="button" class="ll-btn-xs" id="ll-wl-cur">币种</button>
                    <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-wl-adj">记账</button>
                </div>
            </div>
            <div class="ll-pane-head" style="margin-top:6px;">
                <b>背包物品 (${st.backpack.filter((x) => x.status !== 'sold' && x.qty > 0).length})</b>
                <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-bag-add">入包</button>
            </div>
            <div class="ll-list" id="ll-bag-list"></div>
            <div class="ll-sec-title">近期账单</div>
            <div class="ll-list" id="ll-wl-ledger"></div>
        </div>
    `;

    root.querySelector('#ll-wl-cur').onclick = () => {
        const next = window.prompt('输入当前世界观货币符号或单位（如 ¥、两银子、信用点、円）：', cur);
        if (next && next.trim()) { st.wallet.currency = next.trim().slice(0, 8); saveChatState(); rerender(); }
    };
    root.querySelector('#ll-wl-adj').onclick = () => {
        const amt = Number(window.prompt('输入变动金额（正数收入，负数支出）：', '100'));
        if (!Number.isFinite(amt) || amt === 0) return;
        const reason = window.prompt('说明：', amt > 0 ? '剧情入账' : '日常开销') || '手动记账';
        const r = adjustWallet(amt, reason, { source: 'manual' });
        if (!r.ok) { notify(r.error, 'error'); return; }
        tryDirectWriteMvuBalance(r.balance);
        rerender();
    };
    root.querySelector('#ll-bag-add').onclick = () => {
        const name = window.prompt('物品名称：', '');
        if (!name || !name.trim()) return;
        const price = Number(window.prompt(`参考估价 (${cur})：`, '50')) || 0;
        upsertBackpackItem({ name: name.trim(), qty: 1, estimatedPrice: price, source: 'manual' });
        rerender();
    };

    const bagEl = root.querySelector('#ll-bag-list');
    const owned = st.backpack.filter((x) => x.status !== 'sold' && x.qty > 0);
    if (owned.length === 0) {
        bagEl.innerHTML = '<div class="ll-empty-sm">背包空空如也</div>';
    } else {
        owned.forEach((it) => {
            const p = it.customPrice ?? it.estimatedPrice;
            const row = document.createElement('div');
            row.className = 'll-card-row';
            row.innerHTML = `
                <div class="ll-row-main">
                    <b>${escapeHtml(it.name)} ×${it.qty}</b>
                    <small>${it.desc ? `${escapeHtml(it.desc)} · ` : ''}参考价 ${escapeHtml(formatMoney(p, cur))}</small>
                </div>
                <div class="ll-row-acts">
                    <button type="button" class="ll-btn-xs" data-a="price">改价</button>
                    <button type="button" class="ll-btn-xs" data-a="use">消耗</button>
                </div>
            `;
            row.querySelector('[data-a="price"]').onclick = () => {
                const v = Number(window.prompt(`设置「${it.name}」拟售价格 (${cur})：`, String(p || 0)));
                if (Number.isFinite(v) && v >= 0) { it.customPrice = v; saveChatState(); rerender(); }
            };
            row.querySelector('[data-a="use"]').onclick = () => {
                it.qty = Math.max(0, (it.qty || 1) - 1);
                if (it.qty === 0) it.status = 'used';
                recordPendingStoryEvent(`消耗了背包物品「${it.name}」×1`, { type: 'backpack', mvuHint: `背包物品「${it.name}」数量减少 1` });
                saveChatState(); syncPromptInjectionToST(); rerender();
            };
            bagEl.appendChild(row);
        });
    }

    const ledEl = root.querySelector('#ll-wl-ledger');
    if (st.wallet.ledger.length === 0) {
        ledEl.innerHTML = '<div class="ll-empty-sm">暂无流水</div>';
    } else {
        st.wallet.ledger.slice(0, 10).forEach((tx) => {
            const row = document.createElement('div');
            row.className = 'll-card-row';
            row.innerHTML = `
                <div class="ll-row-main"><b>${escapeHtml(tx.reason)}</b><small>${escapeHtml(tx.time)}</small></div>
                <b class="${tx.delta >= 0 ? 'll-num-pos' : 'll-num-neg'}">${tx.delta >= 0 ? '+' : ''}${escapeHtml(formatMoney(tx.delta, cur))}</b>
            `;
            ledEl.appendChild(row);
        });
    }
}
