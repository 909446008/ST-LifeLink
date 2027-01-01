/**
 * ST-LifeLink · Apple OS 外壳基础设施（单例样式 / 统一事件源 / 非模态浮层 / 实体资料路由）
 * 零宿主污染：只在 #ll-overlay 作用域生效，全部颜色走 --ll-* 主题变量。
 */

import { escapeHtml, getActiveChatId, normalizeName } from './utils.js';
import { getChatState, saveChatState } from './storage.js';
import { getSocialState, sendFriendRequest, blockContact, unblockContact, deleteContact } from './social-relations.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { higIcon, openHigMenu } from './ui-hig-kit.js';

const STYLE_ID = 'll-os-hig-style';
let styleInstalled = false;
let popoverEl = null;
let popoverCleanup = null;
let toastEl = null;
let toastTimer = null;
let eventSourceTimer = null;
let eventSourceRefreshHandler = null;
let eventSourceGetter = null;
let lastSignature = '';
let rafId = null;

const OS_CSS = `
/* ===== Apple OS Shell · 单例作用域样式（不污染酒馆主界面） ===== */
#ll-overlay .ll-os-menubar {
    position: absolute; top: 0; left: 0; right: 0; z-index: 30;
    height: 28px; display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 0 10px; font-size: 12px; line-height: 1;
    background: color-mix(in srgb, var(--ll-panel) 72%, transparent);
    -webkit-backdrop-filter: blur(24px) saturate(180%); backdrop-filter: blur(24px) saturate(180%);
    border-bottom: 1px solid var(--ll-border-soft); color: var(--ll-fg); user-select: none;
}
#ll-overlay .ll-os-mb-left, #ll-overlay .ll-os-mb-right { display: flex; align-items: center; gap: 2px; min-width: 0; }
#ll-overlay .ll-os-mb-btn {
    display: inline-flex; align-items: center; gap: 5px; min-height: 22px; padding: 0 7px;
    border-radius: 5px; cursor: pointer; color: var(--ll-fg); white-space: nowrap; font-size: 12px;
}
#ll-overlay .ll-os-mb-btn:hover, #ll-overlay .ll-os-mb-btn.is-open { background: var(--ll-acc); color: var(--ll-acc-contrast, #fff); }
#ll-overlay .ll-os-mb-btn .ll-os-ico { display: inline-flex; opacity: 0.9; }
#ll-overlay .ll-os-mb-app { font-weight: 700; padding: 0 8px; }
#ll-overlay .ll-os-mb-item { color: var(--ll-muted); font-weight: 400; }
#ll-overlay .ll-os-mb-clock { font-variant-numeric: tabular-nums; font-weight: 500; padding: 0 6px; white-space: nowrap; }
#ll-overlay .ll-os-apple { font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif; font-size: 14px; font-weight: 700; padding: 0 6px; }

/* iOS / iPadOS 状态栏 */
#ll-overlay .ll-os-statusbar {
    position: absolute; top: 0; left: 0; right: 0; z-index: 30;
    height: 44px; display: grid; grid-template-columns: 1fr auto 1fr; align-items: center;
    padding: env(safe-area-inset-top, 0px) 16px 0; font-size: 13px; font-weight: 600;
    color: var(--ll-fg); user-select: none; pointer-events: none;
    background: color-mix(in srgb, var(--ll-bg) 62%, transparent);
}
#ll-overlay .ll-os-sb-left, #ll-overlay .ll-os-sb-right { display: flex; align-items: center; gap: 5px; font-variant-numeric: tabular-nums; }
#ll-overlay .ll-os-sb-right { justify-content: flex-end; }
#ll-overlay .ll-os-sb-center { pointer-events: auto; display: flex; align-items: center; gap: 3px; }
#ll-overlay .ll-os-island {
    min-width: 84px; height: 24px; padding: 0 10px; border-radius: 12px;
    background: #000; color: #fff; display: inline-flex; align-items: center; justify-content: center;
    font-size: 10px; font-weight: 500; opacity: 0.92;
}
#ll-overlay .ll-os-dots { display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px; border-radius: 10px; cursor: pointer; color: var(--ll-fg); }
#ll-overlay .ll-os-dots i { width: 4px; height: 4px; border-radius: 50%; background: currentColor; display: block; }
#ll-overlay .ll-os-sig { display: inline-flex; align-items: flex-end; gap: 1.5px; height: 11px; }
#ll-overlay .ll-os-sig b { width: 2.5px; background: currentColor; border-radius: 1px; }
#ll-overlay .ll-os-batt { width: 22px; height: 11px; border: 1.4px solid currentColor; border-radius: 3px; padding: 1.5px; position: relative; display: inline-flex; }
#ll-overlay .ll-os-batt::after { content: ''; position: absolute; right: -3px; top: 3px; width: 1.5px; height: 4px; border-radius: 0 1px 1px 0; background: currentColor; }
#ll-overlay .ll-os-batt i { display: block; height: 100%; width: 72%; border-radius: 1px; background: currentColor; }

/* 控制中心 / 菜单弹层：无全屏遮罩 */
#ll-overlay .ll-os-pop {
    position: fixed; z-index: 100120; min-width: 176px; max-width: min(320px, calc(100vw - 20px));
    padding: 6px; border-radius: 12px; border: 1px solid var(--ll-border);
    background: var(--ll-panel); color: var(--ll-fg);
    box-shadow: 0 14px 40px rgba(0, 0, 0, 0.3);
    -webkit-backdrop-filter: blur(26px) saturate(180%); backdrop-filter: blur(26px) saturate(180%);
}
#ll-overlay .ll-os-pop::before {
    content: ''; position: absolute; top: -6px; left: var(--os-arrow-x, 24px);
    width: 11px; height: 11px; transform: rotate(45deg);
    background: var(--ll-panel); border-left: 1px solid var(--ll-border); border-top: 1px solid var(--ll-border);
}
#ll-overlay .ll-os-pop.is-below::before { top: auto; bottom: -6px; transform: rotate(225deg); }
#ll-overlay .ll-os-pop-head { padding: 4px 8px 7px; font-size: 11px; font-weight: 600; color: var(--ll-muted); }
#ll-overlay .ll-os-pop-item {
    display: flex; align-items: center; gap: 8px; width: 100%; min-height: 30px;
    padding: 5px 8px; border-radius: 7px; text-align: left; cursor: pointer; font-size: 12.5px; color: var(--ll-fg);
}
#ll-overlay .ll-os-pop-item:hover { background: var(--ll-acc); color: var(--ll-acc-contrast, #fff); }
#ll-overlay .ll-os-pop-item.is-danger { color: #ff453a; }
#ll-overlay .ll-os-pop-item.is-danger:hover { background: #ff3b30; color: #fff; }
#ll-overlay .ll-os-pop-item small { margin-left: auto; color: var(--ll-muted); font-size: 11px; }
#ll-overlay .ll-os-pop-item:hover small { color: inherit; }
#ll-overlay .ll-os-pop-sep { height: 1px; margin: 5px 2px; background: var(--ll-border-soft); }
#ll-overlay .ll-os-pop-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; padding: 4px; }
#ll-overlay .ll-os-ctrl {
    display: flex; flex-direction: column; align-items: flex-start; justify-content: space-between; gap: 8px;
    min-height: 56px; padding: 9px 10px; border-radius: 10px; border: 1px solid var(--ll-border-soft);
    background: var(--ll-sub); cursor: pointer; text-align: left; color: var(--ll-fg); font-size: 11.5px;
}
#ll-overlay .ll-os-ctrl.is-on { background: var(--ll-acc); color: var(--ll-acc-contrast, #fff); border-color: transparent; }
#ll-overlay .ll-os-ctrl b { font-size: 12px; font-weight: 600; }
#ll-overlay .ll-os-seg { display: flex; gap: 2px; padding: 2px; border-radius: 8px; background: var(--ll-sub); }
#ll-overlay .ll-os-seg button { flex: 1 1 0; min-height: 26px; border-radius: 6px; font-size: 11.5px; color: var(--ll-muted); cursor: pointer; }
#ll-overlay .ll-os-seg button.is-on { background: var(--ll-card); color: var(--ll-fg); font-weight: 600; }
#ll-overlay .ll-os-confirm { padding: 8px 10px; }
#ll-overlay .ll-os-confirm p { margin: 0 0 10px; font-size: 12px; line-height: 1.5; }
#ll-overlay .ll-os-confirm-acts { display: flex; justify-content: flex-end; gap: 6px; }
#ll-overlay .ll-os-confirm-acts button { min-height: 28px; padding: 4px 10px; border-radius: 7px; font-size: 12px; cursor: pointer; }
#ll-overlay .ll-os-confirm-acts .is-danger { background: #ff3b30; color: #fff; }
#ll-overlay .ll-os-confirm-acts .is-cancel { background: var(--ll-sub); color: var(--ll-fg); }
#ll-overlay .ll-os-social-group { padding: 2px 0; }
#ll-overlay .ll-os-social-t { padding: 2px 8px 4px; font-size: 10px; font-weight: 700; color: var(--ll-acc); }
#ll-overlay .ll-os-social-group + .ll-os-social-group { border-top: 1px solid var(--ll-border-soft); margin-top: 3px; padding-top: 5px; }
#ll-overlay .ll-os-pop-item[disabled] { opacity: 0.5; cursor: default; }

/* 实体资料 Popover / Inspector / 独立窗口 */
#ll-overlay .ll-os-entity { padding: 10px; }
#ll-overlay .ll-os-entity-head { display: flex; align-items: center; gap: 10px; padding: 2px 2px 10px; }
#ll-overlay .ll-os-entity-av { width: 44px; height: 44px; border-radius: 12px; flex: 0 0 auto; overflow: hidden; }
#ll-overlay .ll-os-entity-av.is-round { border-radius: 50%; }
#ll-overlay .ll-os-entity-av .ll-av { width: 100%; height: 100%; }
#ll-overlay .ll-os-entity-meta { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
#ll-overlay .ll-os-entity-meta b { font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-os-entity-meta small { font-size: 11px; color: var(--ll-muted); }
#ll-overlay .ll-os-entity-tags { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 3px; }
#ll-overlay .ll-os-entity-tags span { padding: 1px 6px; border-radius: 5px; background: var(--ll-sub); color: var(--ll-muted); font-size: 10px; }
#ll-overlay .ll-os-entity-acts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; }
#ll-overlay .ll-os-entity-acts button {
    min-height: 32px; padding: 5px 8px; border-radius: 8px; background: var(--ll-sub);
    color: var(--ll-fg); font-size: 12px; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; justify-content: center;
}
#ll-overlay .ll-os-entity-acts button:hover { background: var(--ll-acc-soft); color: var(--ll-acc); }
#ll-overlay .ll-os-entity-acts button.is-primary { background: var(--ll-acc-soft); color: var(--ll-acc); font-weight: 600; }
#ll-overlay .ll-os-entity-acts button.is-danger { color: #ff453a; }
#ll-overlay .ll-os-entity-foot { margin-top: 8px; padding-top: 6px; border-top: 1px solid var(--ll-border-soft); }

/* 独立 NSPanel 窗口：无全屏遮罩、无斜线把手 */
#ll-overlay .ll-os-panel {
    position: absolute; z-index: 24; min-width: 280px; min-height: 180px;
    display: flex; flex-direction: column; overflow: hidden;
    border-radius: 11px; border: 1px solid var(--ll-border); background: var(--ll-card);
    box-shadow: 0 16px 42px rgba(0, 0, 0, 0.3); color: var(--ll-fg);
}
#ll-overlay .ll-os-panel.is-focused { border-color: color-mix(in srgb, var(--ll-acc) 45%, var(--ll-border)); }
#ll-overlay .ll-os-panel-head {
    flex: 0 0 32px; display: flex; align-items: center; gap: 8px; padding: 0 10px;
    border-bottom: 1px solid var(--ll-border-soft); cursor: grab; user-select: none;
    background: color-mix(in srgb, var(--ll-panel) 80%, transparent);
}
#ll-overlay .ll-os-panel.is-min .ll-os-panel-body { display: none; }
#ll-overlay .ll-os-panel.is-min { min-height: 32px; height: 32px !important; }
#ll-overlay .ll-os-panel-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 10px; }
#ll-overlay .ll-os-panel-lights { display: inline-flex; gap: 6px; align-items: center; }
#ll-overlay .ll-os-panel-lights i { width: 11px; height: 11px; border-radius: 50%; display: inline-block; cursor: pointer; border: 0.5px solid rgba(0, 0, 0, 0.14); }
#ll-overlay .ll-os-panel-lights .is-close { background: #ff5f57; }
#ll-overlay .ll-os-panel-lights .is-min { background: #febc2e; }
#ll-overlay .ll-os-panel-lights .is-full { background: #28c840; }
#ll-overlay .ll-os-panel-title { flex: 1 1 auto; text-align: center; font-size: 12px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-os-panel-grip { position: absolute; right: 0; bottom: 0; width: 18px; height: 18px; cursor: nwse-resize; }

/* 轻提示：短时自动消失，绝不常驻遮挡桌面 */
#ll-overlay .ll-os-toast {
    position: absolute; left: 50%; bottom: 96px; transform: translateX(-50%); z-index: 60;
    max-width: min(420px, calc(100% - 28px)); padding: 8px 14px; border-radius: 9px;
    background: var(--ll-panel); border: 1px solid var(--ll-border); color: var(--ll-fg);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.22); font-size: 12px; text-align: center;
    -webkit-backdrop-filter: blur(18px); backdrop-filter: blur(18px);
    opacity: 0; transition: opacity 0.16s ease; pointer-events: none;
}
#ll-overlay .ll-os-toast.is-show { opacity: 1; }
@media (pointer: coarse) {
    #ll-overlay .ll-os-pop-item { min-height: 44px; }
    #ll-overlay .ll-os-entity-acts button { min-height: 40px; }
}

/* Dock：居中悬浮、悬停放大、系统运行点、分隔符与废纸篓 */
#ll-overlay .ll-os-dock {
    position: absolute; left: 50%; bottom: 10px; transform: translateX(-50%);
    z-index: 25; display: flex; align-items: flex-end; gap: 6px;
    padding: 6px 9px; border-radius: 18px;
    background: color-mix(in srgb, var(--ll-panel) 68%, transparent);
    border: 1px solid var(--ll-border-soft);
    -webkit-backdrop-filter: blur(24px) saturate(180%); backdrop-filter: blur(24px) saturate(180%);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.24);
    max-width: calc(100% - 24px); overflow-x: auto; overflow-y: visible;
}
#ll-overlay .ll-os-dock .ll-app-tile { flex: 0 0 auto; position: relative; transition: transform 0.14s ease; }
#ll-overlay .ll-os-dock .ll-app-tile:hover { transform: translateY(-6px) scale(1.12); }
#ll-overlay .ll-os-dock .ll-app-ico { width: 42px; height: 42px; }
#ll-overlay .ll-os-dock .ll-run-dot {
    position: absolute; left: 50%; bottom: -2px; transform: translateX(-50%);
    width: 4px; height: 4px; border-radius: 50%; background: var(--ll-fg); opacity: 0.9;
}
#ll-overlay .ll-os-dock-sep { flex: 0 0 1px; height: 34px; margin: 0 2px 6px; background: var(--ll-border); }
#ll-overlay .ll-os-trash { display: inline-flex; align-items: center; justify-content: center; color: var(--ll-muted); }
#ll-overlay.ll-mode-phone .ll-os-dock, #ll-overlay.ll-mode-tablet .ll-os-dock {
    position: absolute; left: 12px; right: 12px; transform: none; bottom: 14px;
    justify-content: space-around; padding: 6px 8px max(6px, env(safe-area-inset-bottom, 0px));
    border-radius: 22px; overflow: hidden;
}
#ll-overlay.ll-mode-phone .ll-os-dock .ll-app-ico,
#ll-overlay.ll-mode-tablet .ll-os-dock .ll-app-ico { width: 46px; height: 46px; }
#ll-overlay.ll-mode-phone .ll-os-dock .ll-app-tile:hover,
#ll-overlay.ll-mode-tablet .ll-os-dock .ll-app-tile:hover { transform: none; }

/* 网格吸附标准尺寸组件系统 */
#ll-overlay .ll-os-wgrid {
    display: grid; align-content: start; justify-content: start;
    padding: 42px 18px 108px; max-width: 100%;
}
#ll-overlay.ll-mode-tablet .ll-os-wgrid { padding: 12px 14px 8px; justify-content: center; }
#ll-overlay.ll-mode-phone .ll-os-wgrid { padding: 6px 12px 2px; justify-content: center; }
#ll-overlay .ll-hs-phone #ll-os-widgets .ll-os-wgrid { padding: 6px 10px 2px; }
#ll-overlay .ll-os-widget {
    display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden;
    padding: 11px 12px; border-radius: 14px;
    border: 1px solid var(--ll-border-soft);
    background: color-mix(in srgb, var(--ll-panel) 78%, transparent);
    -webkit-backdrop-filter: blur(18px); backdrop-filter: blur(18px);
    color: var(--ll-fg); cursor: pointer; user-select: none;
}
#ll-overlay .ll-os-widget:hover { border-color: color-mix(in srgb, var(--ll-acc) 35%, var(--ll-border-soft)); }
#ll-overlay .ll-os-widget.is-editing { cursor: grab; border-color: var(--ll-acc); }
#ll-overlay .ll-os-widget[data-size="large"] { padding: 14px; }
#ll-overlay .ll-os-w-head { display: flex; align-items: center; gap: 5px; font-size: 11px; color: var(--ll-muted); flex: 0 0 auto; }
#ll-overlay .ll-os-w-head b { font-weight: 600; }
#ll-overlay .ll-os-w-ico { display: inline-flex; color: var(--ll-acc); }
#ll-overlay .ll-os-w-edit { margin-left: auto; display: inline-flex; gap: 3px; }
#ll-overlay .ll-os-w-edit button { width: 22px; height: 22px; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center; color: var(--ll-muted); cursor: pointer; }
#ll-overlay .ll-os-w-edit button:hover { background: var(--ll-sub); color: var(--ll-fg); }
#ll-overlay .ll-os-w-body { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; justify-content: center; gap: 3px; padding-top: 6px; }
#ll-overlay .ll-os-w-big { font-size: max(24px, 1.6rem); font-weight: 600; line-height: 1.1; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; }
#ll-overlay .ll-os-w-title { font-size: max(13px, 0.8125rem); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-os-w-sub { font-size: max(11px, 0.6875rem); color: var(--ll-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-os-w-line { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: max(11px, 0.6875rem); color: var(--ll-muted); }
#ll-overlay .ll-os-w-line b { color: var(--ll-fg); font-weight: 600; white-space: nowrap; }
#ll-overlay .ll-os-w-foot { font-size: max(10.5px, 0.6875rem); color: var(--ll-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#ll-overlay .ll-os-w-add {
    grid-column: 1 / -1; display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
    padding: 8px 10px; border-radius: 10px; border: 1px dashed var(--ll-border);
    color: var(--ll-muted); font-size: 11.5px;
}
#ll-overlay .ll-os-w-add button, #ll-overlay .ll-os-w-add small {
    display: inline-flex; align-items: center; gap: 4px; min-height: 26px; padding: 3px 8px;
    border-radius: 7px; background: var(--ll-sub); color: var(--ll-fg); font-size: 11.5px; cursor: pointer;
}
/* 非模态表单：NSPanel 内无双层边框，iPadOS/iOS 用附着式半屏 Sheet */
#ll-overlay .ll-os-panel .ll-os-form {
    display: flex; flex-direction: column; height: 100%; min-height: 0;
    border: none !important; border-radius: 0 !important; box-shadow: none !important; background: transparent !important;
}
#ll-overlay .ll-os-panel .ll-os-form .ll-dlg-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; }
#ll-overlay .ll-os-panel .ll-os-form .ll-dlg-foot { flex: 0 0 auto; }
#ll-overlay .ll-os-sheet-host {
    position: absolute; inset: 0; z-index: 55; display: flex; align-items: flex-end; justify-content: center;
    background: color-mix(in srgb, #000 16%, transparent);
}
#ll-overlay .ll-os-sheet {
    width: 100%; max-height: 86%; overflow: auto; display: flex; flex-direction: column;
    border-radius: 18px 18px 0 0; background: var(--ll-card); border-top: 1px solid var(--ll-border);
    box-shadow: 0 -10px 32px rgba(0, 0, 0, 0.24);
}
#ll-overlay.ll-mode-tablet .ll-os-sheet { width: min(560px, 92%); border-radius: 16px; margin-bottom: 18px; border: 1px solid var(--ll-border); }
#ll-overlay .ll-os-sheet .ll-os-form { border: none; box-shadow: none; background: transparent; }
#ll-overlay .ll-os-sheet-grab { width: 36px; height: 4px; border-radius: 2px; background: var(--ll-border); margin: 8px auto 2px; flex: 0 0 auto; }
#ll-overlay .ll-os-lb-foot { display: flex; justify-content: flex-end; padding: 8px; }
#ll-overlay .ll-os-sheet-img .ll-lb-img { max-height: 58vh; }
#ll-overlay .ll-os-panel .ll-lb-img { flex: 1 1 auto; min-height: 0; object-fit: contain; }
#ll-overlay .ll-os-notice-card { display: flex; flex-direction: column; gap: 8px; color: var(--ll-fg); font-size: 12px; max-height: 100%; overflow: auto; }
#ll-overlay .ll-os-notice-card .ll-qn-head { display: flex; align-items: center; justify-content: space-between; font-size: 14px; font-weight: 700; }
#ll-overlay .ll-os-notice-card .ll-qn-row { display: flex; align-items: center; gap: 8px; padding: 8px 0; border-bottom: 1px solid var(--ll-border-soft); }
#ll-overlay .ll-os-notice-card .ll-qn-row .ll-qn-main { flex: 1 1 auto; min-width: 0; }

/* 隐藏旧斜线缩放伪影与调试控件：单例覆盖，不改共享 style.css */
#ll-overlay .ll-shell-rz { background: none !important; }
#ll-overlay .ll-shell-rz::after { display: none !important; }
#ll-overlay #ll-mac-wins.is-desktop-hidden .ll-mac-win { visibility: hidden !important; pointer-events: none !important; }
#ll-overlay .ll-os-bar-host { position: relative; z-index: 30; flex: 0 0 28px; height: 28px; }
#ll-overlay.ll-mode-tablet .ll-os-bar-host, #ll-overlay.ll-mode-phone .ll-os-bar-host { flex: 0 0 44px; height: 44px; }
`;

