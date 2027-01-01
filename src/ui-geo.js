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

let pickedPlaceId = '';
/** 位置卡跳转聚焦（L9）：优先按地点 ID 匹配，地点已删则按名称兜底，都不中不选中 */
export function focusGeoPlace(placeId, name = '') {
    const st = getChatState();
    const g = ensureGeo(st);
    const p = (placeId && g.places.find((x) => x.id === placeId))
        || (name && g.places.find((x) => normalizeName(x.name) === normalizeName(String(name).trim())))
        || null;
    pickedPlaceId = p ? p.id : '';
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

function shellModeOf(root) {
    // 按自身容器宽度分档（桌面窗口缩窄跟随降档）；详见 ui-size-class.appFormFactorOf
    return appFormFactorOf(root);
}

/** 示意地图：按坐标摆点；无坐标的地点均匀分布 */
function sketchSvg(places, currentId, pickedId) {
    const W = 400;
    const H = 300;
    const pts = places.map((p, i) => {
        if (Number.isFinite(p.x) && Number.isFinite(p.y)) return { p, x: p.x, y: p.y };
        const col = i % 3;
        const row = Math.floor(i / 3) % 3;
        return { p, x: 80 + col * 120, y: 70 + row * 80 };
    });
    const nodes = pts.map(({ p, x, y }) => {
        const isCur = p.id === currentId;
        const isPick = p.id === pickedId;
        const r = isCur ? 9 : 6;
        const fill = isCur ? 'var(--ll-acc)' : 'var(--ll-card)';
        const stroke = isCur || isPick ? 'var(--ll-acc)' : 'var(--ll-muted)';
        return `
            <g class="ll-geo-node" data-place="${escapeHtml(p.id)}" style="cursor:pointer;">
                <circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${isCur || isPick ? 2 : 1.5}"/>
                ${isCur ? `<circle cx="${x}" cy="${y}" r="3" fill="var(--ll-sub)"/>` : ''}
                <text x="${x}" y="${y + r + 13}" text-anchor="middle" font-size="10" fill="var(--ll-muted)">${escapeHtml(p.name)}</text>
            </g>
        `;
    }).join('');
    return `
        <svg class="ll-geo-sketch" viewBox="0 0 ${W} ${H}" role="img" aria-label="虚构城市示意图">
            <path d="M40 240 H360 M40 170 H360 M40 100 H360 M100 30 V270 M220 30 V270 M330 30 V270" stroke="var(--ll-border-soft)" stroke-width="1" fill="none"/>
            ${nodes || ''}
            ${pts.length ? '' : '<text x="200" y="150" text-anchor="middle" font-size="12" fill="var(--ll-muted)">暂无地点，从左侧或下方添加</text>'}
        </svg>
    `;
}

function placeRowHtml(p, currentId) {
    const isCur = p.id === currentId;
    return `
        <div class="ll-geo-row ${isCur ? 'is-cur' : ''}" data-place="${escapeHtml(p.id)}" data-act="pick" role="button" tabindex="0">
            <b>${escapeHtml(p.name)}</b>
            <span class="ll-geo-kind">${escapeHtml(placeKindLabel(p.kind))}${isCur ? ' · 当前' : ''}</span>
        </div>
    `;
}

function placeCardHtml(st, p, mode) {
    const g = ensureGeo(st);
    const ts = timelineSnapshot(st, 'ride_active') || timelineSnapshot(st, 'delivery_active');
    const acts = mode === 'phone'
        ? `<div class="ll-shell-acts">
             <button type="button" class="ll-btn-xs" data-act="here">设为当前位置</button>
             <button type="button" class="ll-btn-xs" data-act="edit">编辑</button>
             <button type="button" class="ll-btn-xs" data-act="del">删除</button>
           </div>`
        : `<div class="ll-shell-acts">
             <button type="button" class="ll-btn-xs" data-act="here">我在这里</button>
             <button type="button" class="ll-btn-xs" data-act="edit">编辑</button>
             <button type="button" class="ll-btn-xs" data-act="del">删除</button>
             <button type="button" class="ll-btn-xs" data-act="ride">打车去这</button>
             <button type="button" class="ll-btn-xs" data-act="share">发位置</button>
           </div>`;
    const recent = (g.history || []).filter((h) => h.placeId === p.id).slice(-3).reverse();
    return `
        <div class="ll-geo-card-name"><b>${escapeHtml(p.name)}</b><span class="ll-geo-kind">${escapeHtml(placeKindLabel(p.kind))}</span></div>
        ${p.note ? `<div class="ll-geo-note">${escapeHtml(p.note)}</div>` : ''}
        <div class="ll-geo-meta">到访 ${Number(p.visitCount) || 0} 次${p.lastVisitedAt ? ` · 最近 ${escapeHtml(p.lastVisitedAt)}` : ''}</div>
        ${acts}
        ${recent.length ? `<div class="ll-geo-hist">${recent.map((h) => `<div class="ll-geo-hist-row">${escapeHtml(h.arrivedAt)}${h.leftAt ? ` → ${escapeHtml(h.leftAt)}` : ' · 在此'}</div>`).join('')}</div>` : ''}
        ${ts && !ts.finished ? `<div class="ll-geo-meta">进行中：${escapeHtml(ts.label)} · ${escapeHtml(ts.cur?.label || '')}${ts.next ? `（下一步 ${escapeHtml(ts.next.label)}，总剩余约 ${ts.etaMin} 分钟）` : ''}</div>` : ''}
    `;
}

function openListSheet(root, rerender) {
    const st = getChatState();
    const g = ensureGeo(st);
    openFormDialog({
        title: '地点管理',
        submitText: '添加地点',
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
            if (p) { pickedPlaceId = p.id; notifyUi('地图', `已添加地点「${p.name}」`, 'map'); }
            rerender();
        },
    });
    void g;
}

