/**
 * ST-LifeLink · 地图 App 真身（L6 / D33 最简地点卡）
 * 接管 ui-geo-shells.js 中 renderMapShellApp 的主体区；打车/外卖壳暂不动（L7/L8 接入）。
 * 数据全部来自 geo-engine（chatState.geo 惰初始化），手动操作直接落库；
 * 正文抽 geo 与派生动作闸门待 L5 同步层落地后接入。
 * 三端：桌面三栏 / 平板两栏（右栏并入弹层）/ 手机单栏（列表经按钮弹层）。
 */

import { escapeHtml, normalizeName } from './utils.js';
import { getChatState } from './storage.js';
import { notifyUi } from './sync-gate.js';
import { openFormDialog } from './ui-dialog.js';
import { openAnchorMenu } from './ui-controls.js';
import { openQuickRideDialog } from './ui-ride.js';
import {
    ensureGeo, upsertPlace, removePlace, setCurrentPlace, currentPlace,
    placeKindLabel, geoLabel, timelineSnapshot, isLocationLocked, unlockFollow,
    importPlaceFromAddress,
} from './geo-engine.js';
import { getShopState } from './commerce-store.js';
import { appFormFactorOf } from './ui-size-class.js';
import { higTier, higToolbar, higSearch, higBtn, higRailBtn, higEmpty, openHigMenu, attachHigContextMenu, attachHigDividers } from './ui-hig-kit.js';
import { cnIcon, installShopMapStyles } from './ui-shopmap-kit.js';
import { saveChatState, recordPendingStoryEvent, registerSessionResetHook } from './storage.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { bindSoftConfirm } from './utils.js';

let pickedPlaceId = '';

/* ==================== Apple HIG 三端重构：地图 ==================== */


const MAP_W = 400;
const MAP_H = 300;
const CATS = [
    { id: 'all', label: '全部地点', icon: 'map' },
    { id: 'home', label: '家与工作', icon: 'house' },
    { id: 'food', label: '餐饮', icon: 'bag' },
    { id: 'transport', label: '交通', icon: 'cart' },
    { id: 'regular', label: '常去', icon: 'star' },
];

const mapUi = {
    search: '', cat: 'all', style: 'sketch',
    view: { x: 0, y: 0, w: MAP_W, h: MAP_H },
    popover: false, routeTo: '', sideHidden: false,
};
registerSessionResetHook(() => {
    mapUi.search = ''; mapUi.cat = 'all'; mapUi.style = 'sketch';
    mapUi.view = { x: 0, y: 0, w: MAP_W, h: MAP_H };
    mapUi.popover = false; mapUi.routeTo = ''; mapUi.sideHidden = false;
});

export function focusGeoPlace(placeId, name = '') {
    const st = getChatState();
    const g = ensureGeo(st);
    const p = (placeId && g.places.find((x) => x.id === placeId))
        || (name && g.places.find((x) => normalizeName(x.name) === normalizeName(String(name).trim())))
        || null;
    pickedPlaceId = p ? p.id : '';
    mapUi.popover = Boolean(p);
    return Boolean(p);
}

/** 发位置（L9）：选微信好友发送位置卡，消息走微信统一发送链（含送达判定与 AI 回复） */
export function sharePlaceDialog(st, p, rerender, peerNorm = '') {
    const friends = (st.contacts || []).filter((c) => c && c.norm && c.status !== 'blocked' && !c.social?.mine?.blocked);
    if (!friends.length) { notifyUi('地图', '通讯录里还没有可发送的好友，先在微信加好友', 'map'); return; }
    const preselect = friends.find((c) => c.norm === peerNorm)?.norm || friends[0].norm;
    openFormDialog({
        title: `发位置 · ${p.name}`,
        submitText: '发送',
        fields: [
            { name: 'peer', label: '发给谁', type: 'select', value: preselect, options: friends.map((c) => ({ value: c.norm, label: c.name })) },
            { name: 'note', label: '附言', type: 'text', placeholder: '可选，如：下班来这吃饭' },
        ],
        onSubmit: async (vals) => {
            const { submitWeChatUserMessage } = await import('./ui-wechat.js'); // 动态引入避免与 ui-wechat 形成静态循环
            const peerName = friends.find((c) => c.norm === vals.peer)?.name || '好友';
            const res = submitWeChatUserMessage({
                peerNorm: vals.peer, kind: 'location',
                loc: { placeId: p.id, name: p.name, note: String(vals.note || '').slice(0, 80) },
                summary: `分享了位置「${p.name}」`,
            });
            notifyUi('地图', res ? `位置「${p.name}」已发给${peerName}` : '发送失败：联系人不存在', res ? 'map' : 'error');
            rerender();
        },
    });
}