/** 单例注入：全插件仅一次，重复调用无副作用 */
export function installOsStyles() {
    if (styleInstalled || typeof document === 'undefined') return;
    if (document.getElementById(STYLE_ID)) { styleInstalled = true; return; }
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = OS_CSS;
    document.head.appendChild(style);
    styleInstalled = true;
}

/** 统一事件总线：单订阅源，topic → Set<fn>，返回取消订阅函数 */
const bus = new Map();
export function osOn(topic, fn) {
    if (typeof fn !== 'function') return () => {};
    if (!bus.has(topic)) bus.set(topic, new Set());
    bus.get(topic).add(fn);
    return () => { bus.get(topic)?.delete(fn); };
}
export function osEmit(topic, payload) {
    const set = bus.get(topic);
    if (!set) return;
    for (const fn of [...set]) { try { fn(payload); } catch { /* ignore */ } }
}
export function osClearBus() { bus.clear(); }

/** 计算轻量状态签名：只取标量与数组长度，绝不序列化大对象 */
function stateSignature(st) {
    if (!st) return '';
    const ledger = st.wallet?.ledger || [];
    const events = st.events || [];
    const pe = st.pendingEvents || [];
    const quests = st.quests || [];
    const todo = st.notes || [];
    const food = st.food?.active;
    const ride = st.rides?.active || st.ride?.active;
    return [
        st.worldTime?.date || '', st.worldTime?.time || '', st.worldTime?.source || '', st.worldTime?.paused ? 1 : 0,
        st.wallet?.initialized ? 1 : 0, st.wallet?.balance ?? '', ledger.length, ledger[ledger.length - 1]?.id || '',
        (st.backpack || []).length, quests.length, quests.filter((q) => !q.done).length,
        events.length, pe.length, todo.filter((n) => !n.done).length,
        food?.status || '', food?.phase || '', ride?.status || '',
        st.tieba?.posts?.length || 0, st.douyin?.videos?.length || 0, st.contacts?.length || 0,
        st.geo?.currentPlaceId || st.currentPlaceId || '',
    ].join('|');
}

