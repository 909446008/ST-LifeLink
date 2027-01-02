/**
 * ST-LifeLink · 三端悬浮轻弹幕 / 通知流播报（悬停暂停、可手叉、精准跳子页）
 * - 手机端：状态栏 / 安全区下方轻盈滑出胶囊，避开刘海与挖孔（最多 2 条）
 * - 平板端：右上角磨砂通知栈（最多 3 条）
 * - 电脑端：右上角通知栈 或 顶部单行飘屏弹幕（悬停即停方便点击直达）
 */

import { escapeHtml, detectRealDeviceType, isMobileViewport } from './utils.js';
import { getSettings } from './settings.js';
import { getEffectiveThemeMode } from './theme.js';

const APP_BADGE = {
    wechat: { label: '微信', color: '#22c55e' },
    qq: { label: 'QQ', color: '#38bdf8' },
    quest: { label: '委托', color: '#f59e0b' },
    tieba: { label: '贴吧', color: '#6366f1' },
    douyin: { label: '抖音', color: '#ec4899' },
    taobao: { label: '淘宝', color: '#ea580c' },
    xianyu: { label: '闲鱼', color: '#d97706' },
    calendar: { label: '日历', color: '#ef4444' },
    commerce: { label: '商城', color: '#f97316' },
    ride: { label: '打车', color: '#10b981' },
    food: { label: '外卖', color: '#f97316' },
    map: { label: '地图', color: '#0ea5e9' },
    contacts: { label: '通讯录', color: '#64748b' },
    notes: { label: '备忘录', color: '#eab308' },
    wallet: { label: '钱包', color: '#22c55e' },
};

let jumpCallback = null;
let laneSeed = 0;

export function setDanmakuJumpHandler(fn) {
    jumpCallback = typeof fn === 'function' ? fn : null;
}

function resolveDisplayMode() {
    const shell = document.getElementById('ll-overlay');
    if (shell?.classList.contains('ll-mode-phone')) return 'phone';
    if (shell?.classList.contains('ll-mode-tablet')) return 'tablet';
    if (shell?.classList.contains('ll-mode-desktop')) return 'desktop';
    if (isMobileViewport()) return 'phone';
    const s = getSettings();
    if (s.lockDeviceMode) return detectRealDeviceType();
    if (s.shellMode === 'phone' || s.shellMode === 'tablet' || s.shellMode === 'desktop') return s.shellMode;
    return detectRealDeviceType();
}

function ensureHost(mode, style) {
    const isBarrage = style === 'barrage' && mode === 'desktop';
    const id = isBarrage ? 'll-dm-barrage-host' : 'll-dm-toast-host';
    const otherId = isBarrage ? 'll-dm-toast-host' : 'll-dm-barrage-host';
    document.getElementById(otherId)?.remove();
    let host = document.getElementById(id);
    if (!host) {
        host = document.createElement('div');
        host.id = id;
        document.body.appendChild(host);
    }
    const isLight = getEffectiveThemeMode() === 'light';
    const useHost = (getSettings().panelSkinMode || 'host') !== 'builtin';
    host.className = `${id} is-${mode} ${isLight ? 'is-light' : ''} ${useHost ? 'is-host-skin' : ''}`;
    return host;
}

export function emitDanmakuNotice({ app = 'wechat', title = '新动态', body = '', peerNorm = '', subView = '' } = {}) {
    if (typeof document === 'undefined') return false;
    const s = getSettings();
    const cfg = s.danmaku;
    if (!cfg?.enabled) return false;
    const appKey = APP_BADGE[app] ? app : 'wechat';
    const switchKey = (appKey === 'taobao' || appKey === 'xianyu') ? 'commerce' : appKey;
    if (cfg.apps && cfg.apps[switchKey] === false) return false;

    const mode = resolveDisplayMode();
    const style = (mode === 'desktop' && cfg.style === 'barrage') ? 'barrage' : 'toast';
    const host = ensureHost(mode, style);
    const meta = APP_BADGE[appKey];

    const item = document.createElement('div');
    item.setAttribute('role', 'button');
    item.className = style === 'barrage' ? 'll-dm-pill is-barrage' : 'll-dm-pill is-toast';
    item.style.setProperty('--dm-accent', meta.color);
    item.innerHTML = style === 'barrage'
        ? `<span class="ll-dm-tag">${escapeHtml(meta.label)}</span><span class="ll-dm-inline"><b>${escapeHtml(title)}</b>：${escapeHtml(body)}</span>`
        : `<span class="ll-dm-tag">${escapeHtml(meta.label)}</span><span class="ll-dm-copy"><b>${escapeHtml(title)}</b><i>${escapeHtml(body)}</i></span><button type="button" class="ll-dm-x" aria-label="关闭">×</button>`;

    const closeBtn = item.querySelector('.ll-dm-x');
    if (closeBtn) closeBtn.onclick = (e) => { e.stopPropagation(); item.remove(); };
    item.onclick = (e) => {
        e.stopPropagation();
        item.remove();
        jumpCallback?.({ app: appKey === 'quest' ? '' : appKey, peerNorm, subView });
    };

    if (style === 'barrage') {
        const lane = (laneSeed++) % 3;
        item.style.top = `${14 + lane * 44}px`;
        host.appendChild(item);
        item.addEventListener('animationend', () => item.remove());
    } else {
        const maxItems = mode === 'phone' ? 2 : 3;
        while (host.children.length >= maxItems) host.firstElementChild?.remove();
        host.appendChild(item);
        requestAnimationFrame(() => item.classList.add('is-in'));
        let timer = null;
        const scheduleClose = (ms = 4400) => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => { item.classList.remove('is-in'); setTimeout(() => item.remove(), 260); }, ms);
        };
        item.addEventListener('mouseenter', () => { if (timer) clearTimeout(timer); });
        item.addEventListener('mouseleave', () => scheduleClose(1800));
        scheduleClose();
    }
    return true;
}
