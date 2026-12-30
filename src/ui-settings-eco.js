/**
 * ST-LifeLink · 生态与轻弹幕设置页（总控/驱动档位/分应用定时/可选护栏/三端轻弹幕）
 */

import { getSettings, saveSettings } from './settings.js';
import { runProactiveNow } from './proactive-scheduler.js';
import { emitDanmakuNotice } from './ui-danmaku.js';
import { enhanceCustomSelects } from './ui-select.js';

const ECO_APPS = [
    { id: 'wechat', label: '微信主动私聊' },
    { id: 'quest', label: '桌面委托派发' },
    { id: 'moments', label: '朋友圈动态' },
    { id: 'community', label: '贴吧与抖音' },
    { id: 'commerce', label: '淘宝与闲鱼' },
];

const DM_APPS = [
    { id: 'wechat', label: '微信' },
    { id: 'qq', label: 'QQ' },
    { id: 'quest', label: '委托' },
    { id: 'tieba', label: '贴吧' },
    { id: 'douyin', label: '抖音' },
    { id: 'commerce', label: '商城' },
];

let ecoSaveTimer = null;
function bindLiveNum(el, setter) {
    if (!el) return;
    el.addEventListener('input', () => {
        setter(el.value);
        if (ecoSaveTimer) clearTimeout(ecoSaveTimer);
        ecoSaveTimer = setTimeout(() => { ecoSaveTimer = null; saveSettings(); }, 250);
    });
    el.addEventListener('change', () => {
        if (ecoSaveTimer) { clearTimeout(ecoSaveTimer); ecoSaveTimer = null; }
        setter(el.value);
        saveSettings();
    });
}