/**
 * 唯一全局状态源：400ms 轻量签名比对 → rAF 合并 → osEmit('state')。
 * 由接线点在 shell 打开时启动一次，关闭时 stopOsEventSource 清理。
 */
export function startOsEventSource(getStateFn, { intervalMs = 400 } = {}) {
    if (eventSourceTimer) return;
    eventSourceGetter = getStateFn;
    lastSignature = stateSignature(getStateFn?.());
    eventSourceRefreshHandler = () => scheduleOsStateEmit(true);
    window.addEventListener('stll:os-refresh', eventSourceRefreshHandler);
    eventSourceTimer = setInterval(() => scheduleOsStateEmit(false), intervalMs);
}

function scheduleOsStateEmit(force) {
    if (rafId != null) return;
    rafId = requestAnimationFrame(() => {
        rafId = null;
        try {
            const st = eventSourceGetter?.();
            const sig = stateSignature(st);
            if (!force && sig === lastSignature) return;
            lastSignature = sig;
            osEmit('state', st);
        } catch { /* ignore */ }
    });
}

export function stopOsEventSource() {
    if (eventSourceTimer) {
        clearInterval(eventSourceTimer);
        eventSourceTimer = null;
    }
    if (eventSourceRefreshHandler) { window.removeEventListener('stll:os-refresh', eventSourceRefreshHandler); eventSourceRefreshHandler = null; }
    if (rafId != null) { cancelAnimationFrame(rafId); rafId = null; }
    eventSourceGetter = null;
    lastSignature = '';
}

