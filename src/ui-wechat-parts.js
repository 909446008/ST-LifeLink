/**
 * ST-LifeLink · 微信子组件（头像解析、BubbleSkin 联动气泡、情绪表情包抽屉）
 */

import { escapeHtml, normalizeName } from './utils.js';
import { getSettings } from './settings.js';
import { getChatState, saveStickerToCollection } from './storage.js';
import {
    getBridgeCharacterAvatars,
    resolveAvatarSrc,
    getBridgeBubbleTokens,
    getBridgeThemeMode,
} from './bridge-client.js';

export function mountAvatarEl(el, ref, fallbackChar = '?') {
    if (!el) return;
    el.textContent = String(fallbackChar || '?').slice(0, 1);
    el.style.backgroundImage = '';
    el.classList.remove('has-img');
    if (!ref) return;
    const apply = (url) => {
        if (!url) return;
        el.style.backgroundImage = `url("${url.replace(/"/g, '\\"')}")`;
        el.textContent = '';
        el.classList.add('has-img');
    };
    const immediate = resolveAvatarSrc(ref, apply);
    if (immediate) apply(immediate);
}

export function applyBubbleSkinToMessage(bubbleEl, speakerName, isUser) {
    if (!bubbleEl || getSettings().chatBubbleTheme !== 'bubbleskin') return;
    const tok = getBridgeBubbleTokens(speakerName, { isUser, themeMode: getBridgeThemeMode() });
    if (!tok || !tok.colors) return;
    bubbleEl.classList.add('is-bskin');
    bubbleEl.style.background = tok.colors.bg;
    bubbleEl.style.color = tok.colors.text;
    bubbleEl.style.borderColor = tok.colors.border;
    bubbleEl.style.setProperty('--ll-bs-accent', tok.colors.accent);
}

export function collectAvailableStickers(peerContact, userName) {
    const st = getChatState();
    const list = [];
    const seen = new Set();
    const pushUnique = (item) => {
        const key = `${item.ref}|${normalizeName(item.originCharacter)}|${item.mood}|${item.caption}`;
        if (seen.has(key)) return;
        seen.add(key);
        list.push(item);
    };

    // 1) 用户已收藏的跨角色表情包（含从其他 NPC 偷存来的）
    for (const s of (st.stickers || [])) {
        pushUnique({ ...s, sourceTag: s.originCharacter });
    }
    // 2) 当前用户在 BubbleSkin 配置的情绪头像
    const userAvs = getBridgeCharacterAvatars(userName, 'user');
    for (const m of (userAvs.moodAvatars || [])) {
        pushUnique({ ref: m.ref, originCharacter: userName || '我', mood: m.moodName, caption: m.moodName, sourceTag: '自己' });
    }
    // 3) 当前聊天对象的情绪头像（可直接拿对方表情包发）
    if (peerContact?.name) {
        const peerAvs = getBridgeCharacterAvatars(peerContact.name, 'character');
        for (const m of (peerAvs.moodAvatars || [])) {
            pushUnique({ ref: m.ref, originCharacter: peerContact.name, mood: m.moodName, caption: m.moodName, sourceTag: peerContact.name });
        }
    }
    return list;
}

export function renderStickerDrawer(container, { peerContact, userName, onPick }) {
    container.innerHTML = '';
    const items = collectAvailableStickers(peerContact, userName);
    if (items.length === 0) {
        container.innerHTML = '<div class="ll-empty-sm">暂无情绪表情包（在 BubbleSkin 配好情绪头像或收藏 NPC 表情后即可使用）</div>';
        return;
    }
    const grid = document.createElement('div');
    grid.className = 'll-stk-grid';
    items.forEach((stk) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'll-stk-item';
        btn.innerHTML = `
            <span class="ll-stk-img"></span>
            <span class="ll-stk-cap">${escapeHtml(stk.caption || stk.mood)}</span>
            <span class="ll-stk-src">${escapeHtml(stk.sourceTag || stk.originCharacter)}</span>
        `;
        mountAvatarEl(btn.querySelector('.ll-stk-img'), stk.ref, (stk.mood || '☺').slice(0, 1));
        btn.onclick = () => onPick(stk);
        grid.appendChild(btn);
    });
    container.appendChild(grid);
}

export function collectStickerFromMessage(msg, peerName, notify) {
    if (!msg?.sticker) return;
    const saved = saveStickerToCollection({
        ref: msg.sticker.ref || '',
        originCharacter: msg.sticker.originCharacter || peerName,
        mood: msg.sticker.mood || '',
        caption: msg.sticker.caption || msg.sticker.mood || '表情',
    });
    if (saved && notify) notify(`已收藏「${saved.originCharacter}」的表情包`);
}
