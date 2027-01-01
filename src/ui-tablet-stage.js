/**
 * ST-LifeLink · iPadOS 专属舞台（侧栏主屏 / 自动方向分屏 / 比例记忆 / 单应用上下分段）
 */

import { escapeHtml } from './utils.js';
import { formatWorldMoney } from './world-profile-session.js';
import { buildQuestWidgetHtml, bindQuestWidgetEvents } from './ui-quest-widget.js';
import { observeSizeClass } from './ui-size-class.js';

let splitAppId = '';
let menuOpen = false;
let switcherOpen = false;
let splitDirPref = 'auto'; // auto / lr / tb，手动方向仅本次会话有效，重开回 auto
const splitRatioByPair = new Map(); // 按应用对记忆中缝比例（20–80）
let splitResizeHandler = null;
let lastAutoDir = '';

export function resetTabletMultitask() {
    splitAppId = '';
    menuOpen = false;
    switcherOpen = false;
    splitDirPref = 'auto';
    detachSplitResize();
    lastAutoDir = '';
}

export function getTabletSplitAppId() {
    return splitAppId;
}

export function setTabletSplitAppId(appId) {
    splitAppId = appId || '';
    menuOpen = false;
    switcherOpen = false;
}

function pairKey(a, b) {
    return [a, b].sort().join('::');
}

function detachSplitResize() {
    if (splitResizeHandler) {
        window.removeEventListener('resize', splitResizeHandler);
        window.removeEventListener('orientationchange', splitResizeHandler);
        splitResizeHandler = null;
    }
}

function isPortraitViewport() {
    const ov = document.getElementById('ll-overlay');
    const w = ov?.clientWidth || window.innerWidth || 0;
    const h = ov?.clientHeight || window.innerHeight || 0;
    return w < h;
}

function resolveSplitDir(pref = splitDirPref) {
    if (pref === 'lr' || pref === 'tb') return pref;
    return isPortraitViewport() ? 'tb' : 'lr';
}

export function renderTabletHome(stage, dock, { st, apps, dockIds, unread, appIconHtml, openApp, rerender, notify }) {
    menuOpen = false;
    switcherOpen = false;
    const dockSet = new Set(dockIds);
    const dockApps = apps.filter((a) => dockSet.has(a.id));
    const sidebarItem = (a) => {
        const badge = Number(unread?.[a.id] || 0);
        return `<button type="button" class="ll-tab-appitem" data-open-app="${a.id}"><span class="ll-tab-appdot" style="background:${a.bg};"></span><span>${escapeHtml(a.label)}</span>${badge > 0 ? `<i class="ll-badge">${badge}</i>` : ''}</button>`;
    };

    dock.style.display = 'flex';
    dock.innerHTML = dockApps.map((a) => appIconHtml(a, unread, false)).join('');
    stage.innerHTML = `
        <div class="ll-homescreen ll-hs-tablet ll-tablet-sidebar-home">
            <aside class="ll-tab-sidebar">
                <div class="ll-tab-side-t">常用</div>
                ${dockApps.map(sidebarItem).join('')}
                <div class="ll-tab-side-t">全部应用</div>
                ${apps.filter((a) => !dockSet.has(a.id)).map(sidebarItem).join('')}
            </aside>
            <main class="ll-tab-overview">
                <div class="ll-widget-card">
                    <div class="ll-wid-date">${escapeHtml(st.worldTime.date)} ${escapeHtml(st.worldTime.weekday || '')}</div>
                    <div class="ll-wid-clock">${escapeHtml(st.worldTime.time || '09:30')}</div>
                    <div class="ll-wid-row">
                        <span>零钱 ${st.wallet.initialized ? escapeHtml(formatWorldMoney(st.wallet.balance, st.wallet.currency)) : '未推演'}</span>
                        <span>待办 ${st.notes.filter((n) => !n.done).length}</span>
                    </div>
                </div>
                ${buildQuestWidgetHtml(st, 'tablet')}
                <div class="ll-tab-ov-tip">从左侧选择应用，或点底部 Dock 快速切换；顶栏「⋯」可开启分屏。</div>
            </main>
        </div>
    `;
    bindQuestWidgetEvents(stage, { rerender, notify });
    stage.querySelectorAll('[data-open-app]').forEach((btn) => { btn.onclick = () => openApp(btn.dataset.openApp); });
    dock.querySelectorAll('[data-open-app]').forEach((btn) => { btn.onclick = () => openApp(btn.dataset.openApp); });
}