export function osToast(msg, { duration = 2200 } = {}) {
    if (!msg || typeof document === 'undefined') return;
    const host = document.getElementById('ll-overlay');
    if (!host) return;
    if (!toastEl || !toastEl.isConnected) {
        toastEl = document.createElement('div');
        toastEl.className = 'll-os-toast';
        host.appendChild(toastEl);
    }
    toastEl.textContent = String(msg);
    requestAnimationFrame(() => toastEl?.classList.add('is-show'));
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        toastEl?.classList.remove('is-show');
        toastTimer = null;
    }, duration);
}

export function closeOsPopover() {
    if (popoverCleanup) { popoverCleanup(); popoverCleanup = null; }
    if (popoverEl) { popoverEl.remove(); popoverEl = null; }
    document.querySelector('.ll-hig-menu, .ll-anchor-menu')?.remove();
    osEmit('popover:close');
}

/** 锚定 Popover：无黑色遮罩，点外部 / ESC 关闭，箭头指向锚点 */
export function openOsPopover({ anchor, html = '', items = [], onMount, onPick: onPopoverPick = null, width = 0, placement = 'auto' } = {}) {
    installOsStyles();
    closeOsPopover();
    if (!anchor) return null;
    const pop = document.createElement('div');
    pop.className = 'll-os-pop';
    if (width) pop.style.width = `${width}px`;
    pop.setAttribute('role', 'dialog');
    pop.innerHTML = html || items.map((it) => `<button type="button" class="ll-os-pop-item${it.danger ? ' is-danger' : ''}" data-oid="${escapeHtml(it.id)}">${it.icon ? higIcon(it.icon, 14) : ''}<span>${escapeHtml(it.label)}</span>${it.note ? `<small>${escapeHtml(it.note)}</small>` : ''}</button>`).join('');
    (document.getElementById('ll-overlay') || document.body).appendChild(pop);
    popoverEl = pop;
    const ar = anchor.getBoundingClientRect();
    const mw = pop.offsetWidth || 200;
    const mh = pop.offsetHeight || 120;
    const below = placement === 'below' || (placement === 'auto' && ar.bottom + mh + 10 < window.innerHeight);
    pop.classList.toggle('is-below', !below);
    let x = ar.left + ar.width / 2 - mw / 2;
    x = Math.max(8, Math.min((window.innerWidth || 1200) - mw - 8, x));
    const y = below ? ar.bottom + 8 : ar.top - mh - 8;
    pop.style.left = `${Math.round(x)}px`;
    pop.style.top = `${Math.round(Math.max(8, y))}px`;
    pop.style.setProperty('--os-arrow-x', `${Math.round(Math.max(14, Math.min(mw - 14, ar.left + ar.width / 2 - x)))}px`);
    pop.querySelectorAll('[data-oid]').forEach((btn) => {
        btn.onclick = (e) => {
            e.stopPropagation();
            const id = btn.dataset.oid;
            const item = items.find((x) => x.id === id);
            closeOsPopover();
            try { if (item?.onPick) item.onPick(id, e); else onPopoverPick?.(id, e); } catch { /* ignore */ }
        };
    });
    try { onMount?.(pop); } catch { /* ignore */ }
    const onDown = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) closeOsPopover(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeOsPopover(); } };
    const onScroll = () => closeOsPopover();
    setTimeout(() => {
        document.addEventListener('pointerdown', onDown, true);
        document.addEventListener('keydown', onKey, true);
        window.addEventListener('resize', onScroll);
    }, 0);
    popoverCleanup = () => {
        document.removeEventListener('pointerdown', onDown, true);
        document.removeEventListener('keydown', onKey, true);
        window.removeEventListener('resize', onScroll);
    };
    osEmit('popover:open');
    return pop;
}

