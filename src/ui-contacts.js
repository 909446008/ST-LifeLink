/**
 * ST-LifeLink · 通讯录 APP（好友申请处理、BubbleSkin 联动同步、人物记忆档与反向回传）
 */

import { escapeHtml, normalizeName, bindSoftConfirm } from './utils.js';
import { getChatState, saveChatState, upsertContact, syncContactsFromBubbleBridge, recordPendingStoryEvent } from './storage.js';
import { getBridgeCharacterAvatars, pushCharacterInfoToBubbleSkin, hasBubbleBridge } from './bridge-client.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { mountAvatarEl } from './ui-wechat-parts.js';
import { openFormDialog } from './ui-dialog.js';
import { clearAppBadge } from './badges.js';

export function renderContactsApp(root, { rerender, openWeChatWith, notify }) {
    syncContactsFromBubbleBridge();
    clearAppBadge('contacts');
    const st = getChatState();
    const pending = st.contacts.filter((c) => c.status === 'pending');
    const others = st.contacts.filter((c) => c.status !== 'pending');

    root.innerHTML = `
        <div class="ll-pane">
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

    const syncBtn = root.querySelector('#ll-ct-sync-bs');
    if (syncBtn) {
        syncBtn.onclick = () => {
            const n = syncContactsFromBubbleBridge();
            notify(`已同步 ${n} 位气泡插件角色`);
            rerender();
        };
    }

    root.querySelector('#ll-ct-add').onclick = async () => {
        const res = await openFormDialog({
            title: '添加联系人',
            fields: [
                { name: 'name', label: '姓名', required: true },
                { name: 'rel', label: '关系备注', value: '熟人' },
            ],
            submitText: '添加',
        });
        if (!res?.name) return;
        upsertContact({ name: res.name, relation: res.rel || '', status: 'friend' });
        rerender();
    };

    const pendEl = root.querySelector('#ll-ct-pending');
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
                c.status = 'friend'; saveChatState();
                recordPendingStoryEvent(`你在手机上通过了${c.name}的微信好友申请。`, { type: 'contact' });
                syncPromptInjectionToST(); rerender();
            };
            card.querySelector('[data-a="no"]').onclick = () => {
                c.status = 'discovered'; saveChatState(); rerender();
            };
            pendEl.appendChild(card);
        });
    }

    const listEl = root.querySelector('#ll-ct-list');
    if (others.length === 0) {
        listEl.innerHTML = '<div class="ll-empty-sm">暂无联系人，可点击右上角添加或扫描正楼自动收录</div>';
        return;
    }

    others.forEach((c) => {
        const mem = st.memoryBook?.[c.norm] || null;
        const memText = mem ? [mem.identity, mem.appearance, mem.personality, mem.relationship].filter(Boolean).join(' · ') : '';
        const card = document.createElement('div');
        card.className = 'll-card-col';
        card.innerHTML = `
            <div class="ll-card-row">
                <span class="ll-av"></span>
                <div class="ll-row-main">
                    <div class="ll-row-title">
                        <b>${escapeHtml(c.name)}</b>
                        <span class="ll-chip">好感 ${c.affection ?? 50}</span>
                        ${c.status === 'blocked' ? '<span class="ll-tag-red">已拉黑</span>' : (c.status === 'discovered' ? '<span class="ll-chip">未加好友</span>' : '')}
                    </div>
                    <small>${escapeHtml(c.relation || '暂无关系备注')}</small>
                </div>
                <div class="ll-row-acts">
                    ${c.status === 'friend' ? '<button type="button" class="ll-btn-xs ll-btn-pri" data-a="chat">发消息</button>' : ''}
                    ${c.status === 'discovered' ? '<button type="button" class="ll-btn-xs ll-btn-pri" data-a="add">加好友</button>' : ''}
                    ${c.status === 'blocked' ? '<button type="button" class="ll-btn-xs" data-a="unblock">解除拉黑</button>' : ''}
                    <button type="button" class="ll-btn-xs ll-btn-danger" data-a="del">删除</button>
                </div>
            </div>
            ${memText ? `<div class="ll-mem-preview">${escapeHtml(memText.slice(0, 140))}${hasBubbleBridge() ? ' <button type="button" class="ll-link-btn" data-a="push">回传气泡插件</button>' : ''}</div>` : ''}
        `;
        mountAvatarEl(card.querySelector('.ll-av'), c.avatarRef || getBridgeCharacterAvatars(c.name).mainRef, c.name);
        const chatBtn = card.querySelector('[data-a="chat"]');
        if (chatBtn) chatBtn.onclick = () => openWeChatWith(c.norm);
        const addBtn = card.querySelector('[data-a="add"]');
        if (addBtn) addBtn.onclick = () => { c.status = 'friend'; saveChatState(); rerender(); };
        const unbBtn = card.querySelector('[data-a="unblock"]');
        if (unbBtn) unbBtn.onclick = () => { c.status = 'friend'; saveChatState(); rerender(); };
        const pushBtn = card.querySelector('[data-a="push"]');
        if (pushBtn && mem) {
            pushBtn.onclick = () => {
                const ok = pushCharacterInfoToBubbleSkin(c.name, mem);
                notify(ok ? `已回传「${c.name}」资料至气泡插件` : '回传失败，请检查会话状态');
            };
        }
        bindSoftConfirm(card.querySelector('[data-a="del"]'), () => {
            st.contacts = st.contacts.filter((x) => x.norm !== c.norm);
            saveChatState(); rerender();
        });
        listEl.appendChild(card);
    });
}
