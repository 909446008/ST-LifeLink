/**
 * ST-LifeLink · iOS / macOS 风格分层多色 App 图标库（48×48 精细矢量 + 动态日历图标）
 */

import { escapeHtml } from './utils.js';

export const APP_ICON_BG = {
    wechat: 'linear-gradient(180deg, #43ea6f 0%, #07c160 100%)',
    qq: 'linear-gradient(180deg, #4ec6ff 0%, #1677ff 100%)',
    tieba: 'linear-gradient(180deg, #54a5ff 0%, #2563eb 100%)',
    douyin: 'linear-gradient(180deg, #1f1f27 0%, #09090d 100%)',
    contacts: 'linear-gradient(180deg, #f3f1ec 0%, #dcd7ce 100%)',
    calendar: '#ffffff',
    notes: '#ffffff',
    taobao: 'linear-gradient(180deg, #ff962e 0%, #ff4f00 100%)',
    xianyu: 'linear-gradient(180deg, #ffe74c 0%, #ffba00 100%)',
    wallet: 'linear-gradient(180deg, #2b2d36 0%, #14161c 100%)',
    map: 'linear-gradient(180deg, #7dd3a8 0%, #2f9e74 100%)',
    ride: 'linear-gradient(180deg, #ffd06b 0%, #f59e0b 100%)',
    food: 'linear-gradient(180deg, #ff9f7a 0%, #f2603c 100%)',
    settings: 'linear-gradient(180deg, #eceef2 0%, #b4bac5 100%)',
};