/** 附着锚点的高风险二次确认（不用全屏 Modal） */
export function openOsConfirm({ anchor, message, confirmLabel = '确认', danger = true, onConfirm }) {
    return openOsPopover({
        anchor,
        html: `<div class="ll-os-confirm"><p>${escapeHtml(message)}</p><div class="ll-os-confirm-acts">
            <button type="button" class="is-cancel" data-c="0">取消</button>
            <button type="button" class="${danger ? 'is-danger' : ''}" data-c="1">${escapeHtml(confirmLabel)}</button>
        </div></div>`,
        onMount: (pop) => {
            pop.querySelector('[data-c="0"]').onclick = () => closeOsPopover();
            pop.querySelector('[data-c="1"]').onclick = () => { closeOsPopover(); try { onConfirm?.(); } catch { /* ignore */ } };
        },
    });
}

/** 系统右键菜单：复用 os 样式，不产生遮罩 */
export function openOsMenu({ x, y, items = [], onPick }) {
    return openHigMenu({ x, y, items, onPick });
}

/** 实体资料路由：按类型统一 Popover 字段与动作，避免每个 App 造大页面 */
const ENTITY_PRESETS = {
    friend: {
        title: '联系人', actions: [
            ['message', '发消息', 'bubble', true], ['social', '社交', 'person2'],
            ['profile', '完整资料', 'infoCircle'], ['remark', '备注', 'squarePencil'],
            ['pin', '置顶', 'star'], ['mute', '免打扰', 'bellSlash'],
        ], danger: [],
    },
    user: {
        title: '我的资料', actions: [
            ['profile', '完整资料', 'infoCircle', true], ['social', '社交', 'person2'],
            ['status', '在线状态', 'personCropCircle'], ['moments', '动态', 'photo'],
        ], danger: [],
    },
    group: {
        title: '群资料', actions: [
            ['members', '群成员', 'person2', true], ['notice', '群公告', 'infoCircle'],
            ['files', '群文件', 'file'], ['invite', '邀请成员', 'plusBubble'],
            ['settings', '群设置', 'gear'],
        ], danger: [['leave', '退出群聊']],
    },
    bar: {
        title: '贴吧', actions: [
            ['open', '进入贴吧', 'bubble', true], ['sign', '签到', 'checkmark'],
            ['rules', '吧规', 'infoCircle'], ['share', '分享', 'squareAndArrowUp'],
        ], danger: [['report', '举报']],
    },
    author: {
        title: '作者', actions: [
            ['profile', '主页', 'house', true], ['social', '社交', 'person2'],
            ['follow', '关注', 'person2'], ['message', '私信', 'bubble'],
            ['share', '分享', 'squareAndArrowUp'],
        ], danger: [['uninterested', '不感兴趣']],
    },
    merchant: {
        title: '商家', actions: [
            ['shop', '店铺主页', 'house', true], ['social', '社交', 'person2'],
            ['service', '联系客服', 'bubble'], ['favorite', '收藏店铺', 'bookmark'],
        ], danger: [],
    },
    driver: {
        title: '司机', actions: [
            ['info', '车辆信息', 'infoCircle', true], ['social', '社交', 'person2'],
            ['contact', '联系司机', 'phone'], ['share', '分享行程', 'squareAndArrowUp'],
        ], danger: [['cancel', '取消行程']],
    },
    place: {
        title: '地点', actions: [
            ['locate', '设为当前位置', 'pin', true], ['navigate', '导航', 'paperclip'],
            ['ride', '打车前往', 'house'], ['calendar', '加日历', 'sparkle'],
            ['edit', '编辑', 'squarePencil'],
        ], danger: [['delete', '删除地点']],
    },
    order: {
        title: '订单', actions: [
            ['detail', '订单详情', 'infoCircle', true], ['wallet', '查看账单', 'wallet'],
            ['again', '再来一单', 'arrowClockwise'],
        ], danger: [['cancel', '取消订单']],
    },
};

