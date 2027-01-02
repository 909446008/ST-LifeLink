/**
 * ST-LifeLink · 角色卡变量 App（同构 MVU 数据 + LINK 三端外壳）
 * - 字段路径、中文名、当前值、类型与约束全部动态来自当前卡 stat_data / Zod，不另起命名
 * - 原生状态栏保持原样读同一份变量；本 App 只读呈现，托管写回走宿主合法接口
 */

import { escapeHtml } from './utils.js';
import { getSettings, saveSettings } from './settings.js';
import { inspectMvuCard, getMvuHostState } from './mvu-bridge.js';
import {
    higTier, higToolbar, higNavBar, higSearch, higBtn, higRailBtn, higEmpty, higIcon,
    installHigStyles, attachHigDividers,
} from './ui-hig-kit.js';

const STYLE_ID = 'll-mvu-native-style';
const ui = { search: '', group: '__all__', selected: '' };

function installStyles() {
    installHigStyles();
    if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
    #ll-overlay .ll-mvu-body{display:flex;min-height:0;flex:1 1 auto;}
    #ll-overlay .ll-mvu-rail{width:210px;flex:0 0 auto;overflow:auto;padding:8px;}
    #ll-overlay .ll-mvu-list{flex:1 1 auto;min-width:0;overflow:auto;padding:10px 14px;display:flex;flex-direction:column;gap:6px;}
    #ll-overlay .ll-mvu-insp{width:290px;flex:0 0 auto;overflow:auto;padding:12px;}
    #ll-overlay .ll-mvu-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px;border-radius:10px;background:var(--ll-card);border:1px solid var(--ll-border-soft);cursor:pointer;text-align:left;}
    #ll-overlay .ll-mvu-row.is-on{background:var(--ll-acc-soft);border-color:var(--ll-acc);}
    #ll-overlay .ll-mvu-row b{font-size:13px;font-weight:600;color:var(--ll-fg);}
    #ll-overlay .ll-mvu-row small{display:block;font-size:11px;color:var(--ll-muted);margin-top:2px;word-break:break-all;}
    #ll-overlay .ll-mvu-val{font-size:13px;font-variant-numeric:tabular-nums;color:var(--ll-acc);white-space:nowrap;}
    #ll-overlay .ll-mvu-kv{display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid var(--ll-border-soft);font-size:12px;}
    #ll-overlay .ll-mvu-kv span:first-child{color:var(--ll-muted);}
    #ll-overlay .ll-mvu-hostnote{padding:8px 12px;border-radius:10px;background:var(--ll-acc-soft);color:var(--ll-acc);font-size:12px;margin-bottom:8px;}
    @media (max-width:760px){#ll-overlay .ll-mvu-list{padding:8px;}}
    `;
    document.head.appendChild(style);
}

function groupOf(path) {
    const parts = String(path || '').split('.');
    return parts.length > 1 ? parts[0] : '基础';
}

export function renderMvuApp(root, { rerender, notify } = {}) {
    installStyles();
    const tier = higTier(root);
    const info = inspectMvuCard();
    const host = getMvuHostState();
    const s = getSettings();
    const paths = (info.paths || []).filter((p) => {
        if (ui.group !== '__all__' && groupOf(p.path) !== ui.group) return false;
        if (!ui.search) return true;
        const q = ui.search.toLowerCase();
        return p.path.toLowerCase().includes(q) || String(p.value ?? '').toLowerCase().includes(q);
    });
    const groups = ['__all__', ...new Set((info.paths || []).map((p) => groupOf(p.path)))];
    const isPhone = tier === 'phone';
    const showInsp = tier === 'desktop' && Boolean(ui.selected);
    const selected = (info.paths || []).find((p) => p.path === ui.selected) || null;

    const lead = isPhone ? '' : `<button type="button" class="ll-hig-btn" id="ll-mvu-side" title="显示或收起分组">${higIcon('sidebarLeft', 16)}</button>`;
    const trail = `${!isPhone ? higSearch('ll-mvu-search', '搜索变量', ui.search) : ''}
        ${higBtn('ll-mvu-host', 'bolt', host.active ? '托管已开' : '变量托管', { active: host.active, title: '按原卡结构托管模型变量更新格式' })}
        ${higBtn('ll-mvu-refresh', 'arrowClockwise', '重新解析')}`;

    root.innerHTML = `
        <div class="ll-hig-app ll-mvu-app" data-hig="${tier}">
            ${isPhone
                ? higNavBar({ title: '角色卡变量', trailing: higBtn('ll-mvu-host', 'bolt', host.active ? '托管已开' : '托管', { active: host.active }) })
                : higToolbar({ title: '角色卡变量', subtitle: info.available ? `${info.paths.length} 项 · ${info.source || '当前会话'}` : '未检测到 MVU 变量', leading: lead, trailing: trail })}
            ${isPhone ? `<div style="padding:6px 8px;">${higSearch('ll-mvu-search', '搜索变量', ui.search)}</div>` : ''}
            <div class="ll-mvu-body">
                ${!isPhone ? `<aside class="ll-hig-rail ll-mvu-rail" id="ll-mvu-rail"></aside><div class="ll-hig-divider" data-resize="rail"></div>` : ''}
                <main class="ll-hig-detail ll-mvu-list" id="ll-mvu-list"></main>
                ${showInsp ? '<div class="ll-hig-divider" data-resize="insp"></div>' : ''}
                <aside class="ll-hig-inspector ll-mvu-insp" id="ll-mvu-insp"${showInsp ? '' : ' style="display:none"'}></aside>
            </div>
        </div>`;
    const app = root.querySelector('.ll-mvu-app');
    attachHigDividers(app);

    const rail = root.querySelector('#ll-mvu-rail');
    if (rail) {
        rail.innerHTML = groups.map((g) => higRailBtn(`ll-mvu-g-${encodeURIComponent(g)}`, 'folder', g === '__all__' ? '全部变量' : g, { active: ui.group === g })).join('');
        rail.querySelectorAll('[data-nav^="ll-mvu-g-"]').forEach((btn) => {
            btn.onclick = () => {
                const raw = btn.id.replace('ll-mvu-g-', '');
                ui.group = raw === '__all__' ? '__all__' : decodeURIComponent(raw);
                rerender();
            };
        });
    }
    const list = root.querySelector('#ll-mvu-list');
    if (!info.available) {
        list.innerHTML = higEmpty('当前角色卡没有 MVU 变量', '原生体验不受影响；使用 MVU 角色卡时本页自动同构呈现');
    } else if (!paths.length) {
        list.innerHTML = higEmpty('没有匹配的变量', '调整搜索词或切换分组');
    } else {
        list.innerHTML = `<div class="ll-mvu-hostnote">${host.active
            ? '变量托管已开启：主模型只读 LINK 简版格式，写回走宿主变量接口，原生状态栏读同一份值。'
            : `同构只读视图：原生 MVU ${host.reason === 'disabled' ? '保持开启' : '按当前卡状态运行'}。开启托管后可精简主模型变量格式。`}</div>`
            + paths.map((p) => `<button type="button" class="ll-mvu-row${ui.selected === p.path ? ' is-on' : ''}" data-path="${escapeHtml(p.path)}"><span><b>${escapeHtml(p.path.split('.').pop())}</b><small>${escapeHtml(p.path)} · ${escapeHtml(p.type)}</small></span><span class="ll-mvu-val">${escapeHtml(typeof p.value === 'string' ? p.value.slice(0, 40) : String(p.value))}</span></button>`).join('');
        list.querySelectorAll('[data-path]').forEach((btn) => {
            btn.onclick = () => { ui.selected = btn.dataset.path; rerender(); };
        });
    }
    const insp = root.querySelector('#ll-mvu-insp');
    if (insp && selected) {
        const range = Number.isFinite(selected.min) && Number.isFinite(selected.max) ? `${selected.min} ~ ${selected.max}` : '未声明';
        insp.innerHTML = `<h3 style="margin:0 0 10px;font-size:14px;">${escapeHtml(selected.path.split('.').pop())}</h3>
            <div class="ll-mvu-kv"><span>完整路径</span><span>${escapeHtml(selected.path)}</span></div>
            <div class="ll-mvu-kv"><span>当前值</span><span>${escapeHtml(JSON.stringify(selected.value))}</span></div>
            <div class="ll-mvu-kv"><span>类型</span><span>${escapeHtml(selected.type)}</span></div>
            <div class="ll-mvu-kv"><span>约束范围</span><span>${escapeHtml(range)}</span></div>
            <div class="ll-mvu-kv"><span>数据来源</span><span>${escapeHtml(info.source || '当前会话')}</span></div>
            <div class="ll-mvu-kv"><span>写回通道</span><span>${escapeHtml(info.writeApi || '未检测到')}</span></div>
            <div style="margin-top:12px;font-size:12px;color:var(--ll-muted);line-height:1.6;">变量由原卡 MVU 与 LINK 共享同一真源，原生状态栏不受影响。</div>`;
    }
    const on = (id, fn) => { const el = root.querySelector(`#${id}`); if (el) el.onclick = fn; };
    on('ll-mvu-refresh', () => { ui.selected = ''; rerender(); notify?.('变量结构已重新解析'); });
    on('ll-mvu-host', () => {
        const next = !Boolean(s.mvuHost?.enabled);
        if (next && !info.available) { notify?.('当前卡未检测到 MVU 变量'); return; }
        s.mvuHost = s.mvuHost || {};
        s.mvuHost.enabled = next;
        saveSettings();
        rerender();
        notify?.(next ? (info.canHost ? '变量托管已开启' : '已开启，但当前卡缺少合法写回接口，暂按只读运行') : '变量托管已关闭，原生 MVU 恢复');
    });
    on('ll-mvu-side', () => {
        const railEl = root.querySelector('#ll-mvu-rail');
        if (railEl) railEl.style.display = railEl.style.display === 'none' ? 'block' : 'none';
    });
    const searchEl = root.querySelector('#ll-mvu-search');
    if (searchEl) searchEl.oninput = (e) => { ui.search = e.target.value.trim(); rerender(); const el = root.querySelector('#ll-mvu-search'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } };
}
