/**
 * ST-LifeLink · 全会话面附件与多模态共用管线
 * 统一「选择 / 粘贴 / 拖入」→ 图片压缩与文本抽取 → 消息载荷与模型侧视觉数据。
 * base64 只走内存态到模型请求，不落 chatState / pendingActions。
 */

import { prepareAttachmentFromFile, extractImageFromClipboardEvent, formatFileSize } from './media-attach.js';

const MAX_MODEL_DATA_LEN = 1_600_000;
const MAX_FILE_TEXT_LEN = 8000;

/** 归一化附件，供各会话面共用 */
export async function stageAttachmentFromFile(file) {
    if (!file) return null;
    const att = await prepareAttachmentFromFile(file);
    if (att.modelDataUrl && att.modelDataUrl.length > MAX_MODEL_DATA_LEN) att.modelDataUrl = '';
    if (att.textContent && att.textContent.length > MAX_FILE_TEXT_LEN) {
        att.textContent = att.textContent.slice(0, MAX_FILE_TEXT_LEN);
        att.truncated = true;
    }
    return att;
}

/** 从剪贴板事件提取图片并归一化 */
export function extractStagedImageFromClipboardEvent(e) {
    const file = extractImageFromClipboardEvent(e);
    if (!file) return null;
    return stageAttachmentFromFile(file);
}

/** 附件 → 消息载荷（不含 modelDataUrl，避免把 base64 落盘） */
export function attachmentToChatPayload(att, txt = '') {
    if (!att) return null;
    if (att.kind === 'image') {
        return {
            kind: 'image',
            imageThumb: att.thumbUrl || '',
            text: String(txt || '').slice(0, 4000),
            modelDataUrl: att.modelDataUrl || '',
        };
    }
    return {
        kind: 'file',
        text: String(txt || '').slice(0, 4000),
        file: {
            name: String(att.name || '未命名文件'),
            size: Number(att.size) || 0,
            readable: Boolean(att.readable),
            textContent: String(att.textContent || '').slice(0, MAX_FILE_TEXT_LEN),
        },
    };
}

/** 附件 → 正文事件摘要（只含文件名与可读文本片段，不含 base64 / 坐标 / 金额） */
export function attachmentSummary(att, verb = '发了') {
    if (!att) return '';
    if (att.kind === 'image') return `${verb}图片（${att.name || '截图'}）`;
    const snippet = att.readable && att.textContent
        ? `：「${String(att.textContent).replace(/\s+/g, ' ').slice(0, 60)}」`
        : '';
    return `${verb}文件「${att.name || '附件'}」（${formatFileSize(att.size)}）${snippet}`;
}

/** 给任意单行输入挂电脑端粘贴图片 */
export function installPasteImage(inputEl, onAttachment) {
    if (!inputEl || typeof onAttachment !== 'function') return () => {};
    const handler = async (e) => {
        const file = extractImageFromClipboardEvent(e);
        if (!file) return;
        e.preventDefault();
        try { onAttachment(await stageAttachmentFromFile(file)); } catch { /* ignore */ }
    };
    inputEl.addEventListener('paste', handler);
    return () => inputEl.removeEventListener('paste', handler);
}

/** 给非 composer 的消息输入挂一个轻量附件按钮（选择图片 / 文件 + 粘贴） */
export function mountInlineAttachment(hostEl, onAttachment, { label = '附件' } = {}) {
    if (!hostEl || typeof onAttachment !== 'function') return null;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'll-btn-xs ll-inline-att';
    btn.textContent = label;
    btn.title = '选择图片或文件，也可直接粘贴截图';
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*,*/*';
    input.style.display = 'none';
    input.onchange = async () => {
        const f = input.files?.[0];
        input.value = '';
        if (!f) return;
        try { onAttachment(await stageAttachmentFromFile(f)); } catch { /* ignore */ }
    };
    hostEl.appendChild(btn);
    hostEl.appendChild(input);
    btn.onclick = () => input.click();
    return btn;
}

/** 非 composer 消息面的统一接入：选择 + 电脑端粘贴，回调拿到归一化附件 */
export function attachUniversalUpload(inputEl, onAttachment, { container = inputEl?.parentElement, label = '附件' } = {}) {
    const cleanup = installPasteImage(inputEl, onAttachment);
    const btn = mountInlineAttachment(container, onAttachment, { label });
    return { btn, cleanup };
}