/**
 * 统一「社交」子菜单：按 D32 两层模型读取 wechat / qq 真实关系，
 * 非好友只给「添加对应平台」，有好友才给「删除/拉黑对应平台」，绝不硬套静态动作。
 */
export function openEntitySocialPopover({ anchor, name, onChanged }) {
    if (!name || !anchor) return null;
    const chatId = getActiveChatId();
    const st = getChatState(chatId);
    const c = (st.contacts || []).find((x) => x.norm === name || normalizeName(x.name || '') === normalizeName(name));
    const who = c?.name || name;
    const sections = [];
    for (const platform of ['wechat', 'qq']) {
        const label = platform === 'wechat' ? '微信' : 'QQ';
        const snap = c ? getSocialState(c.norm || c.name, chatId, platform) : null;
        const status = snap?.status || 'discovered';
        const acts = [];
        if (status === 'friend') {
            acts.push(['msg', `发${label}消息`, false]);
            acts.push(['delete', `删除${label}好友`, true]);
            acts.push(snap.social?.mine?.blocked
                ? ['unblock', `解除拉黑${label}`, false]
                : ['block', `拉黑${label}`, true]);
        } else if (status === 'blocked') {
            acts.push(['unblock', `解除拉黑${label}`, false]);
        } else if (status === 'pending') {
            acts.push(['pending', `${label}好友申请等待中`, false, true]);
        } else {
            acts.push(['add', `添加${label}好友`, false]);
        }
        sections.push({ platform, label, status, acts });
    }
    const html = `<div class="ll-os-pop-head">社交 · ${escapeHtml(who)}</div>` + sections.map((sec) => `
        <div class="ll-os-social-group" data-platform="${sec.platform}">
            <div class="ll-os-social-t">${sec.label}</div>
            ${sec.acts.map(([act, text, danger, disabled]) => `<button type="button" class="ll-os-pop-item${danger ? ' is-danger' : ''}" data-sp="${sec.platform}" data-act="${act}" ${disabled ? 'disabled' : ''}>${escapeHtml(text)}</button>`).join('')}
        </div>`).join('');
    return openOsPopover({
        anchor, html, width: 226,
        onMount: (pop) => {
            const finish = (msg) => {
                saveChatState();
                try { syncPromptInjectionToST(chatId); } catch { /* ignore */ }
                window.dispatchEvent(new CustomEvent('stll:os-refresh'));
                osEmit('entity:action', { id: 'social:changed', entity: { name: who } });
                osToast(msg);
            };
            const target = c?.norm || c?.name || who;
            pop.querySelectorAll('[data-act]').forEach((btn) => {
                btn.onclick = () => {
                    const platform = btn.dataset.sp;
                    const act = btn.dataset.act;
                    const label = platform === 'wechat' ? '微信' : 'QQ';
                    closeOsPopover();
                    if (act === 'msg') { osEmit('entity:action', { id: `message:${platform}`, entity: { name: who, kind: 'friend' } }); return; }
                    if (act === 'add') {
                        const r = sendFriendRequest(target, { note: '', chatId, platform });
                        finish(r?.ok ? `已向「${who}」发送${label}好友申请` : (r?.reason || '发送申请失败'));
                    } else if (act === 'delete') {
                        openOsConfirm({
                            anchor: btn, message: `确定删除「${who}」的${label}好友？`,
                            confirmLabel: `删除${label}`,
                            onConfirm: () => { deleteContact(target, { platform, chatId }); finish(`已删除「${who}」的${label}好友`); },
                        });
                    } else if (act === 'block') {
                        openOsConfirm({
                            anchor: btn, message: `确定拉黑「${who}」的${label}账号？`,
                            confirmLabel: `拉黑${label}`,
                            onConfirm: () => { blockContact(target, chatId, platform); finish(`已拉黑「${who}」的${label}账号`); },
                        });
                    } else if (act === 'unblock') {
                        unblockContact(target, chatId, platform);
                        finish(`已解除「${who}」的${label}拉黑`);
                    }
                };
            });
        },
    });
}