export function renderMapApp(root) {
    const st = getChatState();
    const g = ensureGeo(st);
    const mode = shellModeOf(root);
    const cur = currentPlace(st);
    const picked = g.places.find((x) => x.id === pickedPlaceId) || cur || g.places[0] || null;
    if (picked) pickedPlaceId = picked.id;

    const listHtml = g.places.length
        ? g.places.map((p) => placeRowHtml(p, cur?.id || '')).join('')
        : '<div class="ll-shell-empty-sm">暂无地点，添加后可设定当前位置</div>';

    const cardHtml = picked
        ? placeCardHtml(st, picked, mode)
        : '<div class="ll-shell-empty-sm">选择地点后可设定位置、打车或发位置</div>';

    const addBtn = `<button type="button" class="ll-btn-xs" data-act="add">添加地点</button>`;
    const locked = isLocationLocked(st);
    const curBanner = `
        <div class="ll-geo-banner">
            <span class="ll-geo-banner-t">当前：${escapeHtml(geoLabel(st) || '未设定')}${locked ? '（已锁定，正文不覆盖）' : ''}</span>
            ${locked ? `<button type="button" class="ll-btn-xs" data-act="follow">跟随正文</button>` : ''}
            ${mode !== 'desktop' ? `<button type="button" class="ll-btn-xs" data-act="list">地点列表</button>` : ''}
            <button type="button" class="ll-btn-xs" data-act="import">从地址簿导入</button>
            ${addBtn}
        </div>
    `;

    root.innerHTML = `
        <div class="ll-shell-app ll-shell-map ll-shell-${mode}">
            <div class="ll-shell-head"><b>地图</b><span class="ll-shell-note">剧情模拟 · 虚构示意地图</span></div>
            <div class="ll-shell-body">
                <aside class="ll-shell-side">
                    <div class="ll-shell-side-t">地点列表</div>
                    ${listHtml}
                    ${addBtn}
                </aside>
                <main class="ll-shell-main">
                    ${curBanner}
                    ${sketchSvg(g.places, cur?.id || '', pickedPlaceId)}
                </main>
                <aside class="ll-shell-insp">
                    <div class="ll-shell-side-t">地点卡</div>
                    ${cardHtml}
                </aside>
            </div>
        </div>
    `;

    const rerender = () => renderMapApp(root);

    root.querySelectorAll('[data-place]').forEach((el) => {
        el.addEventListener('click', () => {
            const id = el.dataset.place || '';
            const act = el.dataset.act || '';
            if (act === 'pick' || !act) {
                pickedPlaceId = id;
                if (mode !== 'desktop') rerender();
                else rerender();
            }
        });
    });

    root.querySelectorAll('[data-act]').forEach((btn) => {
        const act = btn.dataset.act;
        if (act === 'add' || act === 'list') { btn.onclick = (e) => { e.stopPropagation(); openListSheet(root, rerender); }; return; }
        if (!act || ['pick'].includes(act)) return;
        btn.onclick = (e) => {
            e.stopPropagation();
            const st2 = getChatState();
            if (act === 'here' && pickedPlaceId) {
                if (setCurrentPlace(st2, pickedPlaceId, { source: 'manual' })) {
                    notifyUi('地图', `当前位置已设为「${geoLabel(st2) || '所选地点'}」（已锁定，点「跟随正文」解除）`, 'map');
                }
            } else if (act === 'follow') {
                unlockFollow(st2);
                notifyUi('地图', '位置已交还正文推进：正文提到的新位置会自动更新', 'map');
            } else if (act === 'import') {
                const addrs = getShopState().addresses || [];
                if (!addrs.length) { notifyUi('地图', '地址簿为空，先在淘宝闲鱼里添加地址', 'map'); return; }
                openAnchorMenu({
                    anchor: btn,
                    items: addrs.map((a) => ({ id: a.id, label: `${a.label}${a.isDefault ? '（默认）' : ''}` })),
                    onPick: (addrId) => {
                        const st3 = getChatState();
                        const p = importPlaceFromAddress(st3, addrId);
                        if (p) { notifyUi('地图', `已从地址簿导入「${p.name}」并与收货地址共用锚点`, 'map'); pickedPlaceId = p.id; }
                        rerender();
                    },
                });
                return;
            } else if (act === 'edit' && pickedPlaceId) {
                const p = ensureGeo(st2).places.find((x) => x.id === pickedPlaceId);
                if (!p) return;
                openFormDialog({
                    title: '编辑地点',
                    submitText: '保存',
                    fields: [
                        { name: 'name', label: '地点名称', type: 'text', value: p.name },
                        { name: 'kind', label: '类型', type: 'select', options: [
                            { value: 'home', label: '家' }, { value: 'company', label: '公司' },
                            { value: 'school', label: '学校' }, { value: 'regular', label: '常去' },
                            { value: 'poi', label: '地点' },
                        ] },
                        { name: 'note', label: '备注', type: 'text', value: p.note || '' },
                    ],
                    onSubmit: (vals) => {
                        upsertPlace(st2, { name: vals.name, kind: vals.kind, note: vals.note, placeId: p.id });
                        notifyUi('地图', `已更新「${vals.name}」`, 'map');
                        rerender();
                    },
                });
            } else if (act === 'del' && pickedPlaceId) {
                const p = ensureGeo(st2).places.find((x) => x.id === pickedPlaceId);
                removePlace(st2, pickedPlaceId);
                pickedPlaceId = '';
                notifyUi('地图', `已删除「${p?.name || '地点'}」`, 'map');
                rerender();
            } else if (act === 'ride' && pickedPlaceId) {
                openQuickRideDialog(st2, pickedPlaceId, { rerender });
                return;
            } else if (act === 'share' && pickedPlaceId) {
                const p = ensureGeo(st2).places.find((x) => x.id === pickedPlaceId);
                if (p) { sharePlaceDialog(st2, p, rerender); return; }
            }
            rerender();
        };
    });
}
