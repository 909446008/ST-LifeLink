/**
 * ST-LifeLink · 三态响应式外壳（手机 / 平板 / 电脑，移动端锁死全屏手机态）+ 悬浮入口 + 锁屏通知横幅
 */

import { escapeHtml, formatWorldClock, isMobileViewport } from './utils.js';
import { getSettings, saveSettings } from './settings.js';
import { getChatState, syncContactsFromBubbleBridge } from './storage.js';
import { getBridgeThemeMode } from './bridge-client.js';
import { renderWeChatApp } from './ui-wechat.js';
import { renderQqApp } from './ui-qq.js';
import { renderTiebaApp } from './ui-tieba.js';
import { renderDouyinApp } from './ui-douyin.js';
import { renderContactsApp } from './ui-contacts.js';
import { renderCalendarApp, renderNotesApp, renderBagWalletApp } from './ui-life.js';
import { renderSettingsApp } from './ui-settings.js';

const APPS = [
    { id: 'wechat', label: '微信', icon: '💬' },
    { id: 'qq', label: 'QQ', icon: '🐧' },
    { id: 'tieba', label: '贴吧', icon: '📌' },
    { id: 'douyin', label: '抖音', icon: '🎵' },
    { id: 'contacts', label: '通讯录', icon: '👤' },
    { id: 'calendar', label: '日历', icon: '📅' },
    { id: 'notes', label: '备忘录', icon: '📝' },
    { id: 'wallet', label: '钱包背包', icon: '🎒' },
    { id: 'settings', label: '设置', icon: '⚙' },
];

let overlayEl = null;
let fabEl = null;
let activeApp = 'wechat';
let wechatSubView = 'chats';
let activePeerNorm = '';
let bannerTimer = null;

function getEffectiveShellMode() {
    if (isMobileViewport()) return 'phone';
    const m = getSettings().shellMode || 'phone';
    return ['phone', 'tablet', 'desktop'].includes(m) ? m : 'phone';
}

function getEffectiveTheme() {
    const m = getSettings().themeMode || 'auto';
    if (m === 'light' || m === 'dark') return m;
    return getBridgeThemeMode();
}

export function getUnreadCount() {
    const st = getChatState();
    let total = st.contacts.filter((c) => c.status === 'pending').length;
    for (const msgs of Object.values(st.chats || {})) {
        for (const m of (msgs || [])) if (m.unread) total++;
    }
    return total;
}

export function updateFabBadge() {
    if (!fabEl) return;
    const n = getUnreadCount();
    const b = fabEl.querySelector('.ll-fab-badge');
    if (b) { b.textContent = n > 99 ? '99+' : String(n); b.style.display = n > 0 ? 'inline-flex' : 'none'; }
    fabEl.classList.toggle('is-light', getEffectiveTheme() === 'light');
    fabEl.style.display = getSettings().fabVisible !== false ? 'flex' : 'none';
}

export function showToastNotice(msg, level = 'info') {
    if (typeof window !== 'undefined' && window.toastr) {
        if (level === 'error') window.toastr.error(msg, 'LifeLink');
        else window.toastr.info(msg, 'LifeLink');
        return;
    }
    showPhoneBanner({ title: 'LifeLink', body: msg, app: activeApp });
}

export function showPhoneBanner({ title, body, app = 'wechat', peerNorm = '' }) {
    if (!getSettings().enableNotifications || typeof document === 'undefined') return;
    let bar = document.getElementById('ll-banner');
    if (!bar) {
        bar = document.createElement('div');
        bar.id = 'll-banner';
        document.body.appendChild(bar);
    }
    bar.className = `ll-banner ${getEffectiveTheme() === 'light' ? 'is-light' : ''}`;
    bar.innerHTML = `<div class="ll-banner-t">${escapeHtml(title)}</div><div class="ll-banner-b">${escapeHtml(body)}</div>`;
    bar.onclick = () => {
        bar.classList.remove('is-show');
        if (peerNorm) activePeerNorm = peerNorm;
        activeApp = app || 'wechat';
        openLifeLinkShell();
    };
    requestAnimationFrame(() => bar.classList.add('is-show'));
    if (bannerTimer) clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => bar.classList.remove('is-show'), 3600);
    updateFabBadge();
}

export function closeLifeLinkShell() {
    if (overlayEl) { overlayEl.remove(); overlayEl = null; }
    updateFabBadge();
}

