/**
 * ST-LifeLink · 三端自适应自定义下拉选择器（彻底替代原生 <select>）
 * - 电脑 / 平板：锚定触发器精准弹出并自动上下翻转，点击外部或 Esc 即刻关闭
 * - 手机端（<=760px）：底部滑出 iOS Action Sheet 选择抽屉，点外部遮罩或取消即关
 */

import { escapeHtml, isMobileViewport } from './utils.js';

const CHEV_SVG = '<svg class="ll-svg ll-csel-chev" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';

let activeCloser = null;

export function closeActiveCustomSelect() {
    if (typeof activeCloser === 'function') {
        const fn = activeCloser;
        activeCloser = null;
        fn();
    }
}

function getSelectedLabel(sel) {
    const opt = sel.options[sel.selectedIndex] || sel.options[0];
    return opt ? opt.textContent : '';
}

function isLightContext(el) {
    const host = el?.closest?.('#ll-overlay, .ll-dlg-mask') || document.getElementById('ll-overlay');
    return Boolean(host?.classList.contains('is-light'));
}

function openPortalMenu(sel, triggerBtn) {
    closeActiveCustomSelect();
    const mobile = isMobileViewport();
    const light = isLightContext(triggerBtn);
    const opts = Array.from(sel.options).map((o) => ({ value: o.value, label: o.textContent || '', disabled: o.disabled }));
    const curVal = sel.value;

    const portal = document.createElement('div');
    portal.className = `ll-csel-portal ${mobile ? 'is-sheet' : 'is-pop'} ${light ? 'is-light' : ''}`;
    portal.innerHTML = mobile
        ? `
            <div class="ll-csel-sheet" role="listbox">
                <div class="ll-csel-shead">
                    <span>请选择</span>
                    <button type="button" class="ll-csel-scancel">取消</button>
                </div>
                <div class="ll-csel-slist">
                    ${opts.map((o) => `<button type="button" class="ll-csel-opt ${o.value === curVal ? 'active' : ''}" data-val="${escapeHtml(o.value)}" ${o.disabled ? 'disabled' : ''}><span>${escapeHtml(o.label)}</span>${o.value === curVal ? '<i>✓</i>' : ''}</button>`).join('')}
                </div>
            </div>
        `
        : `
            <div class="ll-csel-menu" role="listbox">
                ${opts.map((o) => `<button type="button" class="ll-csel-opt ${o.value === curVal ? 'active' : ''}" data-val="${escapeHtml(o.value)}" ${o.disabled ? 'disabled' : ''}><span>${escapeHtml(o.label)}</span>${o.value === curVal ? '<i>✓</i>' : ''}</button>`).join('')}
            </div>
        `;
    document.body.appendChild(portal);
    triggerBtn.classList.add('is-open');

    const cleanup = () => {
        portal.remove();
        triggerBtn.classList.remove('is-open');
        document.removeEventListener('keydown', onKey, true);
        window.removeEventListener('resize', cleanup);
        window.removeEventListener('scroll', onScroll, true);
        if (activeCloser === cleanup) activeCloser = null;
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); cleanup(); } };
    const onScroll = (e) => { if (!mobile && !portal.contains(e.target)) cleanup(); };

    activeCloser = cleanup;
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', cleanup);
    window.addEventListener('scroll', onScroll, true);

    if (!mobile) {
        const menu = portal.querySelector('.ll-csel-menu');
        const rect = triggerBtn.getBoundingClientRect();
        const menuW = Math.max(rect.width, 132);
        menu.style.minWidth = `${Math.min(menuW, window.innerWidth - 20)}px`;
        menu.style.maxWidth = `${Math.min(Math.max(menuW + 60, 260), window.innerWidth - 20)}px`;
        const mh = Math.min(menu.scrollHeight || 220, 260);
        const spaceBelow = window.innerHeight - rect.bottom - 10;
        const openUp = spaceBelow < mh && rect.top > spaceBelow;
        const left = Math.max(10, Math.min(rect.left, window.innerWidth - menuW - 10));
        menu.style.left = `${left}px`;
        if (openUp) {
            menu.style.bottom = `${Math.max(10, window.innerHeight - rect.top + 4)}px`;
        } else {
            menu.style.top = `${Math.min(window.innerHeight - 40, rect.bottom + 4)}px`;
        }
    }

    portal.addEventListener('click', (e) => {
        if (e.target === portal || e.target.closest('.ll-csel-scancel')) { cleanup(); return; }
        const opt = e.target.closest('.ll-csel-opt');
        if (!opt || opt.disabled) return;
        const val = opt.dataset.val;
        if (sel.value !== val) {
            sel.value = val;
            triggerBtn.querySelector('.ll-csel-txt').textContent = getSelectedLabel(sel);
            sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        cleanup();
    });
}

export function enhanceCustomSelects(root) {
    if (!root || typeof document === 'undefined') return;
    root.querySelectorAll('select.ll-select, select.ll-wp-select').forEach((sel) => {
        if (sel.dataset.llCselDone === '1') return;
        sel.dataset.llCselDone = '1';
        const wrap = document.createElement('div');
        wrap.className = 'll-csel';
        if (sel.style.width) wrap.style.width = sel.style.width;
        if (sel.style.flex) wrap.style.flex = sel.style.flex;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'll-csel-btn';
        if (sel.style.fontSize) btn.style.fontSize = sel.style.fontSize;
        if (sel.style.padding) btn.style.padding = sel.style.padding;
        btn.innerHTML = `<span class="ll-csel-txt">${escapeHtml(getSelectedLabel(sel))}</span>${CHEV_SVG}`;
        btn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (btn.classList.contains('is-open')) closeActiveCustomSelect();
            else openPortalMenu(sel, btn);
        };
        sel.parentNode.insertBefore(wrap, sel);
        sel.classList.add('ll-csel-native');
        sel.tabIndex = -1;
        wrap.appendChild(sel);
        wrap.appendChild(btn);
    });
}
