/**
 * ST-LifeLink · 三端悬浮轻弹幕 / 通知流播报（不打开手机也能实时收到，点击直达对应应用/聊天）
 * - 手机端：顶部灵动岛下方轻盈滑出胶囊（最多 2 条）
 * - 平板端：右上角磨砂通知栈（最多 3 条）
 * - 电脑端：右上角通知栈 或 顶部慢速飘屏弹幕（二选一，样式随酒馆明暗主题且高对比防糊背景）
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
    xianyu: { label: '闲鱼', color: '#eab308' },
    commerce: { label: '商城', color: '#f97316' },
};

let jumpCallback = null;
let laneSeed = 0;

export function setDanmakuJumpHandler(fn) {
    jumpCallback = typeof fn === 'function' ? fn : null;
}

function resolveDisplayMode() {
    if (isMobileViewport()) return 'phone';
    const s = getSettings();
    if (s.lockDeviceMode) return detectRealDeviceType();
    if (s.shellMode === 'phone' || s.shellMode === 'tablet' || s.shellMode === 'desktop') return s.shellMode;
    return detectRealDeviceType();
}

function ensureHost(mode, style) {
    const id = style === 'barrage' && mode === 'desktop' ? 'll-dm-barrage-host' : 'll-dm-toast-host';
    let host = document.getElementById(id);
    if (!host) {
        host = document.createElement('div');
        host.id = id;
        document.body.appendChild(host);
    }
    const isLight = getEffectiveThemeMode() === 'light';
    const useHost = (getSettings().panelSkinMode || 'host') !== 'builtin';
    host.className = `${id === 'll-dm-barrage-host' ? 'll-dm-barrage-host' : 'll-dm-toast-host'} is-${mode} ${isLight ? 'is-light' : ''} ${useHost ? 'is-host-skin' : ''}`;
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

    const item = document.createElement('button');
    item.type = 'button';
    item.className = style === 'barrage' ? 'll-dm-pill is-barrage' : 'll-dm-pill is-toast';
    item.style.setProperty('--dm-accent', meta.color);
    item.innerHTML = `
        <span class="ll-dm-tag">${escapeHtml(meta.label)}</span>
        <span class="ll-dm-copy"><b>${escapeHtml(title)}</b><i>${escapeHtml(body)}</i></span>
    `;
    item.onclick = (e) => {
        e.stopPropagation();
        item.remove();
        jumpCallback?.({ app: appKey === 'quest' ? '' : appKey, peerNorm, subView });
    };

    if (style === 'barrage') {
        const lane = (laneSeed++) % 3;
        item.style.top = `${14 + lane * 42}px`;
        host.appendChild(item);
        setTimeout(() => item.remove(), 9200);
    } else {
        const maxItems = mode === 'phone' ? 2 : 3;
        while (host.children.length >= maxItems) host.firstElementChild?.remove();
        host.appendChild(item);
        requestAnimationFrame(() => item.classList.add('is-in'));
        setTimeout(() => {
            item.classList.remove('is-in');
            setTimeout(() => item.remove(), 260);
        }, 4200);
    }
    return true;
}
