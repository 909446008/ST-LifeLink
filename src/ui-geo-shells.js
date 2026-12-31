/**
 * ST-LifeLink · 地图 / 打车 / 外卖三端界面壳
 * 仅提供布局骨架、三端容器与空态，不接入位置数据、订单或写回；功能落地时替换主体区即可。
 */

import { escapeHtml } from './utils.js';

function shellModeOf(root) {
    const el = root?.closest?.('#ll-overlay');
    if (el?.classList.contains('ll-mode-desktop')) return 'desktop';
    if (el?.classList.contains('ll-mode-tablet')) return 'tablet';
    return 'phone';
}

function shellNote(label) {
    return `<div class="ll-shell-note">${escapeHtml(label)} · 剧情模拟，不会真实叫车或下单</div>`;
}

function citySketchSvg() {
    return `
        <svg class="ll-geo-sketch" viewBox="0 0 400 300" role="img" aria-label="虚构城市示意图">
            <path d="M40 240 H360 M40 170 H360 M40 100 H360 M100 30 V270 M220 30 V270 M330 30 V270" stroke="var(--ll-border-soft)" stroke-width="1" fill="none"/>
            <path d="M100 240 L220 170 L330 100" stroke="var(--ll-acc)" stroke-width="2" stroke-dasharray="6 6" fill="none"/>
            <circle cx="100" cy="240" r="9" fill="var(--ll-acc-soft)" stroke="var(--ll-acc)" stroke-width="2"/>
            <circle cx="100" cy="240" r="3" fill="var(--ll-acc)"/>
            <circle cx="220" cy="170" r="6" fill="var(--ll-card)" stroke="var(--ll-muted)" stroke-width="1.5"/>
            <circle cx="330" cy="100" r="6" fill="var(--ll-card)" stroke="var(--ll-muted)" stroke-width="1.5"/>
            <text x="100" y="266" text-anchor="middle" font-size="11" fill="var(--ll-muted)">当前位置</text>
            <text x="220" y="156" text-anchor="middle" font-size="11" fill="var(--ll-muted)">常用地点</text>
            <text x="330" y="86" text-anchor="middle" font-size="11" fill="var(--ll-muted)">目的地</text>
        </svg>
    `;
}

function disabledBtn(label) {
    return `<button type="button" class="ll-btn-xs" disabled title="地点表与业务接入后可用">${escapeHtml(label)}</button>`;
}

/** 地图 App 三端壳 */
export function renderMapShellApp(root) {
    const mode = shellModeOf(root);
    root.innerHTML = `
        <div class="ll-shell-app ll-shell-map ll-shell-${mode}">
            <div class="ll-shell-head">
                <b>地图</b>
                ${shellNote('剧情地图')}
            </div>
            <div class="ll-shell-body">
                <aside class="ll-shell-side">
                    <div class="ll-shell-side-t">地点列表</div>
                    <div class="ll-shell-empty-sm">地点表将随世界观与正文生成</div>
                </aside>
                <main class="ll-shell-main">
                    ${citySketchSvg()}
                </main>
                <aside class="ll-shell-insp">
                    <div class="ll-shell-side-t">地点卡</div>
                    <div class="ll-shell-empty-sm">选择地点后可打车、发位置或加入日程</div>
                    <div class="ll-shell-acts">${disabledBtn('打车去这')}${disabledBtn('发位置')}${disabledBtn('加入日程')}</div>
                </aside>
            </div>
        </div>
    `;
}

/** 打车 App 三端壳 */
export function renderRideShellApp(root) {
    const mode = shellModeOf(root);
    root.innerHTML = `
        <div class="ll-shell-app ll-shell-ride ll-shell-${mode}">
            <div class="ll-shell-head">
                <b>打车</b>
                ${shellNote('行程')}
            </div>
            <div class="ll-shell-body">
                <aside class="ll-shell-side">
                    <div class="ll-shell-side-t">行程记录</div>
                    <div class="ll-shell-empty-sm">暂无行程</div>
                </aside>
                <main class="ll-shell-main">
                    <div class="ll-shell-form">
                        <div class="ll-shell-field"><span>起点</span><div class="ll-shell-val">当前位置</div></div>
                        <div class="ll-shell-field"><span>终点</span><div class="ll-shell-val">从地图或地址簿选择</div></div>
                        <div class="ll-shell-field"><span>车型</span><div class="ll-shell-chips"><span class="ll-shell-chip is-on">快车</span><span class="ll-shell-chip">舒适</span><span class="ll-shell-chip">专车</span></div></div>
                        <div class="ll-shell-acts">${disabledBtn('确认叫车')}</div>
                    </div>
                    <div class="ll-shell-empty">地点表就绪后，可从地点卡一键带起行程</div>
                </main>
                <aside class="ll-shell-insp">
                    <div class="ll-shell-side-t">行程详情</div>
                    <div class="ll-shell-empty-sm">叫车后按剧情时间推进阶段</div>
                </aside>
            </div>
        </div>
    `;
}

/** 外卖 App 三端壳 */
export function renderFoodShellApp(root) {
    const mode = shellModeOf(root);
    root.innerHTML = `
        <div class="ll-shell-app ll-shell-food ll-shell-${mode}">
            <div class="ll-shell-head">
                <b>外卖</b>
                ${shellNote('点餐')}
            </div>
            <div class="ll-shell-body">
                <aside class="ll-shell-side">
                    <div class="ll-shell-side-t">商家与分类</div>
                    <div class="ll-shell-empty-sm">商家随世界观生成</div>
                </aside>
                <main class="ll-shell-main">
                    <div class="ll-shell-empty">暂无可点商家，世界观与地点就绪后生成菜品</div>
                </main>
                <aside class="ll-shell-insp">
                    <div class="ll-shell-side-t">购物车与配送</div>
                    <div class="ll-shell-empty-sm">购物车为空</div>
                    <div class="ll-shell-acts">${disabledBtn('确认下单')}</div>
                </aside>
            </div>
        </div>
    `;
}