export function renderEcoSettingsPane(container, { rerender, notify }) {
    const prevScroll = container.scrollTop || 0;
    const s = getSettings();
    const p = s.proactive;
    const g = p.guards;
    const d = s.danmaku;

    container.innerHTML = `
        <div class="ll-card-col ll-form-grid">
            <div class="ll-pane-head">
                <b>主动生态</b>
                <div style="display:flex; gap:5px;">
                    <button type="button" class="ll-btn-xs ${p.enabled ? 'll-btn-pri' : ''}" id="ll-eco-all-on">全开</button>
                    <button type="button" class="ll-btn-xs ${!p.enabled ? 'll-btn-pri' : ''}" id="ll-eco-all-off">全关</button>
                    <button type="button" class="ll-btn-xs" id="ll-eco-now">立即推进</button>
                </div>
            </div>
            <div class="ll-form-grid ${!p.enabled ? 'is-muted-card' : ''}">
            <div class="ll-field">
                <span>驱动模式</span>
                <div class="ll-seg" id="ll-eco-drive">
                    <button type="button" class="${p.driveMode === 'manual' ? 'active' : ''}" data-dm="manual">仅手动</button>
                    <button type="button" class="${p.driveMode === 'story' ? 'active' : ''}" data-dm="story">随剧情</button>
                    <button type="button" class="${p.driveMode === 'timed' ? 'active' : ''}" data-dm="timed">定时活跃</button>
                </div>
            </div>
            <div class="ll-field">
                <span>调度粒度</span>
                <div class="ll-seg" id="ll-eco-sched" style="grid-template-columns:1fr 1fr;">
                    <button type="button" class="${p.scheduleMode !== 'per_app' ? 'active' : ''}" data-sm="unified">全局统一</button>
                    <button type="button" class="${p.scheduleMode === 'per_app' ? 'active' : ''}" data-sm="per_app">按应用单配</button>
                </div>
            </div>
            ${p.scheduleMode !== 'per_app' ? `
                <div class="ll-field">
                    <span>定时间隔（分钟）</span>
                    <div class="ll-inline-row">
                        ${[2, 5, 15].map((m) => `<button type="button" class="ll-btn-xs ${Number(p.globalIntervalMin) === m ? 'll-btn-pri' : ''}" data-gmin="${m}">${m} 分</button>`).join('')}
                        <input class="ll-input ll-num-sm" type="number" min="1" max="240" id="ll-eco-gmin" value="${Number(p.globalIntervalMin) || 5}" />
                    </div>
                </div>
            ` : `
                <div class="ll-eco-grid">
                    ${ECO_APPS.map((a) => {
                        const cfg = p.apps[a.id] || { mode: 'follow', intervalMin: 5 };
                        return `
                            <div class="ll-eco-row">
                                <span>${a.label}</span>
                                <select class="ll-select ll-eco-amode" data-app="${a.id}" style="width:116px; padding:4px 8px; font-size:12px;">
                                    <option value="follow" ${cfg.mode === 'follow' ? 'selected' : ''}>跟随全局</option>
                                    <option value="off" ${cfg.mode === 'off' ? 'selected' : ''}>关闭</option>
                                    <option value="story" ${cfg.mode === 'story' ? 'selected' : ''}>随剧情</option>
                                    <option value="timed" ${cfg.mode === 'timed' ? 'selected' : ''}>定时</option>
                                </select>
                                <input class="ll-input ll-num-sm ll-eco-amin" data-app="${a.id}" type="number" min="1" max="240" value="${Number(cfg.intervalMin) || 5}" title="分钟" />
                            </div>
                        `;
                    }).join('')}
                </div>
            `}
            </div>
        </div>

        <div class="ll-card-col ll-form-grid">
            <b>运行护栏</b>
            <label class="ll-chk"><input type="checkbox" id="ll-g-hid" ${g.pauseWhenHidden ? 'checked' : ''}/> 页面切后台时暂停定时</label>
            <div class="ll-guard-row">
                <label class="ll-chk"><input type="checkbox" id="ll-g-idle" ${g.idleSleepEnabled ? 'checked' : ''}/> 无操作自动休眠（分钟）</label>
                <input class="ll-input ll-num-sm" type="number" min="1" max="720" id="ll-g-idlemin" value="${Number(g.idleSleepMinutes) || 15}" />
            </div>
            <div class="ll-guard-row">
                <label class="ll-chk"><input type="checkbox" id="ll-g-cap" ${g.unreadCapEnabled ? 'checked' : ''}/> 单应用未读上限熔断（条）</label>
                <input class="ll-input ll-num-sm" type="number" min="1" max="99" id="ll-g-capnum" value="${Number(g.unreadCapCount) || 3}" />
            </div>
        </div>

        <div class="ll-card-col ll-form-grid">
            <div class="ll-pane-head">
                <b>轻弹幕播报</b>
                <div style="display:flex; gap:5px;">
                    <button type="button" class="ll-btn-xs ${d.enabled ? 'll-btn-pri' : ''}" id="ll-dm-on">全开</button>
                    <button type="button" class="ll-btn-xs ${!d.enabled ? 'll-btn-pri' : ''}" id="ll-dm-off">全关</button>
                    <button type="button" class="ll-btn-xs" id="ll-dm-test">预览</button>
                </div>
            </div>
            <div class="ll-field">
                <span>电脑端播报样式</span>
                <div class="ll-seg" id="ll-dm-style" style="grid-template-columns:1fr 1fr;">
                    <button type="button" class="${d.style !== 'barrage' ? 'active' : ''}" data-ds="toast">磨砂胶囊</button>
                    <button type="button" class="${d.style === 'barrage' ? 'active' : ''}" data-ds="barrage">飘屏弹幕</button>
                </div>
            </div>
            <div class="ll-chip-toggle-grid">
                ${DM_APPS.map((a) => `<button type="button" class="ll-btn-xs ${d.apps[a.id] !== false ? 'll-btn-pri' : ''}" data-dma="${a.id}">${a.label}</button>`).join('')}
            </div>
        </div>
    `;

    const redraw = () => renderEcoSettingsPane(container, { rerender, notify });
    container.querySelector('#ll-eco-all-on').onclick = () => { p.enabled = true; if (p.driveMode === 'manual') p.driveMode = 'story'; Object.values(p.apps).forEach((x) => { if (x.mode === 'off') x.mode = 'follow'; }); saveSettings(); redraw(); };
    container.querySelector('#ll-eco-all-off').onclick = () => { p.enabled = false; saveSettings(); redraw(); };
    container.querySelector('#ll-eco-now').onclick = async (e) => {
        const b = e.currentTarget; b.disabled = true; b.textContent = '推进中…';
        try {
            const res = await runProactiveNow();
            notify(res ? `已触发：${res.title}` : '暂无可推进的联系人或任务');
            rerender();
        } catch (err) { notify(`推进失败：${err.message}`, 'error'); }
        finally { b.disabled = false; b.textContent = '立即推进'; }
    };
    container.querySelectorAll('#ll-eco-drive button').forEach((b) => { b.onclick = () => { p.driveMode = b.dataset.dm; if (p.driveMode !== 'manual') p.enabled = true; saveSettings(); redraw(); }; });
    container.querySelectorAll('#ll-eco-sched button').forEach((b) => { b.onclick = () => { p.scheduleMode = b.dataset.sm; saveSettings(); redraw(); }; });
    container.querySelectorAll('[data-gmin]').forEach((b) => { b.onclick = () => { p.globalIntervalMin = Number(b.dataset.gmin); saveSettings(); redraw(); }; });
    bindLiveNum(container.querySelector('#ll-eco-gmin'), (v) => { p.globalIntervalMin = Math.max(1, Number(v) || 5); });
    container.querySelectorAll('.ll-eco-amode').forEach((sel) => { sel.onchange = () => { p.apps[sel.dataset.app].mode = sel.value; saveSettings(); }; });
    container.querySelectorAll('.ll-eco-amin').forEach((inp) => { bindLiveNum(inp, (v) => { p.apps[inp.dataset.app].intervalMin = Math.max(1, Number(v) || 5); }); });

    container.querySelector('#ll-g-hid').onchange = (e) => { g.pauseWhenHidden = e.target.checked; saveSettings(); };
    container.querySelector('#ll-g-idle').onchange = (e) => { g.idleSleepEnabled = e.target.checked; saveSettings(); };
    bindLiveNum(container.querySelector('#ll-g-idlemin'), (v) => { g.idleSleepMinutes = Math.max(1, Number(v) || 15); });
    container.querySelector('#ll-g-cap').onchange = (e) => { g.unreadCapEnabled = e.target.checked; saveSettings(); };
    bindLiveNum(container.querySelector('#ll-g-capnum'), (v) => { g.unreadCapCount = Math.max(1, Number(v) || 3); });

    container.querySelector('#ll-dm-on').onclick = () => { d.enabled = true; Object.keys(d.apps).forEach((k) => { d.apps[k] = true; }); saveSettings(); redraw(); };
    container.querySelector('#ll-dm-off').onclick = () => { d.enabled = false; saveSettings(); redraw(); };
    container.querySelector('#ll-dm-test').onclick = () => { emitDanmakuNotice({ app: 'wechat', title: '林晚', body: '门没锁，回来顺路带杯热美式。' }); };
    container.querySelectorAll('#ll-dm-style button').forEach((b) => { b.onclick = () => { d.style = b.dataset.ds; saveSettings(); redraw(); }; });
    container.querySelectorAll('[data-dma]').forEach((b) => { b.onclick = () => { d.apps[b.dataset.dma] = d.apps[b.dataset.dma] === false; saveSettings(); redraw(); }; });

    enhanceCustomSelects(container);
    if (prevScroll > 0) container.scrollTop = prevScroll;
}
