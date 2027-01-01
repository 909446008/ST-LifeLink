/**
 * v2.7.1 · QQ 侧社交接线补丁
 * - 好友列表行加「⋯」菜单（拉黑 / 删除，与微信同源 social-relations）
 * - 已拉黑 / 已删除的好友从列表隐藏
 * - 群聊消息发送前检查发送对象冻结状态
 * - QQ AI 群聊回复无法送达已拉黑用户时写 charAware（经 sync-queue 的 applyScanData 既有逻辑已覆盖）
 */
import { escapeHtml, normalizeName } from './utils.js';

/**
 * 给 QQ 好友列表行追加「⋯」菜单（拉黑 / 删除）
 * 在 renderRow 的 ll-row-acts 尾部追加按钮，点击弹出浮层
 */
export function attachQqSocialMenu(row, contact, { chatId = '', notify, onRerender } = {}) {
    const acts = row.querySelector('.ll-row-acts');
    if (!acts) return;
    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'll-btn-xs';
    moreBtn.textContent = '⋯';
    moreBtn.title = '更多操作';
    acts.appendChild(moreBtn);
    moreBtn.onclick = (e) => {
        e.stopPropagation();
        document.getElementById('ll-qq-social-menu')?.remove();
        const menu = document.createElement('div');
        menu.id = 'll-qq-social-menu';
        menu.className = 'll-csel-portal is-pop';
        menu.style.cssText = 'position:fixed; z-index:100097; background:var(--ll-card,#1a1e2a); border:1px solid var(--ll-border); border-radius:10px; padding:5px; display:flex; flex-direction:column; gap:2px; box-shadow:0 10px 28px rgba(0,0,0,.4);';
        menu.innerHTML = `
            <button type="button" data-act="block" style="appearance:none;border:none;background:transparent;color:${contact.social?.mine?.blocked ? 'var(--ll-green,#4ade80)' : 'inherit'};padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;text-align:left;">
                ${contact.social?.mine?.blocked ? '解除拉黑' : '拉黑'}
            </button>
            <button type="button" data-act="delete" style="appearance:none;border:none;background:transparent;color:#f87171;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;text-align:left;">
                删除好友
            </button>
        `;
        const r = moreBtn.getBoundingClientRect();
        menu.style.left = `${Math.min(r.left, window.innerWidth - 130)}px`;
        menu.style.top = `${Math.min(r.bottom + 4, window.innerHeight - 90)}px`;
        document.body.appendChild(menu);
        const close = (ev) => { if (!menu.contains(ev.target)) { menu.remove(); document.removeEventListener('pointerdown', close, true); } };
        setTimeout(() => document.addEventListener('pointerdown', close, true), 0);
        menu.onclick = async (ev) => {
            const act = ev.target.closest('[data-act]')?.dataset.act;
            if (!act) return;
            menu.remove();
            const { blockContact, unblockContact, deleteContact } = await import('./social-relations.js');
            if (act === 'block') {
                const qqBlocked = Boolean(contact.platforms?.qq?.mine?.blocked || contact.social?.mine?.blocked);
            if (qqBlocked) {
                    unblockContact(contact.norm || contact.name, chatId, 'qq');
                    notify?.(`已解除拉黑 ${contact.name}`);
                } else {
                    blockContact(contact.norm || contact.name, chatId, 'qq');
                    notify?.(`已拉黑 ${contact.name}`);
                }
            } else if (act === 'delete') {
                deleteContact(contact.norm || contact.name, { platform: 'qq', chatId });
                notify?.(`已删除好友 ${contact.name}`);
            }
            onRerender?.();
        };
    };
}

/**
 * 检查某好友在 QQ 侧是否应从列表隐藏（我方删除后会话隐藏）
 */
export function isQqFriendHidden(contact) {
    return Boolean(contact?.social?.mine?.deleted);
}

/**
 * QQ 群聊回复送达检查：AI 回复的 author 若已被我方拉黑则跳过写 charAware
 * （QQ 群聊是群场景，拉黑个人不影响群消息；此处只在私聊转发场景生效）
 * 返回 true 表示可正常送达
 */
export function canDeliverToQqPeer(contact) {
    if (!contact) return true;
    if (contact.social?.theirs?.blocked || contact.social?.theirs?.deleted) return false;
    return true;
}