export function openEntityPopover({ anchor, entity = {}, onAction, onOpenFull }) {
    const preset = ENTITY_PRESETS[entity.kind] || ENTITY_PRESETS.friend;
    const tags = Array.isArray(entity.tags) ? entity.tags.slice(0, 3) : [];
    const html = `<div class="ll-os-entity">
        <div class="ll-os-entity-head">
            <span class="ll-os-entity-av${entity.round ? ' is-round' : ''}" id="ll-os-ent-av"></span>
            <div class="ll-os-entity-meta">
                <b>${escapeHtml(entity.name || preset.title)}</b>
                <small>${escapeHtml(entity.subtitle || preset.title)}</small>
                ${tags.length ? `<div class="ll-os-entity-tags">${tags.map((t) => `<span>${escapeHtml(t)}</span>`).join('')}</div>` : ''}
            </div>
        </div>
        <div class="ll-os-entity-acts">
            ${preset.actions.map(([id, label, icon, primary]) => `<button type="button" data-eid="${id}" class="${primary ? 'is-primary' : ''}">${higIcon(icon, 13)}<span>${escapeHtml(label)}</span></button>`).join('')}
        </div>
        <div class="ll-os-entity-foot ll-os-entity-acts" style="grid-template-columns:1fr 1fr;">
            <button type="button" data-eid="__full">${higIcon('sidebarLeft', 13)}<span>完整资料</span></button>
            ${preset.danger.map(([id, label]) => `<button type="button" data-eid="${id}" class="is-danger">${escapeHtml(label)}</button>`).join('')}
        </div>
    </div>`;
    return openOsPopover({
        anchor, html, width: 256,
        onMount: (pop) => {
            if (entity.avatarRef) {
                import('./ui-wechat-parts.js').then((m) => m.mountAvatarEl(pop.querySelector('#ll-os-ent-av'), entity.avatarRef, entity.name || '')).catch(() => {});
            } else {
                pop.querySelector('#ll-os-ent-av').textContent = (entity.name || '?').slice(0, 1);
                pop.querySelector('#ll-os-ent-av').style.cssText += 'display:inline-flex;align-items:center;justify-content:center;background:var(--ll-acc-soft);color:var(--ll-acc);font-weight:700;';
            }
            pop.querySelectorAll('[data-eid]').forEach((btn) => {
                btn.onclick = (e) => {
                    const id = btn.dataset.eid;
                    if (id === 'social') {
                        openEntitySocialPopover({ anchor, name: entity.name, onChanged: () => onAction?.('social:changed', entity, e) });
                        return;
                    }
                    const danger = preset.danger.find(([d]) => d === id);
                    if (danger && entity.confirmDanger !== false) {
                        openOsConfirm({ anchor: btn, message: `确定要「${danger[1]}」吗？`, onConfirm: () => onAction?.(id, entity, e) });
                        return;
                    }
                    closeOsPopover();
                    if (id === '__full') { try { onOpenFull?.(entity); } catch { /* ignore */ } return; }
                    try { onAction?.(id, entity, e); } catch { /* ignore */ }
                };
            });
        },
    });
}