export function renderShellContent() {
    if (!overlayEl) return;
    const st = getChatState();
    const mobile = isMobileViewport();
    const mode = getEffectiveShellMode();
    const theme = getEffectiveTheme();

    overlayEl.className = `ll-overlay ll-mode-${mode} ${theme === 'light' ? 'is-light' : ''}`;
    const clockEl = overlayEl.querySelector('#ll-clock');
    if (clockEl) clockEl.textContent = formatWorldClock(st.worldTime);

    const modeBar = overlayEl.querySelector('#ll-mode-switch');
    if (modeBar) {
        modeBar.style.display = mobile ? 'none' : 'inline-flex';
        modeBar.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.m === mode));
    }

    const unread = getUnreadCount();
    overlayEl.querySelectorAll('[data-app]').forEach((b) => {
        b.classList.toggle('active', b.dataset.app === activeApp);
        const dot = b.querySelector('.ll-nav-dot');
        if (dot) dot.style.display = (b.dataset.app === 'wechat' && unread > 0) ? 'inline-block' : 'none';
    });

    const stage = overlayEl.querySelector('#ll-stage');
    const deps = {
        activePeerNorm,
        setActivePeer: (n) => { activePeerNorm = n; },
        subView: wechatSubView,
        setSubView: (v) => { wechatSubView = v; },
        rerender: () => renderShellContent(),
        notify: showToastNotice,
        openWeChatWith: (norm) => { activePeerNorm = norm; activeApp = 'wechat'; wechatSubView = 'chats'; renderShellContent(); },
    };

    if (activeApp === 'wechat') renderWeChatApp(stage, deps);
    else if (activeApp === 'qq') renderQqApp(stage, deps);
    else if (activeApp === 'tieba') renderTiebaApp(stage, deps);
    else if (activeApp === 'douyin') renderDouyinApp(stage, deps);
    else if (activeApp === 'contacts') renderContactsApp(stage, deps);
    else if (activeApp === 'calendar') renderCalendarApp(stage, deps);
    else if (activeApp === 'notes') renderNotesApp(stage, deps);
    else if (activeApp === 'wallet') renderBagWalletApp(stage, deps);
    else renderSettingsApp(stage, deps);

    updateFabBadge();
}

export function openLifeLinkShell() {
    if (overlayEl) { renderShellContent(); return; }
    syncContactsFromBubbleBridge();
    overlayEl = document.createElement('div');
    overlayEl.id = 'll-overlay';
    overlayEl.innerHTML = `
        <div class="ll-shell" role="dialog" aria-label="LifeLink">
            <div class="ll-statusbar">
                <div class="ll-sb-left">
                    <span class="ll-brand">LifeLink</span>
                    <span class="ll-clock" id="ll-clock"></span>
                </div>
                <div class="ll-sb-right">
                    <div class="ll-mode-switch" id="ll-mode-switch" title="切换显示形态">
                        <button type="button" data-m="phone">手机</button>
                        <button type="button" data-m="tablet">平板</button>
                        <button type="button" data-m="desktop">电脑</button>
                    </div>
                    <button type="button" class="ll-close" id="ll-close" aria-label="关闭">×</button>
                </div>
            </div>
            <div class="ll-body">
                <nav class="ll-nav" id="ll-nav">
                    ${APPS.map((a) => `<button type="button" class="ll-nav-btn" data-app="${a.id}"><span class="ll-nav-ico">${a.icon}</span><span class="ll-nav-lb">${a.label}</span><span class="ll-nav-dot"></span></button>`).join('')}
                </nav>
                <main class="ll-stage" id="ll-stage"></main>
            </div>
        </div>
    `;
    document.body.appendChild(overlayEl);

    overlayEl.addEventListener('click', (e) => { if (e.target === overlayEl) closeLifeLinkShell(); });
    overlayEl.querySelector('#ll-close').onclick = closeLifeLinkShell;
    overlayEl.querySelectorAll('[data-app]').forEach((b) => {
        b.onclick = () => { activeApp = b.dataset.app; renderShellContent(); };
    });
    overlayEl.querySelectorAll('#ll-mode-switch button').forEach((b) => {
        b.onclick = () => { getSettings().shellMode = b.dataset.m; saveSettings(); renderShellContent(); };
    });
    renderShellContent();
}

export function mountLifeLinkFab() {
    if (document.getElementById('ll-fab')) return;
    fabEl = document.createElement('button');
    fabEl.id = 'll-fab';
    fabEl.type = 'button';
    fabEl.title = '打开 LifeLink';
    fabEl.innerHTML = '<span>📱</span><span class="ll-fab-badge" style="display:none;">0</span>';
    document.body.appendChild(fabEl);

    const pos = getSettings().fabPos || { side: 'right', topPct: 62 };
    fabEl.style.top = `${Math.max(12, Math.min(84, Number(pos.topPct) || 62))}%`;
    if (pos.side === 'left') { fabEl.style.left = '18px'; fabEl.style.right = 'auto'; }
    else { fabEl.style.right = '18px'; fabEl.style.left = 'auto'; }

    let dragging = false, moved = false, startY = 0, startX = 0, startTop = 0;
    fabEl.addEventListener('pointerdown', (e) => {
        dragging = true; moved = false; startY = e.clientY; startX = e.clientX;
        startTop = fabEl.getBoundingClientRect().top;
        fabEl.setPointerCapture?.(e.pointerId);
    });
    fabEl.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        if (Math.abs(e.clientY - startY) > 6 || Math.abs(e.clientX - startX) > 6) moved = true;
        if (!moved) return;
        const nextTop = Math.max(48, Math.min(window.innerHeight - 64, startTop + (e.clientY - startY)));
        fabEl.style.top = `${nextTop}px`;
    });
    fabEl.addEventListener('pointerup', (e) => {
        if (!dragging) return;
        dragging = false;
        if (moved) {
            const pct = Math.round((fabEl.getBoundingClientRect().top / Math.max(1, window.innerHeight)) * 100);
            const side = e.clientX < window.innerWidth / 2 ? 'left' : 'right';
            getSettings().fabPos = { side, topPct: Math.max(12, Math.min(84, pct)) };
            fabEl.style.top = `${getSettings().fabPos.topPct}%`;
            if (side === 'left') { fabEl.style.left = '18px'; fabEl.style.right = 'auto'; }
            else { fabEl.style.right = '18px'; fabEl.style.left = 'auto'; }
            saveSettings();
        } else {
            openLifeLinkShell();
        }
    });
    updateFabBadge();
}
