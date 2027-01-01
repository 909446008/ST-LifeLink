/**
 * ST-LifeLink · 真实 QQ 好友资料卡
 * 头像 / 在线状态 / 火花 / 好友分组 / 发消息 / 戳一戳 / 拉黑 / 删除，操作按 QQ 平台独立生效
 * 好感与关系事实取自人物层（与微信共享），好友与拉黑状态只取 QQ 平台。
 */
import { escapeHtml, getActiveChatId } from './utils.js';
import { getChatState, saveChatState, recordPendingStoryEvent } from './storage.js';
import { getBridgeCharacterAvatars } from './bridge-client.js';
import { mountAvatarEl } from './ui-wechat-parts.js';
import { visibleCharPresence } from './qq-presence.js';
import { computeQqSpark, QQ_SPARK_LABEL } from './qq-spark.js';
import { getQqFriendGroup, setQqFriendGroup, listQqFriendGroups } from './qq-members.js';
import { blockContact, unblockContact, deleteContact, getSocialState } from './social-relations.js';
import { syncPromptInjectionToST } from './story-sync.js';

const STYLE_ID = 'll-qq-profile-style';
const LAYER_ID = 'll-qq-profile-layer';

function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = `
#${LAYER_ID} { position:fixed; inset:0; z-index:100086; display:flex; align-items:center; justify-content:center; background:rgba(6,8,15,0.34); }
#${LAYER_ID} .ll-qp-card { width:min(380px, calc(100vw - 28px)); max-height:min(82dvh, 640px); overflow:auto; border:1px solid var(--ll-border, #303648); border-radius:18px; background:var(--ll-panel, #1b1e2b); color:var(--ll-fg, #edf0f8); padding:16px; display:flex; flex-direction:column; gap:10px; }
#${LAYER_ID} .ll-qp-top { display:flex; gap:12px; align-items:center; }
#${LAYER_ID} .ll-qp-top .ll-av { width:56px; height:56px; flex:0 0 auto; }
#${LAYER_ID} .ll-qp-name { font-size:16px; font-weight:700; }
#${LAYER_ID} .ll-qp-sub { font-size:11.5px; color:var(--ll-muted, #93a0b8); margin-top:3px; }
#${LAYER_ID} .ll-qp-meta { display:flex; flex-wrap:wrap; gap:6px; font-size:11px; color:var(--ll-muted, #93a0b8); }
#${LAYER_ID} .ll-qp-chip { padding:2px 8px; border-radius:999px; background:var(--ll-sub, rgba(127,127,127,0.14)); }
#${LAYER_ID} .ll-qp-row { display:flex; align-items:center; gap:8px; font-size:12px; }
#${LAYER_ID} .ll-qp-row .ll-select { flex:1 1 auto; min-width:0; }
#${LAYER_ID} #ll-qp-newgroup { flex:0 0 auto; white-space:nowrap; }
#${LAYER_ID} .ll-qp-acts { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-top:4px; }
#${LAYER_ID} .ll-qp-acts button { min-height:40px; }
#${LAYER_ID} .ll-qp-close { margin-left:auto; border:none; background:transparent; color:var(--ll-muted); font-size:18px; cursor:pointer; }
@media (pointer: coarse) { #${LAYER_ID} .ll-qp-acts button { min-height:44px; } }
`;
    document.body.appendChild(st);
}

