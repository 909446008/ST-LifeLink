/**
 * ST-LifeLink · 多模态附件处理（粘贴截图 / 手机拍照 / 相册图片 / 真实文本文件读取）
 * - 图片压缩：发模型用 1024px JPEG，聊天落盘缩略图用 320px JPEG（防配置膨胀）
 * - 文本/代码/JSON/CSV/MD 文件：直接读取前 12,000 字喂给大模型真实审阅
 */

const TEXT_EXT_RE = /\.(txt|md|markdown|json|csv|tsv|xml|yaml|yml|ini|log|js|ts|jsx|tsx|py|java|c|cpp|h|css|html|htm|sql|sh|bat|ps1)$/i;

export function formatFileSize(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

async function compressImageFile(file, maxSide = 1024, quality = 0.82) {
    return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('读取图片失败'));
        reader.onload = () => {
            const img = new Image();
            img.onerror = () => reject(new Error('图片解码失败'));
            img.onload = () => {
                let w = img.naturalWidth || img.width || 512;
                let h = img.naturalHeight || img.height || 512;
                if (Math.max(w, h) > maxSide) {
                    const ratio = maxSide / Math.max(w, h);
                    w = Math.max(1, Math.round(w * ratio));
                    h = Math.max(1, Math.round(h * ratio));
                }
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, w, h);
                resolve({ dataUrl: canvas.toDataURL('image/jpeg', quality), width: w, height: h });
            };
            img.src = String(reader.result || '');
        };
        reader.readAsDataURL(file);
    });
}

/**
 * 将用户选定或粘贴的 File 转为标准化附件对象
 * @returns {Promise<{ kind:'image'|'file', name:string, size:number, mime:string, modelDataUrl?:string, thumbUrl?:string, textContent?:string, truncated?:boolean }>}
 */
export async function prepareAttachmentFromFile(file) {
    if (!file) throw new Error('未选择文件');
    const name = String(file.name || '未命名文件');
    const mime = String(file.type || '');
    const size = Number(file.size) || 0;

    if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(name)) {
        const [forModel, thumb] = await Promise.all([
            compressImageFile(file, 1024, 0.82),
            compressImageFile(file, 320, 0.72),
        ]);
        return {
            kind: 'image',
            name,
            size,
            mime: 'image/jpeg',
            modelDataUrl: forModel.dataUrl,
            thumbUrl: thumb.dataUrl,
            width: forModel.width,
            height: forModel.height,
        };
    }

    const isText = mime.startsWith('text/') || /json|xml|javascript|csv/i.test(mime) || TEXT_EXT_RE.test(name);
    if (isText) {
        const rawText = await file.text();
        const maxLen = 12000;
        const truncated = rawText.length > maxLen;
        return {
            kind: 'file',
            name,
            size,
            mime: mime || 'text/plain',
            textContent: truncated ? rawText.slice(0, maxLen) : rawText,
            truncated,
            readable: true,
        };
    }

    // 非纯文本二进制（如 PDF / Office）：保留元信息并尝试轻量文本探测
    return {
        kind: 'file',
        name,
        size,
        mime: mime || 'application/octet-stream',
        textContent: '',
        truncated: false,
        readable: false,
    };
}

/**
 * 从粘贴事件中提取首个图片文件（支持截图 Ctrl+V）
 */
export function extractImageFromClipboardEvent(e) {
    const items = e?.clipboardData?.items;
    if (!items) return null;
    for (const it of Array.from(items)) {
        if (it.kind === 'file' && String(it.type || '').startsWith('image/')) {
            return it.getAsFile();
        }
    }
    return null;
}
