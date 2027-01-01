/**
 * ST-LifeLink · BubbleSkin 自定义样式 CSS 注入管理
 *
 * 自定义样式（AI 生成 / 导入）由 BubbleSkin 桥下发作用域化 CSS（真理源在 BubbleSkin），
 * 本模块只负责挂载：单例 style 节点按 styleId 缓存，内容不变零开销，变更增量重写。
 * 无监听器、无定时器，closeLifeLinkShell 时整体清理。
 */

const SHEET_ID = 'll-bskin-custom-sheet';
let sheetEl = null;
const applied = new Map(); // styleId -> cssText

function ensureSheet() {
    if (sheetEl && sheetEl.isConnected) return sheetEl;
    sheetEl = document.getElementById(SHEET_ID);
    if (!sheetEl) {
        sheetEl = document.createElement('style');
        sheetEl.id = SHEET_ID;
        document.head.appendChild(sheetEl);
    }
    return sheetEl;
}

function rebuild() {
    ensureSheet().textContent = [...applied.values()].join('\n');
}

/** 挂载（或增量刷新）一个自定义样式的作用域 CSS；内容未变化时为空操作 */
export function applyCustomBubbleCss(styleId, cssText) {
    if (!styleId || !cssText) return;
    if (applied.get(styleId) === cssText) return;
    applied.set(styleId, cssText);
    rebuild();
}

/** 卸载清理：清空缓存并移除 style 节点 */
export function clearCustomBubbleCss() {
    if (!applied.size && !sheetEl) return;
    applied.clear();
    if (sheetEl) {
        sheetEl.remove();
        sheetEl = null;
    }
}

/** 当前已挂载的 styleId 数（诊断用） */
export function customBubbleCssCount() {
    return applied.size;
}