const APP_ICON_SVG = {
    map: '<path d="M10 12l10-4 18 6 10-4v28l-10 4-18-6-10 4z" fill="none" stroke="#fff" stroke-width="2.6" stroke-linejoin="round"/><path d="M20 8v28M38 14v28" stroke="#fff" stroke-width="2" opacity=".8"/><circle cx="29" cy="24" r="3.4" fill="#fff"/>',
    ride: '<path d="M11 29l3-10a4 4 0 0 1 3.8-2.8h12.4A4 4 0 0 1 34 19l3 10" fill="none" stroke="#fff" stroke-width="2.6" stroke-linejoin="round"/><rect x="9" y="27" width="30" height="9" rx="3" fill="none" stroke="#fff" stroke-width="2.6"/><circle cx="16" cy="36" r="3.4" fill="#fff"/><circle cx="32" cy="36" r="3.4" fill="#fff"/><path d="M13 23h22" stroke="#fff" stroke-width="2" opacity=".8"/>',
    food: '<path d="M15 10v12a5 5 0 0 0 10 0V10" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><path d="M20 10v28M32 10c-3 3-3 8-3 13h6V10zM32 23v15" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
    // 微信：经典双层叠放圆润气泡与双圆点
    wechat: `
        <ellipse cx="19.5" cy="21" rx="11.5" ry="9.5" fill="#ffffff"/>
        <path d="M12.5 28.5 L10 33 L16 30.2 Z" fill="#ffffff"/>
        <circle cx="15.8" cy="19.8" r="1.5" fill="#07c160"/>
        <circle cx="23.2" cy="19.8" r="1.5" fill="#07c160"/>
        <ellipse cx="30" cy="28.2" rx="9.2" ry="7.6" fill="#e9ffef" stroke="#07c160" stroke-width="1.3"/>
        <path d="M35.5 34.2 L38 37.6 L32.6 35.4 Z" fill="#e9ffef"/>
        <circle cx="27.2" cy="27.6" r="1.25" fill="#07c160"/>
        <circle cx="32.8" cy="27.6" r="1.25" fill="#07c160"/>
    `,
    // QQ：圆润企鹅剪影 + 红围巾 + 橙嘴
    qq: `
        <ellipse cx="24" cy="26.5" rx="12" ry="13.5" fill="#161b26"/>
        <ellipse cx="24" cy="15.5" rx="8.8" ry="8" fill="#161b26"/>
        <ellipse cx="24" cy="28.5" rx="7.8" ry="9.2" fill="#ffffff"/>
        <ellipse cx="20.6" cy="14.6" rx="1.7" ry="2.2" fill="#ffffff"/>
        <ellipse cx="27.4" cy="14.6" rx="1.7" ry="2.2" fill="#ffffff"/>
        <circle cx="21" cy="14.8" r="0.9" fill="#161b26"/>
        <circle cx="27" cy="14.8" r="0.9" fill="#161b26"/>
        <path d="M19.5 18.2 Q24 21 28.5 18.2 Q24 16.5 19.5 18.2 Z" fill="#ffb020"/>
        <path d="M15.4 20.8 Q24 24.4 32.6 20.8 L31.6 24.5 Q24 27.6 16.4 24.5 Z" fill="#ef4444"/>
        <path d="M27 23.6 L31 24.2 L30.2 31.2 L26.4 30.2 Z" fill="#dc2626"/>
        <ellipse cx="18.2" cy="39.5" rx="4.2" ry="2" fill="#ffb020"/>
        <ellipse cx="29.8" cy="39.5" rx="4.2" ry="2" fill="#ffb020"/>
    `,
    // 抖音：青红故障双影音符
    douyin: `
        <path d="M25.6 10.5 V29.2 A6.8 6.8 0 1 1 20.6 22.8 V27 A2.8 2.8 0 1 0 21.8 29.2 V10.5 H25.6 C26.6 14.5 29.4 17 33.4 17.5 V21.4 C29.8 21.1 27.2 19.8 25.6 18 Z" fill="#25f4ee" transform="translate(-1.5,-1.2)"/>
        <path d="M25.6 10.5 V29.2 A6.8 6.8 0 1 1 20.6 22.8 V27 A2.8 2.8 0 1 0 21.8 29.2 V10.5 H25.6 C26.6 14.5 29.4 17 33.4 17.5 V21.4 C29.8 21.1 27.2 19.8 25.6 18 Z" fill="#fe2c55" transform="translate(1.5,1.2)"/>
        <path d="M25.6 10.5 V29.2 A6.8 6.8 0 1 1 20.6 22.8 V27 A2.8 2.8 0 1 0 21.8 29.2 V10.5 H25.6 C26.6 14.5 29.4 17 33.4 17.5 V21.4 C29.8 21.1 27.2 19.8 25.6 18 Z" fill="#ffffff"/>
    `,
    // 贴吧：层叠帖子卡片 + 标志性贴吧蓝星气泡
    tieba: `
        <rect x="10" y="13" width="23" height="24" rx="5.5" fill="rgba(255,255,255,0.42)"/>
        <rect x="14" y="10" width="24" height="26" rx="6" fill="#ffffff"/>
        <rect x="18.5" y="16" width="15" height="2.8" rx="1.4" fill="#2563eb"/>
        <rect x="18.5" y="21.5" width="15" height="2.4" rx="1.2" fill="#93c5fd"/>
        <rect x="18.5" y="26.5" width="10" height="2.4" rx="1.2" fill="#93c5fd"/>
        <circle cx="34.5" cy="33.5" r="5.5" fill="#fbbf24" stroke="#ffffff" stroke-width="1.6"/>
        <path d="M34.5 30.8 L35.4 32.7 L37.4 33 L35.9 34.4 L36.3 36.4 L34.5 35.4 L32.7 36.4 L33.1 34.4 L31.6 33 L33.6 32.7 Z" fill="#ffffff"/>
    `,
    // 通讯录：真 iOS 通讯录（象牙卡 + 右侧四色字母索引条 + 柔和人像剪影）
    contacts: `
        <rect x="38.5" y="6" width="5.5" height="8.5" rx="2" fill="#3b82f6"/>
        <rect x="38.5" y="15.5" width="5.5" height="8.5" rx="2" fill="#22c55e"/>
        <rect x="38.5" y="25" width="5.5" height="8.5" rx="2" fill="#f97316"/>
        <rect x="38.5" y="34.5" width="5.5" height="7.5" rx="2" fill="#ef4444"/>
        <rect x="4" y="4" width="35.5" height="40" rx="6" fill="rgba(255,255,255,0.58)"/>
        <circle cx="21.8" cy="18.5" r="6.2" fill="#7c7a74"/>
        <path d="M11 36.5 C12 29.8 16.2 26.8 21.8 26.8 C27.4 26.8 31.6 29.8 32.6 36.5 Z" fill="#7c7a74"/>
    `,
    // 备忘录：真 iOS 备忘录（暖黄信头 + 撕页虚线 + 横格信纸）
    notes: `
        <rect x="0" y="0" width="48" height="14" fill="#f5b800"/>
        <line x1="5" y1="17" x2="43" y2="17" stroke="#d1d5db" stroke-width="1.3" stroke-dasharray="2.4 2.4"/>
        <line x1="7" y1="25" x2="41" y2="25" stroke="#e5e7eb" stroke-width="1.6"/>
        <line x1="7" y1="32.5" x2="41" y2="32.5" stroke="#e5e7eb" stroke-width="1.6"/>
        <line x1="7" y1="40" x2="34" y2="40" stroke="#e5e7eb" stroke-width="1.6"/>
    `,
    // 淘宝：立体白色购物袋 + 橙红微笑提手
    taobao: `
        <path d="M12.5 17.5 H35.5 L37.6 36.2 A3.6 3.6 0 0 1 34 40 H14 A3.6 3.6 0 0 1 10.4 36.2 Z" fill="#ffffff"/>
        <path d="M18 17.5 V14.8 A6 6 0 0 1 30 14.8 V17.5" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>
        <path d="M17.5 25.5 Q24 31.2 30.5 25.5" fill="none" stroke="#ff5500" stroke-width="3" stroke-linecap="round"/>
    `,
    // 闲鱼：明黄底 + 灵动圆润白鱼 + 小气泡
    xianyu: `
        <path d="M9.5 25.5 C14.5 16.8 25.8 16.2 31.8 23.5 L38.8 18.2 V32.8 L31.8 27.5 C25.8 34.8 14.5 34.2 9.5 25.5 Z" fill="#ffffff"/>
        <circle cx="17.5" cy="24" r="2.1" fill="#1f2937"/>
        <circle cx="18.1" cy="23.4" r="0.7" fill="#ffffff"/>
        <circle cx="12.2" cy="14.2" r="2.1" fill="rgba(255,255,255,0.85)"/>
        <circle cx="16.8" cy="11.2" r="1.4" fill="rgba(255,255,255,0.72)"/>
    `,
    // 钱包：真 Apple Wallet（层叠四色卡 + 暗黑皮夹切口）
    wallet: `
        <rect x="8" y="9" width="32" height="14" rx="4" fill="#38bdf8"/>
        <rect x="8" y="13.5" width="32" height="14" rx="4" fill="#34d399"/>
        <rect x="8" y="18" width="32" height="14" rx="4" fill="#fb923c"/>
        <rect x="8" y="22.5" width="32" height="14" rx="4" fill="#f43f5e"/>
        <path d="M6 25 H18.2 A5.8 5.8 0 0 0 29.8 25 H42 V36.5 A4.5 4.5 0 0 1 37.5 41 H10.5 A4.5 4.5 0 0 1 6 36.5 Z" fill="#232630"/>
        <path d="M6 25 H18.2 A5.8 5.8 0 0 0 29.8 25 H42" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1"/>
    `,
    // 设置：真 iOS 银灰精密齿轮
    settings: `
        <g transform="translate(24,24)">
            <g fill="#4b5563">
                <rect x="-2.4" y="-17.5" width="4.8" height="35" rx="2"/>
                <rect x="-2.4" y="-17.5" width="4.8" height="35" rx="2" transform="rotate(30)"/>
                <rect x="-2.4" y="-17.5" width="4.8" height="35" rx="2" transform="rotate(60)"/>
                <rect x="-2.4" y="-17.5" width="4.8" height="35" rx="2" transform="rotate(90)"/>
                <rect x="-2.4" y="-17.5" width="4.8" height="35" rx="2" transform="rotate(120)"/>
                <rect x="-2.4" y="-17.5" width="4.8" height="35" rx="2" transform="rotate(150)"/>
            </g>
            <circle cx="0" cy="0" r="13.5" fill="#6b7280"/>
            <circle cx="0" cy="0" r="9.5" fill="#e5e7eb"/>
            <circle cx="0" cy="0" r="6" fill="#4b5563"/>
            <circle cx="0" cy="0" r="2.8" fill="#f3f4f6"/>
        </g>
    `,
};

/**
 * 渲染单个苹果风格应用图标内容（日历支持实时星期与日期）
 */
export function renderAppIconInner(appId, worldTime = null) {
    if (appId === 'calendar') {
        const dStr = String(worldTime?.date || '');
        const dayMatch = dStr.match(/-(\d{1,2})$/);
        const dayNum = dayMatch ? String(Number(dayMatch[1])) : String(new Date().getDate());
        const wk = String(worldTime?.weekday || '').trim() || ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date().getDay()];
        return `
            <span class="ll-cal-ico">
                <span class="ll-cal-ico-hd">${escapeHtml(wk)}</span>
                <span class="ll-cal-ico-num">${escapeHtml(dayNum)}</span>
            </span>
        `;
    }
    const inner = APP_ICON_SVG[appId] || APP_ICON_SVG.settings;
    return `<svg class="ll-app-svg" viewBox="0 0 48 48" aria-hidden="true">${inner}</svg>`;
}
