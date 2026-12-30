/**
 * ST-LifeLink · iPadOS 专属舞台（横屏双小组件主屏 / 顶部「⋯」Split View 左右分屏 / 底部隐藏式切换抽屉）
 */

import { escapeHtml, formatMoney } from './utils.js';

let splitAppId = '';
let menuOpen = false;
let switcherOpen = false;

export function resetTabletMultitask() {
    splitAppId = '';
    menuOpen = false;
    switcherOpen = false;
}

export function getTabletSplitAppId() {
    return splitAppId;
}

export function setTabletSplitAppId(appId) {
    splitAppId = appId || '';
    menuOpen = false;
    switcherOpen = false;
}

export function renderTabletHome(stage, dock, { st, apps, unread, appIconHtml, openApp }) {
    menuOpen = false;
    switcherOpen = false;
    const dockIds = new Set(['wechat', 'qq', 'tieba', 'douyin', 'settings']);
    const dockApps = apps.filter((a) => dockIds.has(a.id));
    const pendingNotes = (st.notes || []).filter((n) => !n.done).slice(0, 3);
    const nextEvent = (st.calendar || [])[0] || null;

    dock.style.display = 'flex';
    dock.innerHTML = dockApps.map((a) => appIconHtml(a, unread, false)).join('');
    stage.innerHTML = `
        <div class="ll-homescreen ll-hs-tablet">
            <div class="ll-hs-widgets ll-ipad-wcol">
                <div class="ll-widget-card">
                    <div class="ll-wid-date">${escapeHtml(st.worldTime.date)} ${escapeHtml(st.worldTime.weekday || '')}</div>
                    <div class="ll-wid-clock">${escapeHtml(st.worldTime.time || '09:30')}</div>
                    <div class="ll-wid-row">
                        <span>零钱 ${escapeHtml(formatMoney(st.wallet.balance, st.wallet.currency))}</span>
                        <span>背包 ${(st.backpack || []).length} 件</span>
                    </div>
                </div>
                <div class="ll-widget-card ll-ipad-wlist">
                    <div class="ll-wid-date">待办与日程</div>
                    ${pendingNotes.length > 0
                        ? pendingNotes.map((n) => `<div class="ll-wid-item"><i></i><span>${escapeHtml(n.title || n.content || '未命名待办')}</span></div>`).join('')
                        : `<div class="ll-wid-sub">${nextEvent ? `${escapeHtml(nextEvent.date)} · ${escapeHtml(nextEvent.title)}` : '今日暂无待办安排'}</div>`}
                </div>
            </div>
            <div class="ll-hs-grid">${apps.map((a) => appIconHtml(a, unread, false)).join('')}</div>
        </div>
    `;
    stage.querySelectorAll('[data-open-app]').forEach((btn) => { btn.onclick = () => openApp(btn.dataset.openApp); });
    dock.querySelectorAll('[data-open-app]').forEach((btn) => { btn.onclick = () => openApp(btn.dataset.openApp); });
}

export function renderTabletAppStage(stage, { activeApp, apps, unread, appIconHtml, renderAppInto, onSelectMain, onGoHome, onRerender }) {
    if (splitAppId === activeApp) splitAppId = '';
    const mainMeta = apps.find((a) => a.id === activeApp);
    const splitMeta = splitAppId ? apps.find((a) => a.id === splitAppId) : null;
    const isSplit = Boolean(splitMeta);
    const otherApps = apps.filter((a) => a.id !== activeApp && a.id !== splitAppId);

    stage.innerHTML = `
        <div class="ll-single-app ll-ipad-app ${isSplit ? 'is-split' : ''}">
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
                    <div class="ll-ipad-pop-t">${isSplit ? '分屏控制' : '选择应用左右分屏'}</div>
                    <div class="ll-ipad-pop-grid">
                        ${otherApps.map((a) => `<button type="button" class="ll-btn-xs" data-pick-split="${a.id}">${escapeHtml(a.label)}</button>`).join('')}
                    </div>
                    <div class="ll-ipad-pop-acts">
                        ${isSplit ? '<button type="button" class="ll-btn-xs" id="ll-pop-swap">左右互换</button><button type="button" class="ll-btn-xs" id="ll-pop-full">关闭副屏</button>' : ''}
                        <button type="button" class="ll-btn-xs" id="ll-pop-home">回到主屏幕</button>
                    </div>
                </div>
            ` : ''}
            <div class="ll-ipad-canvas ${isSplit ? 'll-ipad-split' : ''}">
                <section class="ll-ipad-pane" id="ll-ipad-main"></section>
                ${isSplit ? `
                    <button type="button" class="ll-ipad-divider" id="ll-ipad-divider" title="点击互换左右应用"><span></span></button>
                    <section class="ll-ipad-pane ll-ipad-pane-sub">
                        <div class="ll-ipad-subhead">
                            <b>${escapeHtml(splitMeta.label)}</b>
                            <button type="button" class="ll-ipad-subclose" id="ll-ipad-subclose" aria-label="关闭分屏">×</button>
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
                                    ${a.id !== activeApp ? `<button type="button" class="ll-ipad-swsplit" data-sw-split="${a.id}">分屏</button>` : '<span class="ll-ipad-swtag">当前</span>'}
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
    const divBtn = stage.querySelector('#ll-ipad-divider');
    if (divBtn) divBtn.onclick = swapSides;
    const subClose = stage.querySelector('#ll-ipad-subclose');
    if (subClose) subClose.onclick = () => { splitAppId = ''; onRerender(); };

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

    renderAppInto(activeApp, stage.querySelector('#ll-ipad-main'));
    if (isSplit) renderAppInto(splitAppId, stage.querySelector('#ll-ipad-sub'));
}
