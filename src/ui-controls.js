/**
 * ST-LifeLink · 三端统一控件（自绘锚定菜单、直选芯片、复制小图标、行尾操作菜单）
 * 只管交互与呈现，不碰业务状态；触控命中不小于 44px，同源按钮再点可关。
 */

import { escapeHtml } from './utils.js';

let activeMenu = null;

const ICO_COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
const ICO_OK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4.5 4.5L19 7"/></svg>';

function closeActiveMenu() {
    if (!activeMenu) return;
    try { activeMenu.remove(); } catch { /* ignore */ }
    const rec = activeMenu._rec;
    activeMenu = null;
    document.removeEventListener('pointerdown', onOutsideDown, true);
    document.removeEventListener('keydown', onMenuKey, true);
    window.removeEventListener('resize', closeActiveMenu);
    rec?.anchor?.classList?.remove('is-menu-open');
    rec?.onClose?.();
}

function onOutsideDown(e) {
    if (!activeMenu) return;
    const rec = activeMenu._rec;
    if (activeMenu.contains(e.target) || rec?.anchor?.contains(e.target)) return;
    closeActiveMenu();
}

function onMenuKey(e) {
    if (e.key === 'Escape') { e.stopPropagation(); closeActiveMenu(); }
}

/**
 * 打开自绘锚定菜单；再点同源按钮、点外或 Esc 关闭。同一时刻只开一个。
 * @param {object} opts
 * @param {HTMLElement} opts.anchor 触发按钮
 * @param {Array<{id:string,label:string,icon?:string,danger?:boolean,disabled?:boolean}>} opts.items
 * @param {Function} opts.onPick (id, item) => void
 * @param {Function} [opts.onClose]
 * @param {'down'|'up'|'auto'} [opts.placement]
 */
export function openAnchorMenu({ anchor, items = [], onPick, onClose, placement = 'auto' } = {}) {
    if (!anchor) return null;
    if (activeMenu && activeMenu._rec?.anchor === anchor) { closeActiveMenu(); return null; }
    closeActiveMenu();
    const menu = document.createElement('div');
    menu.className = 'll-anchor-menu';
    menu.setAttribute('role', 'menu');
    menu.innerHTML = items.map((it) => `
        <button type="button" class="ll-anchor-item ${it.danger ? 'is-danger' : ''}" data-id="${escapeHtml(it.id)}" ${it.disabled ? 'disabled' : ''} role="menuitem">
            ${it.icon ? `<span class="ll-anchor-ico">${it.icon}</span>` : ''}<span>${escapeHtml(it.label)}</span>
        </button>
    `).join('');
    (anchor.closest('#ll-overlay') || document.body).appendChild(menu);
    menu._rec = { anchor, onClose };
    activeMenu = menu;
    anchor.classList.add('is-menu-open');

    const ar = anchor.getBoundingClientRect();
    const host = menu.parentElement.getBoundingClientRect();
    const mw = menu.offsetWidth || 180;
    const mh = menu.offsetHeight || 120;
    let x = ar.left - host.left;
    let y = ar.bottom - host.top + 4;
    if (placement === 'up' || (placement === 'auto' && y + mh > host.height - 8 && ar.top - host.top > mh + 8)) {
        y = ar.top - host.top - mh - 4;
    }
    x = Math.max(8, Math.min(host.width - mw - 8, x));
    y = Math.max(8, Math.min(Math.max(8, host.height - mh - 8), y));
    menu.style.left = `${Math.round(x)}px`;
    menu.style.top = `${Math.round(y)}px`;

    menu.querySelectorAll('.ll-anchor-item').forEach((btn) => {
        btn.onclick = (e) => {
            e.stopPropagation();
            const id = btn.dataset.id;
            closeActiveMenu();
            try { onPick?.(id, items.find((x) => x.id === id)); } catch { /* ignore */ }
        };
    });
    document.addEventListener('pointerdown', onOutsideDown, true);
    document.addEventListener('keydown', onMenuKey, true);
    window.addEventListener('resize', closeActiveMenu);
    return menu;
}

export function closeAllAnchorMenus() {
    closeActiveMenu();
}

/**
 * 三项以内互斥选项直接平铺，点一下即生效，当前项高亮。
 * @param {Array<{id:string,label:string,icon?:string,title?:string}>} options
 */
export function renderOptionChips(options = [], value = '', onPick) {
    const wrap = document.createElement('div');
    wrap.className = 'll-opt-chips';
    wrap.setAttribute('role', 'radiogroup');
    options.forEach((opt) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `ll-opt-chip ${opt.id === value ? 'is-on' : ''}`;
        btn.dataset.val = opt.id;
        btn.title = opt.title || opt.label;
        btn.setAttribute('aria-checked', String(opt.id === value));
        btn.setAttribute('role', 'radio');
        btn.innerHTML = `${opt.icon || ''}${opt.icon ? '' : `<span>${escapeHtml(opt.label)}</span>`}`;
        btn.onclick = () => {
            wrap.querySelectorAll('.ll-opt-chip').forEach((x) => {
                const on = x === btn;
                x.classList.toggle('is-on', on);
                x.setAttribute('aria-checked', String(on));
            });
            try { onPick?.(opt.id, opt); } catch { /* ignore */ }
        };
        wrap.appendChild(btn);
    });
    return wrap;
}

/** 复制小图标按钮；点击短暂变勾，不重建宿主 DOM */
export function makeCopyIconButton({ getText = '', notify = null, title = '复制' } = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'll-copy-ico';
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.innerHTML = ICO_COPY;
    let timer = null;
    btn.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const text = typeof getText === 'function' ? getText() : getText;
        if (!String(text || '').trim()) { notify?.('没有可复制的内容', 'warning'); return; }
        let ok = false;
        try {
            if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(String(text)); ok = true; }
            else {
                const ta = document.createElement('textarea');
                ta.value = String(text);
                ta.style.cssText = 'position:fixed;left:-9999px;opacity:0;';
                document.body.appendChild(ta);
                ta.select();
                ok = document.execCommand('copy');
                ta.remove();
            }
        } catch { ok = false; }
        btn.innerHTML = ok ? ICO_OK : ICO_COPY;
        btn.classList.toggle('is-done', Boolean(ok));
        btn.title = ok ? '已复制' : '复制失败';
        notify?.(ok ? '已复制' : '复制失败', ok ? 'success' : 'warning');
        clearTimeout(timer);
        timer = setTimeout(() => { btn.innerHTML = ICO_COPY; btn.classList.remove('is-done'); btn.title = title; }, 1400);
    };
    return btn;
}

/** 行尾「⋯」操作按钮，菜单再点自身可关 */
export function makeRowMoreButton({ items = [], onPick, title = '更多操作' } = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'll-row-more';
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.textContent = '⋯';
    btn.onclick = (e) => { e.stopPropagation(); openAnchorMenu({ anchor: btn, items, onPick }); };
    return btn;
}
