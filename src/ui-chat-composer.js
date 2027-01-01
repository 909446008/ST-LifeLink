/**
 * ST-LifeLink · 微信 / QQ 公用多功能输入栏（线性 SVG 图标 + 语音录音条 + 表情包 + 截图粘贴 + 拍照/相册/文件）
 */

import { escapeHtml } from './utils.js';
import { svgIcon } from './ui-icons.js';
import { extractImageFromClipboardEvent, formatFileSize } from './media-attach.js';
import { stageAttachmentFromFile } from './attachment-bridge.js';
import { createVoiceRecorderSession } from './voice-input.js';
import { renderStickerDrawer } from './ui-wechat-parts.js';
import { openFormDialog } from './ui-dialog.js';

export function mountChatComposer(hostEl, {
    placeholder = '发消息（支持粘贴截图）…',
    peerContact = null,
    userName = '我',
    allowTransfer = false,
    onSendText,
    onSendAttachment,
    onSendSticker,
    onSendVoice,
    onOpenTransfer,
    notify,
}) {
    hostEl.innerHTML = `
        <div class="ll-att-preview" id="ll-c-att" style="display:none;"></div>
        <div class="ll-rec-bar" id="ll-c-rec" style="display:none;">
            <span class="ll-rec-dot"></span>
            <span class="ll-rec-txt" id="ll-c-rectxt">正在聆听…</span>
            <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-c-sendv">发语音条</button>
            <button type="button" class="ll-btn-xs" id="ll-c-totxt">转文字</button>
            <button type="button" class="ll-btn-xs" id="ll-c-cancel">取消</button>
        </div>
        <div class="ll-stk-drawer" id="ll-c-stk" style="display:none;"></div>
        <div class="ll-plus-drawer" id="ll-c-plus" style="display:none;">
            <button type="button" class="ll-plus-btn" id="ll-c-photo">${svgIcon('image', 16)}<span>相册</span></button>
            <button type="button" class="ll-plus-btn" id="ll-c-cam">${svgIcon('camera', 16)}<span>拍照</span></button>
            <button type="button" class="ll-plus-btn" id="ll-c-file">${svgIcon('file', 16)}<span>文件</span></button>
            ${allowTransfer ? `<button type="button" class="ll-plus-btn" id="ll-c-tx">${svgIcon('wallet', 16)}<span>转账</span></button>` : ''}
        </div>
        <div class="ll-chat-composer">
            <button type="button" class="ll-icon-act" id="ll-c-mic" title="语音输入 / 发语音条">${svgIcon('mic', 16)}</button>
            <button type="button" class="ll-icon-act" id="ll-c-stkbtn" title="情绪表情包">${svgIcon('smile', 16)}</button>
            <button type="button" class="ll-icon-act" id="ll-c-plusbtn" title="相册 / 拍照 / 文件">${svgIcon('plus', 16)}</button>
            <input class="ll-input" id="ll-c-in" placeholder="${escapeHtml(placeholder)}" />
            <button type="button" class="ll-btn-pri" id="ll-c-send">发送</button>
        </div>
    `;

    let pendingAtt = null;
    let recorder = null;
    const input = hostEl.querySelector('#ll-c-in');
    const attBox = hostEl.querySelector('#ll-c-att');
    const stkBox = hostEl.querySelector('#ll-c-stk');
    const plusBox = hostEl.querySelector('#ll-c-plus');
    const recBox = hostEl.querySelector('#ll-c-rec');
    const recTxt = hostEl.querySelector('#ll-c-rectxt');

    const renderAtt = () => {
        if (!pendingAtt) { attBox.style.display = 'none'; attBox.innerHTML = ''; return; }
        attBox.style.display = 'flex';
        attBox.innerHTML = pendingAtt.kind === 'image'
            ? `<img class="ll-att-thumb" src="${escapeHtml(pendingAtt.thumbUrl)}" alt="" /><div class="ll-row-main"><b>${escapeHtml(pendingAtt.name)}</b><small>${pendingAtt.width}×${pendingAtt.height}</small></div><button type="button" class="ll-btn-xs" id="ll-c-attclr">移除</button>`
            : `<div class="ll-row-main"><b>${escapeHtml(pendingAtt.name)}</b><small>${escapeHtml(formatFileSize(pendingAtt.size))}${pendingAtt.readable ? ' · 可直读正文' : ''}</small></div><button type="button" class="ll-btn-xs" id="ll-c-attclr">移除</button>`;
        attBox.querySelector('#ll-c-attclr').onclick = () => { pendingAtt = null; renderAtt(); };
    };

    const stageFile = async (file) => {
        if (!file) return;
        try { pendingAtt = await stageAttachmentFromFile(file); renderAtt(); }
        catch (err) { notify?.(`读取附件失败：${err.message}`, 'error'); }
    };

    const doSend = () => {
        const txt = input.value.trim();
        if (!txt && !pendingAtt) return;
        input.value = '';
        if (pendingAtt) {
            const att = pendingAtt; pendingAtt = null; renderAtt();
            onSendAttachment?.(att, txt);
            return;
        }
        onSendText?.(txt);
    };

    hostEl.querySelector('#ll-c-send').onclick = doSend;
    input.onkeydown = (e) => { if (e.key === 'Enter') doSend(); };
    input.addEventListener('paste', (e) => {
        const img = extractImageFromClipboardEvent(e);
        if (img) { e.preventDefault(); stageFile(img); }
    });

    hostEl.querySelector('#ll-c-stkbtn').onclick = () => {
        plusBox.style.display = 'none';
        const show = stkBox.style.display === 'none';
        stkBox.style.display = show ? 'block' : 'none';
        if (show) renderStickerDrawer(stkBox, { peerContact, userName, onPick: (stk) => { stkBox.style.display = 'none'; onSendSticker?.(stk); } });
    };
    hostEl.querySelector('#ll-c-plusbtn').onclick = () => {
        stkBox.style.display = 'none';
        plusBox.style.display = plusBox.style.display === 'none' ? 'grid' : 'none';
    };
    const pick = (attrs) => {
        plusBox.style.display = 'none';
        const f = document.createElement('input'); f.type = 'file';
        Object.entries(attrs).forEach(([k, v]) => { if (v) f.setAttribute(k, v); });
        f.onchange = () => { if (f.files?.[0]) stageFile(f.files[0]); };
        f.click();
    };
    hostEl.querySelector('#ll-c-photo').onclick = () => pick({ accept: 'image/*' });
    hostEl.querySelector('#ll-c-cam').onclick = () => pick({ accept: 'image/*', capture: 'environment' });
    hostEl.querySelector('#ll-c-file').onclick = () => pick({ accept: '*/*' });
    const txBtn = hostEl.querySelector('#ll-c-tx');
    if (txBtn) txBtn.onclick = () => { plusBox.style.display = 'none'; onOpenTransfer?.(); };

    hostEl.querySelector('#ll-c-mic').onclick = async () => {
        if (recorder?.isActive()) return;
        stkBox.style.display = 'none'; plusBox.style.display = 'none';
        recBox.style.display = 'flex';
        recTxt.textContent = '正在聆听…';
        recorder = createVoiceRecorderSession({
            onTranscript: (t) => { recTxt.textContent = t || '正在聆听…'; },
            onError: (err) => notify?.(`语音识别：${err}`, 'error'),
        });
        try { await recorder.start(); } catch (err) { recBox.style.display = 'none'; notify?.(err.message, 'error'); }
    };
    const finishRec = async (sendAsVoice) => {
        if (!recorder) return;
        recTxt.textContent = '转写中…';
        const res = await recorder.stop();
        recorder = null; recBox.style.display = 'none';
        if (!res) return;
        let text = res.text;
        if (!text && sendAsVoice) {
            const ans = await openFormDialog({ title: '补充语音大意', fields: [{ name: 't', label: '识别内容（供角色听懂）', placeholder: '输入你刚才说的话…' }], submitText: '发送' });
            text = ans?.t || '';
        }
        if (!sendAsVoice) {
            if (text) { input.value = `${input.value}${input.value ? ' ' : ''}${text}`; input.focus(); }
            return;
        }
        if (!text && !res.hasAudio) return;
        onSendVoice?.({ ...res, text });
    };
    hostEl.querySelector('#ll-c-sendv').onclick = () => finishRec(true);
    hostEl.querySelector('#ll-c-totxt').onclick = () => finishRec(false);
    hostEl.querySelector('#ll-c-cancel').onclick = async () => { if (recorder) { await recorder.stop(); recorder = null; } recBox.style.display = 'none'; };
}