function catOf(p) {
    const text = `${p.name || ''} ${p.note || ''} ${placeKindLabel(p.kind) || ''}`;
    if (/咖啡|餐|饭|茶|食|店|夜市|奶茶|酒吧/.test(text)) return 'food';
    if (/站|地铁|机场|码头|打车|交通|公交/.test(text)) return 'transport';
    if (['home', 'company', 'work', 'school'].includes(p.kind)) return 'home';
    return 'regular';
}

function placeXY(p, i) {
    const x = Number.isFinite(p.x) ? p.x : 70 + (i % 4) * 86;
    const y = Number.isFinite(p.y) ? p.y : 60 + (Math.floor(i / 4) % 3) * 80;
    return { x, y };
}

/** 按当前剧情、角色关系与所在位置生成 3–8 个虚构城市地点，落在地图上并与打车 / 日历联动 */
export function aiGenerateNearbyPlaces(st, rerender, notify) {
    const g = ensureGeo(st);
    const cur = currentPlace(st);
    const chars = (st.contacts || []).filter((c) => c && c.status === 'friend').slice(0, 3).map((c) => c.name);
    const who = chars.length ? chars.join('、') : '熟人';
    const at = cur?.name || '当前街区';
    const templates = [
        { name: `${at}咖啡馆`, kind: 'regular', note: `和${who}常去的角落` },
        { name: '梧桐路地铁站', kind: 'poi', note: '通勤与打车集散点' },
        { name: '深夜食堂', kind: 'regular', note: '加班后的热汤面' },
        { name: '城市图书馆', kind: 'school', note: '安静看书与碰面' },
        { name: '中央医院', kind: 'poi', note: '急诊与体检' },
        { name: '旧书市集', kind: 'poi', note: '周末淘书与散步' },
        { name: '江边步道', kind: 'regular', note: '夜里吹风的好去处' },
    ];
    const count = 3 + Math.floor(Math.random() * 4); // 3–6 个，落在 3–8 区间
    let added = 0;
    const start = g.places.length;
    for (const t of templates.slice(0, count)) {
        if (g.places.some((p) => p.name === t.name)) continue;
        const idx = start + added;
        const p = upsertPlace(st, { name: t.name, kind: t.kind, note: t.note, x: 70 + (idx % 4) * 86, y: 60 + (Math.floor(idx / 4) % 3) * 80 });
        if (p) added++;
    }
    if (!added) { notify?.('附近地点已齐全，可调整关键词或手动添加'); return added; }
    recordPendingStoryEvent(`用户根据当前剧情与位置补记了附近地点：${g.places.slice(-added).map((p) => p.name).join('、')}`, { type: 'geo', tier: 'ambient', chatId: '' });
    saveChatState(); syncPromptInjectionToST();
    notify?.(`已生成 ${added} 个附近地点`);
    rerender();
    return added;
}

function openListSheet(root, rerender) {
    const st = getChatState();
    const g = ensureGeo(st);
    openFormDialog({
        title: '添加地点',
        submitText: '添加',
        fields: [
            { name: 'name', label: '地点名称', type: 'text', placeholder: '如：梧桐路公寓' },
            { name: 'kind', label: '类型', type: 'select', options: [
                { value: 'home', label: '家' }, { value: 'work', label: '工作' },
                { value: 'regular', label: '常去' }, { value: 'poi', label: '地点' },
            ] },
            { name: 'note', label: '备注', type: 'text', placeholder: '可选' },
        ],
        onSubmit: (vals) => {
            const p = upsertPlace(st, { name: vals.name, kind: vals.kind, note: vals.note });
            if (p) { pickedPlaceId = p.id; mapUi.popover = true; notifyUi('地图', `已添加地点「${p.name}」`, 'map'); }
            rerender();
        },
    });
    void g; void root;
}

