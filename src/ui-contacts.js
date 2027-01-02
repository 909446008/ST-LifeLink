/**
 * ST-LifeLink · 通讯录 APP（好友申请处理、BubbleSkin 联动同步、人物记忆档与反向回传）
 * P4c：容器 ≥760 左列表 + 右详情（双栏 / 多列），<760 单列栈（点联系人进详情，左上返回）
 */

import { escapeHtml, bindSoftConfirm, getActiveChatId } from './utils.js';
import { getChatState, saveChatState, syncContactsFromBubbleBridge, recordPendingStoryEvent } from './storage.js';
import { getBridgeCharacterAvatars, pushCharacterInfoToBubbleSkin, hasBubbleBridge } from './bridge-client.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { mountAvatarEl } from './ui-wechat-parts.js';
import { openFormDialog } from './ui-dialog.js';
import { clearAppBadge } from './badges.js';
import { getListLayout } from './ui-size-class.js';
import { blockContact, unblockContact, readdContact, sendFriendRequest, createContact, acceptFriendRequest, dismissFriendRequest } from './social-relations.js';

let selectedNorm = '';
let mobileDetail = false;

export function renderContactsApp(root, { rerender, openWeChatWith, notify }) {
    const chatId = getActiveChatId();
    syncContactsFromBubbleBridge();
    clearAppBadge('contacts');
    const st = getChatState();
    const pending = st.contacts.filter((c) => c.status === 'pending');
    const others = st.contacts.filter((c) => c.status !== 'pending');
    if (selectedNorm && !others.some((c) => c.norm === selectedNorm)) selectedNorm = '';
    const layout = getListLayout(root);

    const addContact = async () => {
        const res = await openFormDialog({
            title: '添加联系人',
            fields: [
                { name: 'name', label: '姓名', required: true },
                { name: 'rel', label: '关系备注', value: '熟人' },
            ],
            submitText: '添加',
        });
        if (!res?.name) return;
        createContact(res.name, { relation: res.rel || '' });
        rerender();
    };

    const syncBubble = () => {
        const n = syncContactsFromBubbleBridge();
        notify(`已同步 ${n} 位气泡插件角色`);
        rerender();
    };

    function rowActionsHtml(c, { inDetail = false } = {}) {
        return `
            ${c.status === 'friend' ? '<button type="button" class="ll-btn-xs ll-btn-pri" data-a="chat">发消息</button>' : ''}
            ${c.status === 'discovered' ? '<button type="button" class="ll-btn-xs ll-btn-pri" data-a="add">加好友</button>' : ''}
            ${c.status === 'blocked' ? '<button type="button" class="ll-btn-xs" data-a="unblock">解除拉黑</button>' : ''}
            ${inDetail ? '<button type="button" class="ll-btn-xs ll-btn-danger" data-a="del">删除</button>' : ''}
        `;
    }

    function bindContactActions(scope, c, mem, { onDeleted = null } = {}) {
        const chatBtn = scope.querySelector('[data-a="chat"]');
        if (chatBtn) chatBtn.onclick = (e) => { e.stopPropagation(); openWeChatWith(c.norm); };
        const addBtn = scope.querySelector('[data-a="add"]');
        if (addBtn) addBtn.onclick = async (e) => {
            e.stopPropagation();
            const r = sendFriendRequest(c.norm || c.name, { note: '', chatId });
            if (!r?.ok) { notify?.(r?.reason || '发送申请失败', 'error'); rerender(); return; }
            import('./gate-wiring.js')
                .then((m) => m.enqueueFriendRequestJudge({ nameOrNorm: c.name || c.norm, affection: c.affection ?? 50 }, chatId))
                .catch(() => {});
            notify?.(`已向${c.name}发送好友申请`);
            rerender();
        };
        const unbBtn = scope.querySelector('[data-a="unblock"]');
        if (unbBtn) unbBtn.onclick = (e) => { e.stopPropagation(); unblockContact(c.norm, chatId); rerender(); };
        const pushBtn = scope.querySelector('[data-a="push"]');
        if (pushBtn && mem) {
            pushBtn.onclick = (e) => {
                e.stopPropagation();
                const ok = pushCharacterInfoToBubbleSkin(c.name, mem);
                notify(ok ? `已同步 ${c.name} 资料` : '同步失败');
            };
        }
        const delBtn = scope.querySelector('[data-a="del"]');
        if (delBtn) {
            bindSoftConfirm(delBtn, () => {
                st.contacts = st.contacts.filter((x) => x.norm !== c.norm);
                saveChatState();
                if (selectedNorm === c.norm) selectedNorm = '';
                if (onDeleted) onDeleted();
                rerender();
            });
        }
    }

    function paintList(container) {
        container.innerHTML = `
            <div class="ll-pane ll-ct-pane">
                <div class="ll-pane-head">
                    <b>通讯录</b>
                    <div style="display:flex; gap:6px;">
                        ${hasBubbleBridge() ? '<button type="button" class="ll-btn-xs" id="ll-ct-sync-bs">同步气泡角色</button>' : ''}
                        <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-ct-add">添加</button>
                    </div>
                </div>
                ${pending.length > 0 ? '<div class="ll-sec-title">新的好友申请</div><div class="ll-list" id="ll-ct-pending"></div>' : ''}
                <div class="ll-sec-title">联系人 (${others.length})</div>
                <div class="ll-list" id="ll-ct-list"></div>
            </div>
        `;
        const syncBtn = container.querySelector('#ll-ct-sync-bs');
        if (syncBtn) syncBtn.onclick = syncBubble;
        container.querySelector('#ll-ct-add').onclick = addContact;

        const pendEl = container.querySelector('#ll-ct-pending');
        if (pendEl) {
            pending.forEach((c) => {
                const card = document.createElement('div');
                card.className = 'll-card-row';
                card.innerHTML = `
                    <span class="ll-av"></span>
                    <div class="ll-row-main"><b>${escapeHtml(c.name)}</b><small>${escapeHtml(c.relation || '请求添加你为好友')}</small></div>
                    <div class="ll-row-acts">
                        <button type="button" class="ll-btn-xs ll-btn-pri" data-a="ok">同意</button>
                        <button type="button" class="ll-btn-xs" data-a="no">忽略</button>
                    </div>
                `;
                mountAvatarEl(card.querySelector('.ll-av'), c.avatarRef || getBridgeCharacterAvatars(c.name).mainRef, c.name);
                card.querySelector('[data-a="ok"]').onclick = () => {
                    acceptFriendRequest(c.norm || c.name, chatId);
                    recordPendingStoryEvent(`你在手机上通过了${c.name}的微信好友申请。`, { type: 'contact' });
                    syncPromptInjectionToST(); rerender();
                };
                card.querySelector('[data-a="no"]').onclick = () => {
                    dismissFriendRequest(c.norm || c.name, chatId);
                    rerender();
                };
                pendEl.appendChild(card);
            });
        }

        const listEl = container.querySelector('#ll-ct-list');
        if (others.length === 0) {
            listEl.innerHTML = '<div class="ll-empty-sm">暂无联系人</div>';
            return;
        }
        others.forEach((c) => {
            const mem = st.memoryBook?.[c.norm] || null;
            const memText = mem ? [mem.identity, mem.appearance, mem.personality, mem.relationship].filter(Boolean).join(' · ') : '';
            const card = document.createElement('div');
            card.className = `ll-card-col ll-ct-item${selectedNorm === c.norm ? ' is-sel' : ''}`;
            card.dataset.norm = c.norm;
            card.innerHTML = `
                <div class="ll-card-row">
                    <span class="ll-av"></span>
                    <div class="ll-row-main">
                        <div class="ll-row-title">
                            <b>${escapeHtml(c.name)}</b>
                            <span class="ll-chip">好感 ${c.affection ?? 50}</span>
                            ${c.status === 'blocked' ? '<span class="ll-tag-red">已拉黑</span>' : (c.status === 'discovered' ? '<span class="ll-chip">未加好友</span>' : '')}
                        </div>
                        <small>${escapeHtml(c.relation || '未设置关系')}</small>
                    </div>
                    <div class="ll-row-acts">${rowActionsHtml(c)}</div>
                </div>
                ${memText ? `<div class="ll-mem-preview">${escapeHtml(memText.slice(0, 140))}${hasBubbleBridge() ? ' <button type="button" class="ll-link-btn" data-a="push">回传气泡插件</button>' : ''}</div>` : ''}
            `;
            mountAvatarEl(card.querySelector('.ll-av'), c.avatarRef || getBridgeCharacterAvatars(c.name).mainRef, c.name);
            bindContactActions(card, c, mem);
            card.onclick = (e) => {
                if (e.target.closest?.('button')) return;
                selectedNorm = c.norm;
                mobileDetail = true;
                rerender();
            };
            listEl.appendChild(card);
        });
    }

    function paintDetail(container, c) {
        const stacked = layout.stacked;
        const mem = st.memoryBook?.[c.norm] || null;
        const memText = mem ? [mem.identity, mem.appearance, mem.personality, mem.relationship].filter(Boolean).join(' · ') : '';
        container.innerHTML = `
            <div class="ll-pane ll-ct-detailpane">
                <div class="ll-pane-head">
                    ${stacked ? '<button type="button" class="ll-btn-xs" id="ll-ct-back">‹ 联系人</button>' : ''}
                    <b>${escapeHtml(c.name)}</b>
                </div>
                <div class="ll-ct-hero">
                    <span class="ll-av"></span>
                    <b>${escapeHtml(c.name)}</b>
                    <small>${escapeHtml(c.relation || '未设置关系')}</small>
                    <div class="ll-ct-tags">
                        <span class="ll-chip">好感 ${c.affection ?? 50}</span>
                        ${c.status === 'blocked' ? '<span class="ll-tag-red">已拉黑</span>' : (c.status === 'discovered' ? '<span class="ll-chip">未加好友</span>' : '<span class="ll-chip">好友</span>')}
                    </div>
                </div>
                <div class="ll-ct-acts">
                    ${rowActionsHtml(c, { inDetail: true })}
                    ${hasBubbleBridge() && mem ? '<button type="button" class="ll-btn-xs" data-a="push">回传气泡插件</button>' : ''}
                </div>
                <div class="ll-sec-title">人物记忆档</div>
                <div class="ll-ct-mem">${memText ? escapeHtml(memText) : '暂无人物记忆档'}</div>
            </div>
        `;
        mountAvatarEl(container.querySelector('.ll-av'), c.avatarRef || getBridgeCharacterAvatars(c.name).mainRef, c.name);
        const backBtn = container.querySelector('#ll-ct-back');
        if (backBtn) backBtn.onclick = () => { mobileDetail = false; rerender(); };
        bindContactActions(container, c, mem, { onDeleted: () => { mobileDetail = false; } });
    }

    if (layout.stacked) {
        const selected = mobileDetail ? others.find((c) => c.norm === selectedNorm) : null;
        if (selected) {
            paintDetail(root, selected);
            return;
        }
        mobileDetail = false;
        paintList(root);
        return;
    }

    // 双栏 / 多列：左列表 + 右详情（选中即更新，不跳页）
    const selected = others.find((c) => c.norm === selectedNorm) || null;
    root.innerHTML = `
        <div class="ll-ct-wrap" data-layout="${layout.mode}">
            <section class="ll-ct-side" id="ll-ct-side"></section>
            <section class="ll-ct-detail" id="ll-ct-detail"></section>
        </div>
    `;
    paintList(root.querySelector('#ll-ct-side'));
    const detailEl = root.querySelector('#ll-ct-detail');
    if (selected) {
        paintDetail(detailEl, selected);
    } else {
        detailEl.innerHTML = '<div class="ll-pane ll-ct-empty"><div class="ll-empty-sm">从左侧选择联系人查看资料与操作</div></div>';
    }
}
