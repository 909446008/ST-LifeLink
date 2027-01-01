/**
 * ST-LifeLink · 世界观画像试穿横幅（内存草稿态，零持久化）
 * 挂在 #ll-overlay 顶层，不进各 App DOM；样式自注入，不改共享 style.css。
 */
import {
    getWorldPreviewState, stopWorldProfilePreview, extendWorldProfilePreview,
    saveWorldProfile, updateWorldProfileSettings,
} from './world-profile-session.js';
import { WORLDPROFILE_DOMAINS } from './settings.js';

const BANNER_ID = 'll-wp-preview-banner';
const STYLE_ID = 'll-wp-preview-banner-style';
let tickTimer = null;

function ensureStyle() {
    if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = `
#${BANNER_ID} {
    position: absolute; top: calc(env(safe-area-inset-top, 0px) + 8px); left: 50%;
    transform: translateX(-50%); z-index: 210;
    display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
    max-width: min(640px, calc(100% - 20px)); padding: 8px 12px;
    border: 1px solid var(--ll-acc, #8b7cf6); border-radius: 12px;
    background: var(--ll-card, #1c1f2b); box-shadow: 0 12px 32px rgba(0,0,0,0.32);
    color: var(--ll-fg, #eef0f6); font-size: 12px;
}
#${BANNER_ID} .ll-wpp-t { font-weight: 600; }
#${BANNER_ID} .ll-wpp-tip { color: var(--ll-muted, #9aa0b4); }
#${BANNER_ID} .ll-wpp-acts { display: flex; gap: 6px; margin-left: auto; }
#${BANNER_ID} button { min-height: 32px; padding: 4px 10px; border-radius: 8px; font-size: 12px; cursor: pointer; }
@media (pointer: coarse) { #${BANNER_ID} button { min-height: 44px; } }
`;
    document.head.appendChild(st);
}

function rerenderShell() {
    import('./ui-shell.js').then((m) => {
        if (typeof m.renderShellContent === 'function') m.renderShellContent();
    }).catch(() => { /* ignore */ });
}

function paint() {
    if (typeof document === 'undefined') return;
    const prev = document.getElementById(BANNER_ID);
    const state = getWorldPreviewState();
    if (!state) {
        if (prev) prev.remove();
        if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
        return;
    }
    ensureStyle();
    const overlay = document.getElementById('ll-overlay') || document.body;
    const el = prev || document.createElement('div');
    el.id = BANNER_ID;
    el.innerHTML = `
        <span class="ll-wpp-t">正在试穿世界观</span>
        <span class="ll-wpp-tip" data-wpp-left>${state.leftSec} 秒后自动还原</span>
        <span class="ll-wpp-acts">
            <button type="button" class="ll-btn-xs" data-wpp-ext>续 30 秒</button>
            <button type="button" class="ll-btn-xs ll-btn-pri" data-wpp-apply>应用</button>
            <button type="button" class="ll-btn-xs" data-wpp-exit>退出</button>
        </span>
    `;
    if (!prev) {
        el.querySelector('[data-wpp-ext]').onclick = () => extendWorldProfilePreview(30);
        el.querySelector('[data-wpp-exit]').onclick = () => { stopWorldProfilePreview(); rerenderShell(); };
        el.querySelector('[data-wpp-apply]').onclick = () => {
            const s = getWorldPreviewState();
            if (!s) return;
            try {
                const domains = {};
                for (const k of WORLDPROFILE_DOMAINS) domains[k] = s.domains.includes(k);
                updateWorldProfileSettings({ enabled: true, domains });
                import('./world-profile-session.js').then((w) => {
                    const p = w.loadWorldProfile(s.chatId);
                    if (p) w.saveWorldProfile(p, { source: 'ai' });
                    stopWorldProfilePreview();
                    rerenderShell();
                }).catch(() => { stopWorldProfilePreview(); rerenderShell(); });
            } catch { stopWorldProfilePreview(); rerenderShell(); }
        };
        overlay.appendChild(el);
    }
    if (!tickTimer) {
        tickTimer = setInterval(() => {
            const cur = getWorldPreviewState();
            const left = document.querySelector(`#${BANNER_ID} [data-wpp-left]`);
            if (!cur) { paint(); return; }
            if (left) left.textContent = `${cur.leftSec} 秒后自动还原`;
        }, 1000);
    }
}

export function installWorldPreviewBanner() {
    if (typeof document === 'undefined') return;
    if (document.getElementById('ll-wp-preview-banner-installed')) return;
    const flag = document.createElement('span');
    flag.id = 'll-wp-preview-banner-installed';
    flag.hidden = true;
    document.body.appendChild(flag);
    document.addEventListener('ll:world-preview-changed', paint);
    paint();
}