function mapCanvas(places, curId, pickedId, ui) {
    const pts = places.map((p, i) => ({ p, ...placeXY(p, i) }));
    const curPt = pts.find((x) => x.p.id === curId);
    const pickPt = pts.find((x) => x.p.id === pickedId);
    const route = (curPt && pickPt && curPt.p.id !== pickPt.p.id)
        ? `<path d="M${curPt.x} ${curPt.y} Q${(curPt.x + pickPt.x) / 2} ${Math.min(curPt.y, pickPt.y) - 30} ${pickPt.x} ${pickPt.y}" stroke="var(--ll-acc)" stroke-width="2" stroke-dasharray="6 5" fill="none" opacity="0.85"/>` : '';
    const roads = ui.style === 'sketch'
        ? '<path d="M40 240 H360 M40 170 H360 M40 100 H360 M100 30 V270 M220 30 V270 M330 30 V270" stroke="var(--ll-border-soft)" stroke-width="1" fill="none"/>'
        : '<path d="M0 150 Q100 120 200 150 T400 150 M200 0 Q180 120 200 300 M60 30 L340 270" stroke="var(--ll-border-soft)" stroke-width="1.2" fill="none"/>';
    const nodes = pts.map(({ p, x, y }) => {
        const isCur = p.id === curId;
        const isPick = p.id === pickedId;
        const r = isCur || isPick ? 9 : 6;
        const fill = isCur ? 'var(--ll-acc)' : isPick ? 'var(--ll-acc-soft)' : 'var(--ll-card)';
        const stroke = isCur || isPick ? 'var(--ll-acc)' : 'var(--ll-muted)';
        return `<g class="ll-cn-pin" data-pid="${escapeHtml(p.id)}" role="button" aria-label="${escapeHtml(p.name)}">
            <circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${isCur || isPick ? 2.5 : 1.5}"/>
            ${isCur ? `<circle cx="${x}" cy="${y}" r="3" fill="var(--ll-card)"/>` : ''}
            <text x="${x}" y="${y + r + 13}" text-anchor="middle" font-size="10" fill="var(--ll-fg)" style="paint-order:stroke;stroke:var(--ll-card);stroke-width:3px">${escapeHtml(p.name)}</text>
        </g>`;
    }).join('');
    const v = ui.view;
    return `<svg class="ll-cn-map-svg" viewBox="${v.x} ${v.y} ${v.w} ${v.h}" role="img" aria-label="虚构城市示意地图" preserveAspectRatio="xMidYMid slice">${roads}${route}${nodes}</svg>`;
}

function popoverHtml(st, p, isPhone) {
    const g = ensureGeo(st);
    const locked = isLocationLocked(st);
    const isCur = currentPlace(st)?.id === p.id;
    const recent = (g.history || []).filter((h) => h.placeId === p.id).slice(-2).reverse();
    return `<div class="ll-cn-popover" id="ll-cn-popover" ${isPhone ? 'style="left:10px;right:10px;bottom:10px;top:auto;width:auto;"' : ''}>
        <div class="ll-cn-popover-head"><b>${escapeHtml(p.name)}</b><button type="button" class="ll-hig-btn" id="ll-cn-pop-close" title="关闭">${cnIcon('xmark', 14)}</button></div>
        <p style="margin:0;font-size:11.5px;color:var(--ll-muted)">${escapeHtml(placeKindLabel(p.kind))}${p.note ? ' · ' + escapeHtml(p.note) : ''}${isCur ? ' · 当前位置' : ''}${locked && isCur ? '（已锁定）' : ''}</p>
        ${recent.length ? `<p style="margin:0;font-size:11px;color:var(--ll-muted)">到访 ${Number(p.visitCount) || 0} 次 · 最近 ${escapeHtml(recent[0].arrivedAt || '')}</p>` : ''}
        <div class="ll-cn-popover-acts">
            <button type="button" class="ll-btn-xs ll-btn-pri" data-act="here">设为当前位置</button>
            <button type="button" class="ll-btn-xs" data-act="route">导航</button>
            <button type="button" class="ll-btn-xs" data-act="ride">打车</button>
            <button type="button" class="ll-btn-xs" data-act="cal">加入日历</button>
            <button type="button" class="ll-btn-xs" data-act="share">发位置</button>
            <button type="button" class="ll-btn-xs" data-act="edit">编辑</button>
        </div>
    </div>`;
}