let entityDelegateBound = null;

/**
 * 统一头像/实体右键快捷操作（不抢已绑定右键菜单的列表行）。
 * 动作统一发到 osBus('entity:action')，由外壳接线层跨应用路由。
 */
export function installOsEntityDelegates(overlayEl) {
    if (!overlayEl || entityDelegateBound === overlayEl) return;
    entityDelegateBound = overlayEl;
    const kindOf = (cls) => {
        if (cls.includes('ll-tb-hig')) return 'bar';
        if (cls.includes('ll-dy-hig')) return 'author';
        if (cls.includes('ll-food-hig')) return 'merchant';
        if (cls.includes('ll-ride-hig')) return 'driver';
        if (cls.includes('ll-shop-hig') || cls.includes('ll-commerce')) return 'merchant';
        if (cls.includes('ll-wc-hig')) return 'friend';
        return 'friend';
    };
    overlayEl.addEventListener('contextmenu', (e) => {
        if (e.defaultPrevented) return;
        const av = e.target.closest('.ll-av, .ll-hig-row-av, .ll-hig-bar-av, .ll-os-entity-av');
        if (!av || !av.isConnected) return;
        const appEl = av.closest('.ll-hig-app, [class*="-hig"]');
        const appId = appEl?.className?.match(/ll-([a-z]+)-hig/)?.[1] || '';
        const name = (av.getAttribute('title') || av.getAttribute('aria-label') || av.parentElement?.innerText || '').trim().split(/[\n·]/)[0].slice(0, 20) || '联系人';
        e.preventDefault();
        e.stopPropagation();
        openEntityPopover({
            anchor: av,
            entity: { kind: kindOf(appEl?.className || ''), name, subtitle: '快捷操作' },
            onAction: (id, entity) => osEmit('entity:action', { id, entity, appId }),
            onOpenFull: (entity) => osEmit('entity:action', { id: 'profile', entity, appId }),
        });
    });
}

/** transform + rAF 拖拽（结束才落库，避免每帧 reflow / 写 14MB 设置） */
export function attachOsDrag(el, handle, { getBounds, setBounds, onEnd } = {}) {
    if (!el || !handle) return () => {};
    let sx = 0, sy = 0, ox = 0, oy = 0, raf = null, nx = 0, ny = 0;
    const onMove = (ev) => {
        nx = ox + (ev.clientX - sx);
        ny = oy + (ev.clientY - sy);
        const b = getBounds?.() || { minX: 0, minY: 0, maxX: 4000, maxY: 4000 };
        nx = Math.max(b.minX ?? 0, Math.min(b.maxX ?? 4000, nx));
        ny = Math.max(b.minY ?? 0, Math.min(b.maxY ?? 4000, ny));
        if (raf != null) return;
        raf = requestAnimationFrame(() => { raf = null; el.style.transform = `translate3d(${Math.round(nx)}px, ${Math.round(ny)}px, 0)`; });
    };
    const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        if (raf != null) { cancelAnimationFrame(raf); raf = null; }
        el.style.transform = `translate3d(${Math.round(nx)}px, ${Math.round(ny)}px, 0)`;
        try { setBounds?.({ x: Math.round(nx), y: Math.round(ny) }); } catch { /* ignore */ }
        try { onEnd?.({ x: Math.round(nx), y: Math.round(ny) }); } catch { /* ignore */ }
    };
    handle.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button, input, select, textarea, [data-p]')) return;
        e.preventDefault();
        sx = e.clientX; sy = e.clientY;
        const cur = getBounds?.() || { x: 0, y: 0 };
        ox = Number(cur.x) || 0; oy = Number(cur.y) || 0;
        nx = ox; ny = oy;
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
    });
    return () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        if (raf != null) cancelAnimationFrame(raf);
    };
}
