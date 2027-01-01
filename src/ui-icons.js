/**
 * ST-LifeLink · 统一 1.75px 线性 SVG 图标库（彻底替换杂乱系统 Emoji）
 */

const PATHS = {
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8.5 21h7"/>',
    smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1 1.5 2.2 2.2 3.5 2.2s2.5-.7 3.5-2.2"/><circle cx="9" cy="10" r="1" fill="currentColor"/><circle cx="15" cy="10" r="1" fill="currentColor"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    speaker: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 5.2a9.5 9.5 0 0 1 0 13.6"/>',
    image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.4"/><path d="m20.5 15.5-4.8-4.5-6.2 6.5"/>',
    camera: '<path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h2l1.2-1.8h4.6L15.5 6h2A2.5 2.5 0 0 1 20 8.5v8.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17V8.5Z"/><circle cx="12" cy="12.5" r="3.2"/>',
    file: '<path d="M6 3.5h8l4 4v13H6v-17Z"/><path d="M14 3.5v4h4"/>',
    wallet: '<rect x="3.5" y="6.5" width="17" height="12" rx="2.5"/><path d="M15.5 12.5h5"/>',
    heart: '<path d="M12 20s-7-4.5-8.5-9A5 5 0 0 1 12 6.5 5 5 0 0 1 20.5 11c-1.5 4.5-8.5 9-8.5 9Z"/>',
    comment: '<path d="M5 18.5 4 21l3.5-1A8.5 8.5 0 1 0 4 12.5c0 2.2.8 4.2 2.2 5.7"/>',
    sparkle: '<path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6-5.6-1.9 5.6-1.9L12 3Z"/>',
    tile: '<rect x="3.5" y="4" width="7" height="7" rx="1.5"/><rect x="13.5" y="4" width="7" height="7" rx="1.5"/><rect x="3.5" y="13" width="7" height="7" rx="1.5"/><rect x="13.5" y="13" width="7" height="7" rx="1.5"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.8 4.8l1.5 1.5M17.7 17.7l1.5 1.5M2.5 12h2M19.5 12h2M4.8 19.2l1.5-1.5M17.7 6.3l1.5-1.5"/>',
    moon: '<path d="M20.2 14.5A8.2 8.2 0 0 1 9.5 3.8a8.2 8.2 0 1 0 10.7 10.7Z"/>',
    chevLeft: '<path d="m15 6-6 6 6 6"/>',
    chevUp: '<path d="m6 15 6-6 6 6"/>',
    chevDown: '<path d="m6 9 6 6 6-6"/>',
    radio: '<circle cx="12" cy="12" r="2.2" fill="currentColor"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.8 4.8a10 10 0 0 0 0 14.4M19.2 4.8a10 10 0 0 1 0 14.4"/>',
    download: '<path d="M12 4v11m0 0-4-4m4 4 4-4M4.5 19.5h15"/>',
    music: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
    pin: '<path d="M12 21s-6.5-5.6-6.5-10a6.5 6.5 0 0 1 13 0c0 4.4-6.5 10-6.5 10Z"/><circle cx="12" cy="10.6" r="2.2"/>',
    spark: '<path d="M12 2.5c1.6 3.2 3.4 4.6 3.4 7.6a3.4 3.4 0 0 1-6.8 0c0-1.6.7-2.9 1.4-3.8-.3 2 .4 3.1 1.2 3.4-.4-2.6.5-4.7.8-7.2Z"/><path d="M9.2 13.2a4.6 4.6 0 0 0 5.6 0c1.4 1.1 2.2 2.6 2.2 4.3a5 5 0 0 1-10 0c0-1.7.8-3.2 2.2-4.3Z"/>',
};

export function svgIcon(name, size = 15, extraClass = '') {
    const body = PATHS[name] || PATHS.sparkle;
    return `<svg class="ll-svg ${extraClass}" width="${size}" height="${size}" style="width:${size}px;height:${size}px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}