export function openQqProfileCard(c, { rerender = () => {}, notify = () => {}, onChat = null, onPoke = null } = {}) {
    if (!c) return;
    ensureStyle();
    document.getElementById(LAYER_ID)?.remove();
    const chatId = getActiveChatId();
    const st = getChatState(chatId);
    const snap = getSocialState(c.norm || c.name, chatId, 'qq');
    const sq = snap?.social || {};
    const blocked = Boolean(sq.mine?.blocked);
    const friend = c.status === 'friend' && !sq.mine?.deleted && !blocked;
    const vis = visibleCharPresence(c);
    const spark = computeQqSpark(st, c.norm || c.name);
    const groups = listQqFriendGroups(st);
    const curGroup = getQqFriendGroup(c);
    const layer = document.createElement('div');
    layer.id = LAYER_ID;
    layer.innerHTML = `
        <div class="ll-qp-card" role="dialog" aria-label="${escapeHtml(c.name)}的资料">
            <div class="ll-qp-top">
                <span class="ll-av"></span>
                <div style="min-width:0;flex:1;">
                    <div class="ll-qp-name">${escapeHtml(c.name)}</div>
                    <div class="ll-qp-sub">${escapeHtml(vis.label)}${vis.customText ? ' · ' + escapeHtml(vis.customText) : ''} · ${blocked ? '已拉黑' : (friend ? 'QQ 好友' : '非好友')}</div>
                </div>
                <button type="button" class="ll-qp-close" data-a="close" aria-label="关闭">×</button>
            </div>
            <div class="ll-qp-meta">
                <span class="ll-qp-chip">好感 ${c.affection ?? 50}（微信 / QQ 共享）</span>
                ${c.relation ? `<span class="ll-qp-chip">${escapeHtml(c.relation)}</span>` : ''}
                ${spark.level !== 'off' ? `<span class="ll-qp-chip">${QQ_SPARK_LABEL[spark.level]} · 连续 ${spark.days} 天</span>` : ''}
            </div>
            <div class="ll-qp-row"><span>好友分组</span><select class="ll-select" id="ll-qp-group">${groups.map((g) => `<option value="${escapeHtml(g)}"${g === curGroup ? ' selected' : ''}>${escapeHtml(g)}</option>`).join('')}</select><button type="button" class="ll-btn-xs" id="ll-qp-newgroup">新建</button></div>
            <div class="ll-qp-acts">
                ${friend ? '<button type="button" class="ll-btn-xs ll-btn-pri" data-a="chat">发消息</button><button type="button" class="ll-btn-xs" data-a="poke">戳一戳</button>' : ''}
                <button type="button" class="ll-btn-xs" data-a="block">${blocked ? '解除拉黑' : '拉黑'}</button>
                <button type="button" class="ll-btn-xs ll-btn-danger" data-a="del">删除好友</button>
            </div>
        </div>
    `;
    document.body.appendChild(layer);
    const close = () => { layer.remove(); document.removeEventListener('keydown', onKey); rerender(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    layer.addEventListener('click', (e) => { if (e.target === layer) close(); });
    layer.querySelector('[data-a="close"]').onclick = close;
    mountAvatarEl(layer.querySelector('.ll-av'), c.avatarRef || getBridgeCharacterAvatars(c.name).mainRef, c.name);
    layer.querySelector('#ll-qp-group').onchange = (e) => {
        setQqFriendGroup(c, e.target.value);
        notify(`已将 ${c.name} 移入「${e.target.value}」`);
    };
    layer.querySelector('#ll-qp-newgroup').onclick = async () => {
        const { openFormDialog } = await import('./ui-dialog.js');
        const res = await openFormDialog({ title: '新建好友分组', fields: [{ name: 'name', label: '分组名', required: true }], submitText: '创建' });
        if (!res?.name) return;
        const clean = String(res.name).trim().slice(0, 16);
        setQqFriendGroup(c, clean);
        close();
        notify(`已新建分组「${clean}」并移入 ${c.name}`);
    };
    layer.querySelector('[data-a="chat"]')?.addEventListener('click', () => { close(); onChat?.(c); });
    layer.querySelector('[data-a="poke"]')?.addEventListener('click', () => {
        if (onPoke) { onPoke(c); close(); return; }
        const grp = (st.qqGroups || [])[0];
        if (grp) grp.messages.push({ id: `qp_${Date.now()}`, author: '系统', text: `你拍了拍 ${c.name}`, time: st.worldTime.time, isSys: true });
        recordPendingStoryEvent(`你在 QQ 上戳了戳 ${c.name}`, { type: 'qq', chatId });
        saveChatState(); syncPromptInjectionToST(chatId); notify(`已戳一戳 ${c.name}`); close();
    });
    layer.querySelector('[data-a="block"]').onclick = () => {
        if (blocked) { unblockContact(c.norm || c.name, chatId, 'qq'); notify(`已解除拉黑 ${c.name}`); }
        else { blockContact(c.norm || c.name, chatId, 'qq'); notify(`已在 QQ 拉黑 ${c.name}`); }
        close();
    };
    let armed = false;
    const delBtn = layer.querySelector('[data-a="del"]');
    delBtn.onclick = () => {
        if (!armed) { armed = true; delBtn.textContent = '确认删除'; return; }
        deleteContact(c.norm || c.name, { platform: 'qq', chatId });
        notify(`已在 QQ 删除好友 ${c.name}（微信好友不受影响）`);
        close();
    };
}