export function renderTabletAppStage(stage, { activeApp, apps, unread, appIconHtml, renderAppInto, onSelectMain, onGoHome, onRerender, onPaneResize = null }) {
    if (splitAppId === activeApp) splitAppId = '';
    const mainMeta = apps.find((a) => a.id === activeApp);
    const splitMeta = splitAppId ? apps.find((a) => a.id === splitAppId) : null;
    const isSplit = Boolean(splitMeta);
    const otherApps = apps.filter((a) => a.id !== activeApp && a.id !== splitAppId);
    const dir = isSplit ? resolveSplitDir() : '';
    const ratio = isSplit ? Math.max(20, Math.min(80, Number(splitRatioByPair.get(pairKey(activeApp, splitAppId))) || 50)) : 50;
    const isPortraitSingle = !isSplit && isPortraitViewport();

    detachSplitResize();
    stage.innerHTML = `
        <div class="ll-single-app ll-ipad-app ${isSplit ? 'is-split' : ''}" data-split-dir="${dir || 'none'}">
            <div class="ll-ipad-ctrlbar">
                <div class="ll-ipad-cl">
                    <button type="button" class="ll-back-home" id="ll-ipad-gohome">‹ 主屏幕</button>
                    <span class="ll-ipad-cur">${escapeHtml(mainMeta?.label || '')}${isSplit ? ` · ${escapeHtml(splitMeta.label)}` : ''}</span>
                </div>
                <button type="button" class="ll-ipad-dots ${menuOpen ? 'is-open' : ''}" id="ll-ipad-dots" title="分屏与多任务">
                    <i></i><i></i><i></i>
                </button>
                <div class="ll-ipad-cr">
                    ${isSplit
                        ? '<button type="button" class="ll-btn-xs" id="ll-ipad-swap">互换</button><button type="button" class="ll-btn-xs" id="ll-ipad-unsplit">单屏</button>'
                        : '<button type="button" class="ll-btn-xs" id="ll-ipad-qsplit">分屏</button>'}
                </div>
            </div>
            ${menuOpen ? `
                <div class="ll-ipad-pop" id="ll-ipad-pop">
                    <div class="ll-ipad-pop-t">${isSplit ? '分屏控制' : '选择应用分屏'}</div>
                    ${isSplit ? `
                        <div class="ll-ipad-dir-t">方向（本次会话优先）</div>
                        <div class="ll-opt-chips ll-ipad-dir">
                            <button type="button" class="ll-opt-chip ${splitDirPref === 'auto' ? 'is-on' : ''}" data-split-dir="auto">自动</button>
                            <button type="button" class="ll-opt-chip ${splitDirPref === 'lr' ? 'is-on' : ''}" data-split-dir="lr">左右</button>
                            <button type="button" class="ll-opt-chip ${splitDirPref === 'tb' ? 'is-on' : ''}" data-split-dir="tb">上下</button>
                        </div>
                    ` : ''}
                    <div class="ll-ipad-pop-grid">
                        ${otherApps.map((a) => `<button type="button" class="ll-btn-xs" data-pick-split="${a.id}">${escapeHtml(a.label)}</button>`).join('')}
                    </div>
                    <div class="ll-ipad-pop-acts">
                        ${isSplit ? '<button type="button" class="ll-btn-xs" id="ll-pop-swap">互换两侧</button><button type="button" class="ll-btn-xs" id="ll-pop-full">关闭副屏</button>' : ''}
                        <button type="button" class="ll-btn-xs" id="ll-pop-home">回到主屏幕</button>
                    </div>
                </div>
            ` : ''}
            <div class="ll-ipad-canvas ${isSplit ? `ll-ipad-split is-${dir}` : (isPortraitSingle ? 'll-ipad-single-portrait' : '')}" style="${isSplit ? `--ll-split-ratio:${ratio}%;` : ''}">
                <section class="ll-ipad-pane ll-ipad-pane-main" id="ll-ipad-main"></section>
                ${isSplit ? `
                    <button type="button" class="ll-ipad-divider" id="ll-ipad-divider" title="拖动调比例，点击互换两侧"><span></span></button>
                    <section class="ll-ipad-pane ll-ipad-pane-sub">
                        <div class="ll-ipad-subhead">
                            <b>${escapeHtml(splitMeta.label)}</b>
                            <button type="button" class="ll-ipad-subclose" id="ll-ipad-subclose" aria-label="关闭副屏">×</button>
                        </div>
                        <div class="ll-single-body" id="ll-ipad-sub"></div>
                    </section>
                ` : ''}
            </div>
            ${switcherOpen ? `
                <div class="ll-ipad-swmask" id="ll-ipad-swmask">
                    <div class="ll-ipad-switcher">
                        <div class="ll-ipad-swhead">
                            <b>切换应用</b>
                            <button type="button" class="ll-btn-xs" id="ll-sw-home">主屏幕</button>
                        </div>
                        <div class="ll-ipad-swlist">
                            ${apps.map((a) => `
                                <div class="ll-ipad-switem ${a.id === activeApp || a.id === splitAppId ? 'is-cur' : ''}">
                                    ${appIconHtml(a, unread, a.id === activeApp || a.id === splitAppId)}
                                    ${a.id === splitAppId ? '<span class="ll-ipad-swtag">副屏</span>'
                                        : a.id !== activeApp ? `<button type="button" class="ll-ipad-swsplit" data-sw-split="${a.id}">分屏</button>`
                                            : '<span class="ll-ipad-swtag">当前</span>'}
                                </div>
                            `).join('')}
                        </div>
                    </div>
                </div>
            ` : ''}
            <div class="ll-ipad-bar">
                <span class="ll-ipad-bar-sp"></span>
                <button type="button" class="ll-ipad-homepill" id="ll-ipad-homepill" title="回到主屏幕"><span></span></button>
                <button type="button" class="ll-ipad-swbtn ${switcherOpen ? 'active' : ''}" id="ll-ipad-swbtn">应用切换</button>
            </div>
        </div>
    `;

    const swapSides = () => { const prev = activeApp; const next = splitAppId; splitAppId = prev; menuOpen = false; onSelectMain(next); };
    stage.querySelector('#ll-ipad-gohome').onclick = () => { resetTabletMultitask(); onGoHome(); };
    stage.querySelector('#ll-ipad-homepill').onclick = () => { resetTabletMultitask(); onGoHome(); };
    stage.querySelector('#ll-ipad-dots').onclick = () => { menuOpen = !menuOpen; switcherOpen = false; onRerender(); };
    stage.querySelector('#ll-ipad-swbtn').onclick = () => { switcherOpen = !switcherOpen; menuOpen = false; onRerender(); };

    const qSplit = stage.querySelector('#ll-ipad-qsplit');
    if (qSplit) qSplit.onclick = () => { menuOpen = !menuOpen; switcherOpen = false; onRerender(); };
    const swapBtn = stage.querySelector('#ll-ipad-swap');
    if (swapBtn) swapBtn.onclick = swapSides;
    const unsplitBtn = stage.querySelector('#ll-ipad-unsplit');
    if (unsplitBtn) unsplitBtn.onclick = () => { splitAppId = ''; menuOpen = false; onRerender(); };
    const subClose = stage.querySelector('#ll-ipad-subclose');
    if (subClose) subClose.onclick = () => { splitAppId = ''; menuOpen = false; onRerender(); };

    stage.querySelectorAll('[data-split-dir]').forEach((b) => {
        if (!b.classList.contains('ll-ipad-app')) {
            b.onclick = () => { splitDirPref = b.dataset.splitDir; menuOpen = false; onRerender(); };
        }
    });

    const canvas = stage.querySelector('.ll-ipad-canvas');
    const divBtn = stage.querySelector('#ll-ipad-divider');
    if (divBtn && canvas) {
        let dragging = false, moved = false, startX = 0, startY = 0, startRatio = ratio;
        divBtn.onclick = () => { if (!moved) swapSides(); moved = false; };
        divBtn.addEventListener('pointerdown', (e) => {
            dragging = true; moved = false;
            startX = e.clientX; startY = e.clientY; startRatio = ratio;
            canvas.style.setProperty('--ll-drag-ratio', `${startRatio}%`);
            canvas.classList.add('is-dragging');
            try { divBtn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        });
        divBtn.addEventListener('pointermove', (e) => {
            if (!dragging) return;
            const dx = e.clientX - startX, dy = e.clientY - startY;
            if (!moved && Math.hypot(dx, dy) > 4) moved = true;
            if (!moved) return;
            const rect = canvas.getBoundingClientRect();
            const span = dir === 'tb' ? rect.height : rect.width;
            if (span <= 0) return;
            const delta = ((dir === 'tb' ? dy : dx) / span) * 100;
            const next = Math.max(20, Math.min(80, Math.round(startRatio + delta)));
            canvas.style.setProperty('--ll-drag-ratio', `${next}%`);
        });
        const finish = (e) => {
            if (!dragging) return;
            dragging = false;
            canvas.classList.remove('is-dragging');
            const cur = canvas.style.getPropertyValue('--ll-drag-ratio');
            const next = cur ? Math.max(20, Math.min(80, Number(cur.replace('%', '')) || startRatio)) : startRatio;
            if (moved) {
                splitRatioByPair.set(pairKey(activeApp, splitAppId), next);
                canvas.style.setProperty('--ll-split-ratio', `${next}%`);
                onRerender();
            }
            try { if (e?.pointerId != null) divBtn.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
        };
        divBtn.addEventListener('pointerup', finish);
        divBtn.addEventListener('pointercancel', finish);
    }

    stage.querySelectorAll('[data-pick-split]').forEach((b) => {
        b.onclick = () => { splitAppId = b.dataset.pickSplit; menuOpen = false; onRerender(); };
    });
    const popSwap = stage.querySelector('#ll-pop-swap');
    if (popSwap) popSwap.onclick = swapSides;
    const popFull = stage.querySelector('#ll-pop-full');
    if (popFull) popFull.onclick = () => { splitAppId = ''; menuOpen = false; onRerender(); };
    const popHome = stage.querySelector('#ll-pop-home');
    if (popHome) popHome.onclick = () => { resetTabletMultitask(); onGoHome(); };

    const swMask = stage.querySelector('#ll-ipad-swmask');
    if (swMask) {
        swMask.addEventListener('click', (e) => { if (e.target === swMask) { switcherOpen = false; onRerender(); } });
        swMask.querySelector('#ll-sw-home').onclick = () => { resetTabletMultitask(); onGoHome(); };
        swMask.querySelectorAll('[data-open-app]').forEach((b) => {
            b.onclick = () => { switcherOpen = false; onSelectMain(b.dataset.openApp); };
        });
        swMask.querySelectorAll('[data-sw-split]').forEach((b) => {
            b.onclick = (e) => { e.stopPropagation(); splitAppId = b.dataset.swSplit; switcherOpen = false; onRerender(); };
        });
    }

    // 自动方向随旋转换向，不丢分屏应用对与比例
    splitResizeHandler = () => {
        if (splitDirPref !== 'auto' || !splitAppId) return;
        const nextDir = resolveSplitDir();
        if (nextDir !== lastAutoDir) { lastAutoDir = nextDir; onRerender(); }
    };
    lastAutoDir = dir;
    window.addEventListener('resize', splitResizeHandler);
    window.addEventListener('orientationchange', splitResizeHandler);

    const mainPane = stage.querySelector('#ll-ipad-main');
    const subPane = stage.querySelector('.ll-ipad-pane-sub');
    const subBody = stage.querySelector('#ll-ipad-sub');
    observeSizeClass(mainPane, () => { if (mainPane.isConnected) onPaneResize?.(mainPane, activeApp); });
    renderAppInto(activeApp, mainPane);
    if (isSplit && subPane && subBody) {
        observeSizeClass(subPane, () => { if (subBody.isConnected) onPaneResize?.(subBody, splitAppId); });
        renderAppInto(splitAppId, subBody);
    }
}