export function renderMapApp(root) {
    installShopMapStyles();
    const st = getChatState();
    const g = ensureGeo(st);
    const tier = higTier(root);
    const isPhone = tier === 'phone';
    const isTablet = tier === 'tablet';
    const cur = currentPlace(st);
    const picked = g.places.find((x) => x.id === pickedPlaceId) || null;
    const locked = isLocationLocked(st);
    const q = mapUi.search.trim().toLowerCase();
    const filtered = g.places.filter((p) => {
        if (mapUi.cat !== 'all' && catOf(p) !== mapUi.cat) return false;
        if (!q) return true;
        return `${p.name || ''} ${p.note || ''}`.toLowerCase().includes(q);
    });
    const rerender = () => renderMapApp(root);
    const searchId = 'll-cn-map-search';
    const doAdd = () => openListSheet(root, rerender);

    const toolbar = isPhone
        ? `<header class="ll-hig-navbar">
            <div class="ll-hig-nav-left"><button type="button" class="ll-hig-btn" id="ll-cn-map-searchbtn" title="搜索与分类">${cnIcon('magnifyingglass', 16)}</button></div>
            <div class="ll-hig-nav-title">地图</div>
            <div class="ll-hig-nav-right">${higBtn('ll-cn-tb-add', 'plus', '添加地点')}${higBtn('ll-cn-tb-more', 'ellipsis', '更多')}</div>
        </header>`
        : higToolbar({
            title: tier === 'desktop' ? '地图' : '',
            subtitle: tier === 'desktop' ? `当前：${geoLabel(st) || '未设定'}${locked ? ' · 已锁定' : ''}` : '',
            leading: `${tier === 'desktop' ? `<button type="button" class="ll-hig-btn" id="ll-cn-tb-side" title="显示或收起侧栏">${cnIcon('sidebarLeft', 16)}</button>` : ''}${higSearch(searchId, '搜索地点', mapUi.search)}${higBtn('ll-cn-tb-style', 'map', '地图样式')}`,
            trailing: `${higBtn('ll-cn-tb-zoomout', 'xmark', '缩小')}${higBtn('ll-cn-tb-zoomin', 'plus', '放大')}${higBtn('ll-cn-tb-reset', 'arrowClockwise', '复位视角')}${higBtn('ll-cn-tb-add', 'plus', '添加地点')}${higBtn('ll-cn-tb-more', 'ellipsis', '更多')}`,
        });

    root.innerHTML = `
        <div class="ll-hig-app ll-cn-app ll-cn-map" data-hig="${tier}">
            ${toolbar}
            <div class="ll-cn-body">
                ${!isPhone ? `<aside class="ll-hig-rail ll-cn-sidebar" id="ll-cn-sidebar"${mapUi.sideHidden ? ' style="display:none"' : ''}>
                    ${CATS.map((c) => higRailBtn(`ll-cn-mcat-${c.id}`, c.icon, c.label, { active: mapUi.cat === c.id })).join('')}
                    <div class="ll-cn-side-foot"><div class="ll-cn-bal" id="ll-cn-follow"><span>位置来源</span><b>${locked ? '手动锁定' : '跟随正文'}</b></div></div>
                </aside><div class="ll-hig-divider" data-resize="rail"${mapUi.sideHidden ? ' style="display:none"' : ''}></div>` : ''}
                <main class="ll-hig-detail ll-cn-main" style="padding:0;">
                    ${!isPhone ? `<div class="ll-cn-subbar"><b>${escapeHtml(CATS.find((c) => c.id === mapUi.cat)?.label || '全部地点')}</b><span class="ll-cn-spacer"></span><small style="color:var(--ll-muted)">剧情模拟 · 虚构示意地图</small></div>` : ''}
                    <div class="ll-cn-map-wrap" id="ll-cn-map-wrap">
                        ${mapCanvas(g.places, cur?.id || '', picked?.id || '', mapUi)}
                        <div class="ll-cn-map-tools">
                            <button type="button" id="ll-cn-zoom-in" title="放大">${cnIcon('plus', 15)}</button>
                            <button type="button" id="ll-cn-zoom-out" title="缩小">${cnIcon('xmark', 15)}</button>
                            <button type="button" id="ll-cn-zoom-reset" title="复位">${cnIcon('arrowClockwise', 15)}</button>
                        </div>
                        <div class="ll-cn-map-loc">${escapeHtml(geoLabel(st) || '未设定当前位置')}</div>
                        ${picked && mapUi.popover ? popoverHtml(st, picked, isPhone) : ''}
                        ${!g.places.length ? `<div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);text-align:center;z-index:2;">${higEmpty('暂无地点，点击工具栏添加或让 AI 生成附近地点', '地图画布始终可用')}<button type="button" class="ll-btn-xs ll-btn-pri" id="ll-cn-map-gen" style="margin-top:8px">AI 生成附近地点</button></div>` : ''}
                    </div>
                </main>
            </div>
        </div>
    `;

    const on = (sel, fn) => { const el = root.querySelector(sel); if (el) el.onclick = fn; };
    on('#ll-cn-tb-side', () => {
        mapUi.sideHidden = !mapUi.sideHidden;
        const sb = root.querySelector('#ll-cn-sidebar');
        const dv = root.querySelector('.ll-hig-divider[data-resize="rail"]');
        if (sb) sb.style.display = mapUi.sideHidden ? 'none' : '';
        if (dv) dv.style.display = mapUi.sideHidden ? 'none' : '';
    });
    on('#ll-cn-tb-add', doAdd);
    on('#ll-cn-tb-style', () => { mapUi.style = mapUi.style === 'sketch' ? 'organic' : 'sketch'; rerender(); });
    const zoom = (k) => {
        const v = mapUi.view;
        const nw = Math.max(140, Math.min(900, v.w * k));
        const nh = nw * (MAP_H / MAP_W);
        v.x += (v.w - nw) / 2; v.y += (v.h - nh) / 2;
        v.w = nw; v.h = nh;
        rerender();
    };
    on('#ll-cn-tb-zoomin', () => zoom(0.8));
    on('#ll-cn-zoom-in', () => zoom(0.8));
    on('#ll-cn-tb-zoomout', () => zoom(1.25));
    on('#ll-cn-zoom-out', () => zoom(1.25));
    on('#ll-cn-tb-reset', () => { mapUi.view = { x: 0, y: 0, w: MAP_W, h: MAP_H }; rerender(); });
    on('#ll-cn-zoom-reset', () => { mapUi.view = { x: 0, y: 0, w: MAP_W, h: MAP_H }; rerender(); });
    on('#ll-cn-map-gen', () => aiGenerateNearbyPlaces(st, rerender, notifyUi.bind(null, '地图')));
    on('#ll-cn-follow', () => {
        if (locked) { unlockFollow(st); notifyUi('地图', '位置已交还正文推进', 'map'); }
        else { if (cur) setCurrentPlace(st, cur.id, { source: 'manual' }); notifyUi('地图', '已手动锁定当前位置', 'map'); }
        rerender();
    });
    root.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => { mapUi.cat = b.dataset.nav.replace('ll-cn-mcat-', ''); rerender(); }; });
    root.querySelectorAll('[data-nav]').forEach((b) => { if (isPhone) b.onclick = null; });
    const sEl = root.querySelector(`#${searchId}`);
    if (sEl) sEl.oninput = () => { mapUi.search = sEl.value; rerender(); const again = root.querySelector(`#${searchId}`); if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); } };
    on('#ll-cn-map-searchbtn', () => openFormDialog({
        title: '搜索地点', submitText: '搜索',
        fields: [
            { name: 'q', label: '关键词', value: mapUi.search },
            { name: 'cat', label: '分类', type: 'select', value: mapUi.cat, options: CATS.map((c) => ({ value: c.id, label: c.label })) },
        ],
        onSubmit: (vals) => { mapUi.search = String(vals.q || ''); mapUi.cat = vals.cat; rerender(); },
    }));
    on('#ll-cn-tb-more', (e) => openHigMenu({
        x: e.clientX, y: e.clientY,
        items: [
            { id: 'add', label: '添加地点', icon: 'plus' },
            { id: 'ai', label: '让 AI 生成附近地点', icon: 'sparkle' },
            { id: 'import', label: '从地址簿导入', icon: 'pin' },
            { id: 'follow', label: locked ? '跟随正文' : '锁定当前位置', icon: 'arrowClockwise' },
        ],
        onPick: (id) => {
            if (id === 'add') doAdd();
            if (id === 'ai') aiGenerateNearbyPlaces(st, rerender, notifyUi.bind(null, '地图'));
            if (id === 'import') {
                const addrs = getShopState().addresses || [];
                if (!addrs.length) { notifyUi('地图', '地址簿为空，先在淘宝闲鱼里添加地址', 'map'); return; }
                openAnchorMenu({ anchor: root.querySelector('#ll-cn-tb-more'), items: addrs.map((a) => ({ id: a.id, label: `${a.label}${a.isDefault ? '（默认）' : ''}` })), onPick: (addrId) => { const p = importPlaceFromAddress(st, addrId); if (p) { pickedPlaceId = p.id; mapUi.popover = true; notifyUi('地图', `已从地址簿导入「${p.name}」`, 'map'); } rerender(); } });
            }
            if (id === 'follow') {
                if (locked) { unlockFollow(st); notifyUi('地图', '位置已交还正文推进', 'map'); }
                else { if (cur) setCurrentPlace(st, cur.id, { source: 'manual' }); notifyUi('地图', '已锁定当前位置', 'map'); }
                rerender();
            }
        },
    }));

    // 侧栏列表选中态（系统语义 .ll-hig-row.is-on）
    const sideList = document.createElement('div');
    sideList.className = 'll-cn-map-list';
    sideList.style.cssText = 'flex:1 1 auto;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:2px;';
    if (!filtered.length) sideList.innerHTML = higEmpty('暂无匹配地点', '可添加或让 AI 生成附近地点');
    filtered.forEach((p) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `ll-hig-row${picked?.id === p.id ? ' is-on' : ''}`;
        row.dataset.pid = p.id;
        row.innerHTML = `<span class="ll-hig-row-main"><span class="ll-hig-row-title">${escapeHtml(p.name)}</span><span class="ll-hig-row-sub">${escapeHtml(placeKindLabel(p.kind))}${cur?.id === p.id ? ' · 当前位置' : ''}</span></span>`;
        row.onclick = () => { pickedPlaceId = p.id; mapUi.popover = true; rerender(); };
        attachHigContextMenu(row, [
            { id: 'route', label: '导航' }, { id: 'ride', label: '打车去这' },
            { id: 'cal', label: '加入日历' }, { id: 'share', label: '发位置' },
            { id: 'ai', label: '让 AI 生成附近地点', icon: 'sparkle' },
        ], (act) => handlePlaceAct(act, p, st, rerender));
        sideList.appendChild(row);
    });
    root.querySelector('#ll-cn-sidebar')?.insertBefore(sideList, root.querySelector('.ll-cn-side-foot'));

    // SVG 缩放平移 + pin 选中 / 双击 / 右键 / 点空白取消
    const svg = root.querySelector('.ll-cn-map-svg');
    if (svg) {
        let drag = null;
        svg.addEventListener('pointerdown', (e) => {
            if (e.target.closest('.ll-cn-pin')) return;
            drag = { x: e.clientX, y: e.clientY, vx: mapUi.view.x, vy: mapUi.view.y };
            svg.classList.add('is-panning');
        });
        const onMove = (e) => {
            if (!drag) return;
            const r = svg.getBoundingClientRect();
            const dx = (e.clientX - drag.x) * (mapUi.view.w / Math.max(1, r.width));
            const dy = (e.clientY - drag.y) * (mapUi.view.h / Math.max(1, r.height));
            mapUi.view.x = drag.vx - dx; mapUi.view.y = drag.vy - dy;
            svg.setAttribute('viewBox', `${mapUi.view.x} ${mapUi.view.y} ${mapUi.view.w} ${mapUi.view.h}`);
        };
        const onUp = () => { drag = null; svg.classList.remove('is-panning'); };
        window.addEventListener('pointermove', onMove, { once: false });
        window.addEventListener('pointerup', onUp, { once: false });
        svg.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.deltaY > 0 ? 1.12 : 0.89); }, { passive: false });
        svg.addEventListener('click', (e) => {
            if (e.target.closest('.ll-cn-pin')) return;
            pickedPlaceId = ''; mapUi.popover = false; rerender();
        });
        root.querySelectorAll('.ll-cn-pin').forEach((pin) => {
            const p = g.places.find((x) => x.id === pin.dataset.pid);
            if (!p) return;
            pin.addEventListener('click', (e) => { e.stopPropagation(); pickedPlaceId = p.id; mapUi.popover = true; rerender(); });
            pin.addEventListener('dblclick', (e) => { e.stopPropagation(); pickedPlaceId = p.id; mapUi.popover = true; rerender(); });
            attachHigContextMenu(pin, () => [
                { id: 'route', label: '导航到这里' }, { id: 'ride', label: '打车去这' },
                { id: 'cal', label: '加入日历' }, { id: 'share', label: '发位置给好友' },
                { id: 'ai', label: '让 AI 生成附近地点', icon: 'sparkle' },
                { id: 'del', label: '删除地点', icon: 'trash', danger: true },
            ], (act) => handlePlaceAct(act, p, st, rerender));
        });
    }

    on('#ll-cn-pop-close', () => { mapUi.popover = false; rerender(); });
    root.querySelectorAll('#ll-cn-popover [data-act]').forEach((b) => {
        b.onclick = () => { if (picked) handlePlaceAct(b.dataset.act, picked, st, rerender); };
    });
    attachHigDividers(root.querySelector('.ll-cn-app'), { listMin: 180, listMax: 280, inspMin: 260, inspMax: 400 });
}

