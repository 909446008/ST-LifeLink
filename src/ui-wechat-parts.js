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

const FALLBACK_AV_PALETTES = [
    ['#d8f3dc', '#1b4332'], ['#dbeafe', '#1e3a8a'], ['#fce7f3', '#831843'],
    ['#fef3c7', '#78350f'], ['#e0e7ff', '#312e81'], ['#f3e8ff', '#581c87'],
    ['#ffedd5', '#7c2d12'], ['#cffafe', '#155e75'], ['#fee2e2', '#7f1d1d'],
    ['#ecfccb', '#365314'], ['#e2e8f0', '#1e293b'], ['#fae8ff', '#701a75'],
];

function hashNameColor(name) {
    const s = String(name || '');
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return FALLBACK_AV_PALETTES[Math.abs(h) % FALLBACK_AV_PALETTES.length];
}

export function getLifeLinkAvatarGlyph(rawName = '') {
    const s = String(rawName || '').trim().replace(/^[\s"'「」『』【】\[\]()（）]+|[\s"'「」『』【】\[\]()（）]+$/g, '');
    if (!s || /^(未知|旁白|系统|unknown|\?)$/i.test(s)) return '?';
    const cjk = s.match(/[\u4E00-\u9FFF\u3400-\u4DBF\u3040-\u30FF\uAC00-\uD7AF]/u);
    if (cjk) return cjk[0];
    const words = s.split(/[\s._-]+/).filter((w) => /[A-Za-z0-9]/.test(w));
    if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
    const alnum = s.match(/[A-Za-z0-9]{1,2}/);
    return alnum ? alnum[0].toUpperCase() : s.slice(0, 1);
}

export function mountAvatarEl(el, ref, fallbackName = '?') {
    if (!el) return;
    const glyph = getLifeLinkAvatarGlyph(fallbackName);
    const tok = getBridgeBubbleTokens(fallbackName, { isUser: false, themeMode: getBridgeThemeMode() });
    const [fbBg, fbTx] = hashNameColor(fallbackName);
    el.textContent = glyph;
    el.style.backgroundImage = '';
    el.style.background = tok?.colors?.avatarBg || fbBg;
    el.style.color = tok?.colors?.avatarText || fbTx;
    el.style.fontSize = glyph.length >= 2 ? '11.5px' : '';
    el.classList.remove('has-img');
    const resolvedRef = ref || tok?.avatarRef || getBridgeCharacterAvatars(fallbackName).mainRef || '';
    if (!resolvedRef) return;
    const apply = (url) => {
        if (!url) return;
        el.style.backgroundImage = `url("${url.replace(/"/g, '\\"')}")`;
        el.style.backgroundColor = 'transparent';
        el.textContent = '';
        el.classList.add('has-img');
    };
    const immediate = resolveAvatarSrc(resolvedRef, apply);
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
