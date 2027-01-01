/**
 * ST-LifeLink · 微信子组件（头像解析、BubbleSkin 联动气泡、情绪表情包抽屉）
 */

import { escapeHtml, normalizeName } from './utils.js';
import { getSettings, saveSettings } from './settings.js';
import { getChatState, saveStickerToCollection } from './storage.js';
import { getBridgeCharacterAvatars, resolveAvatarSrc, getBridgeBubbleTokens, getBridgeThemeMode, hasBubbleBridge } from './bridge-client.js';
import { applyCustomBubbleCss } from './ui-bskin-css.js';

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
    if (words.length >= 2) return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase();
    if (words.length === 1) return words[0][0].toUpperCase();
    return s.slice(0, 1);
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
    const clearImg = () => {
        el.style.backgroundImage = '';
        el.style.background = tok?.colors?.avatarBg || fbBg;
        el.style.color = tok?.colors?.avatarText || fbTx;
        el.textContent = glyph;
        el.classList.remove('has-img');
    };
    const apply = (url) => {
        if (!url) return;
        // 只有图片真正加载成功才清掉文字兜底，避免坏链把头像变成纯色空块
        const probe = new Image();
        probe.onload = () => {
            if (!el.isConnected) return;
            el.style.backgroundImage = `url("${url.replace(/"/g, '\\"')}")`;
            el.style.backgroundColor = 'transparent';
            el.textContent = '';
            el.classList.add('has-img');
        };
        probe.onerror = () => { if (el.isConnected) clearImg(); };
        probe.src = url;
    };
    const immediate = resolveAvatarSrc(resolvedRef, apply);
    if (immediate) apply(immediate);
}

// 角色色卡 → BubbleSkin 色组变量映射（与宿主 ui.js 变量命名一致，自定义样式 CSS 引用这些变量取色）
const STBS_VAR_MAP = { bg: 'bg', bg2: 'bg2', text: 'text', border: 'border', accent: 'accent', avatarBg: 'av-bg', avatarText: 'av-text' };

export function applyBubbleSkinToMessage(bubbleEl, speakerName, isUser) {
    if (!bubbleEl || getSettings().chatBubbleTheme !== 'bubbleskin') return;
    const tok = getBridgeBubbleTokens(speakerName, { isUser, themeMode: getBridgeThemeMode() });
    if (!tok || !tok.colors) return;
    bubbleEl.classList.add('is-bskin');
    bubbleEl.style.background = tok.colors.bg;
    bubbleEl.style.color = tok.colors.text;
    bubbleEl.style.borderColor = tok.colors.border;
    bubbleEl.style.setProperty('--ll-bs-accent', tok.colors.accent);
    // 自定义样式（AI 生成 / 导入）：桥下发作用域化 CSS，LINK 挂 class + 注入色组变量，形状由 CSS 全权负责
    if (tok.customCss?.css) {
        bubbleEl.classList.add(`ll-bs-${tok.customCss.styleId}`);
        applyCustomBubbleCss(tok.customCss.styleId, tok.customCss.css);
        for (const [k, v] of Object.entries(STBS_VAR_MAP)) {
            if (tok.colors[k]) bubbleEl.style.setProperty(`--stbs-${v}`, tok.colors[k]);
        }
        return; // 不再套内置 shape 变量，避免两层形状互相覆盖
    }
    bubbleEl.dataset.bskinStyle = tok.styleId || 'pill';
    // 形状骨架参数（圆角 / 尾巴角 / 边框 / 阴影 / 侧边）来自桥 shape 字段，CSS 变量注入
    const sh = tok.shape || {};
    bubbleEl.style.setProperty('--ll-bs-radius', sh.radius || '14px');
    bubbleEl.style.setProperty('--ll-bs-tail-radius', sh.tailRadius ?? '4px');
    bubbleEl.style.setProperty('--ll-bs-border-w', sh.borderWidth ?? '1px');
    bubbleEl.style.setProperty('--ll-bs-border-style', sh.borderStyle || 'solid');
    if (sh.shadow) bubbleEl.style.setProperty('--ll-bs-shadow', sh.shadow);
    else bubbleEl.style.removeProperty('--ll-bs-shadow');
    if (sh.sideBorder?.width) {
        // 内联覆盖：style.borderColor 内联色优先级高于 CSS 规则，侧边 accent 必须同走内联
        bubbleEl.style.borderLeftWidth = sh.sideBorder.width;
        bubbleEl.style.borderLeftColor = tok.colors.accent || tok.colors.border;
        bubbleEl.style.borderLeftStyle = 'solid';
        bubbleEl.dataset.bskinSide = '1';
    } else {
        bubbleEl.style.removeProperty('border-left-width');
        bubbleEl.style.removeProperty('border-left-color');
        bubbleEl.style.removeProperty('border-left-style');
        delete bubbleEl.dataset.bskinSide;
    }
}

/**
 * 切换聊天气泡主题（气泡皮肤 ↔ 原生简洁）。
 * 切到气泡皮肤且桥未就绪时给出提示——不再静默无变化。
 * 微信聊天菜单 / 我的页共用。
 */
export function toggleChatBubbleTheme({ notify } = {}) {
    const s = getSettings();
    s.chatBubbleTheme = s.chatBubbleTheme === 'bubbleskin' ? 'native' : 'bubbleskin';
    saveSettings();
    if (s.chatBubbleTheme === 'bubbleskin' && !hasBubbleBridge() && notify) {
        notify('未检测到气泡美化插件，气泡保持原生样式');
    }
    return s.chatBubbleTheme;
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
        container.innerHTML = '<div class="ll-empty-sm">暂无表情包</div>';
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
    if (saved && notify) notify('已收藏表情包');
}