function handlePlaceAct(act, p, st, rerender) {
    const chatId = '';
    if (act === 'here' && p) {
        if (setCurrentPlace(st, p.id, { source: 'manual' })) notifyUi('地图', `当前位置已设为「${geoLabel(st) || p.name}」（已锁定，点「跟随正文」解除）`, 'map');
    } else if (act === 'route' && p) {
        mapUi.routeTo = p.id; mapUi.popover = true;
        notifyUi('地图', `已规划到「${p.name}」的示意路线`, 'map');
    } else if (act === 'ride' && p) {
        openQuickRideDialog(st, p.id, { rerender });
        return;
    } else if (act === 'cal' && p) {
        import('./ui-calendar.js').then((m) => m.addCrossModuleEvent({
            title: `赴约 · ${p.name}`, date: st.worldTime.date, time: st.worldTime.time,
            placeId: p.id, placeName: p.name, source: 'map',
        })).then(() => { notifyUi('地图', `已加入日历「赴约 · ${p.name}」`, 'map'); rerender(); })
          .catch(() => notifyUi('地图', '加入日历失败', 'error'));
        return;
    } else if (act === 'share' && p) {
        sharePlaceDialog(st, p, rerender);
        return;
    } else if (act === 'edit' && p) {
        openFormDialog({
            title: '编辑地点', submitText: '保存',
            fields: [
                { name: 'name', label: '地点名称', type: 'text', value: p.name },
                { name: 'kind', label: '类型', type: 'select', value: p.kind, options: [
                    { value: 'home', label: '家' }, { value: 'company', label: '公司' },
                    { value: 'school', label: '学校' }, { value: 'regular', label: '常去' },
                    { value: 'poi', label: '地点' },
                ] },
                { name: 'note', label: '备注', type: 'text', value: p.note || '' },
            ],
            onSubmit: (vals) => { upsertPlace(st, { name: vals.name, kind: vals.kind, note: vals.note, placeId: p.id }); notifyUi('地图', `已更新「${vals.name}」`, 'map'); rerender(); },
        });
        return;
    } else if (act === 'del' && p) {
        removePlace(st, p.id); pickedPlaceId = ''; mapUi.popover = false;
        notifyUi('地图', `已删除「${p.name}」`, 'map');
    } else if (act === 'ai') {
        aiGenerateNearbyPlaces(st, rerender, notifyUi.bind(null, '地图'));
        return;
    }
    void chatId; void bindSoftConfirm;
    rerender();
}
