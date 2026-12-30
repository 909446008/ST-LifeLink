/**
 * ST-LifeLink · 内置苹果风轻表单弹窗 & 图片灯箱（彻底消灭全部原生 window.prompt）
 */

import { escapeHtml } from './utils.js';
import { svgIcon } from './ui-icons.js';
import { enhanceCustomSelects } from './ui-select.js';

export function openFormDialog({ title = '输入', fields = [], submitText = '确定', onSubmit = null }) {
    return new Promise((resolve) => {
        const mask = document.createElement('div');
        mask.className = 'll-dlg-mask';
        const isLight = document.getElementById('ll-overlay')?.classList.contains('is-light');
        if (isLight) mask.classList.add('is-light');

        const fieldsHtml = fields.map((f) => {
            const val = escapeHtml(f.value ?? '');
            const ph = escapeHtml(f.placeholder || '');
            if (f.type === 'textarea') {
                return `<label class="ll-field"><span>${escapeHtml(f.label)}</span><textarea class="ll-input" name="${escapeHtml(f.name)}" rows="${f.rows || 3}" placeholder="${ph}">${val}</textarea></label>`;
            }
            if (f.type === 'select') {
                const opts = (f.options || []).map((o) => `<option value="${escapeHtml(o.value)}" ${o.value === f.value ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('');
                return `<label class="ll-field"><span>${escapeHtml(f.label)}</span><select class="ll-select" name="${escapeHtml(f.name)}">${opts}</select></label>`;
            }
            return `<label class="ll-field"><span>${escapeHtml(f.label)}</span><input class="ll-input" type="${escapeHtml(f.type || 'text')}" name="${escapeHtml(f.name)}" placeholder="${ph}" value="${val}" /></label>`;
        }).join('');

        mask.innerHTML = `
            <form class="ll-dlg-card" role="dialog" aria-label="${escapeHtml(title)}">
                <div class="ll-dlg-head">
                    <b>${escapeHtml(title)}</b>
                    <button type="button" class="ll-close" data-cancel>×</button>
                </div>
                <div class="ll-dlg-body ll-form-grid">${fieldsHtml}</div>
                <div class="ll-status-line is-err" id="ll-dlg-err"></div>
                <div class="ll-dlg-foot">
                    <button type="button" class="ll-btn-xs" data-cancel>取消</button>
                    <button type="submit" class="ll-btn-xs ll-btn-pri">${escapeHtml(submitText)}</button>
                </div>
            </form>
        `;
        document.body.appendChild(mask);
        enhanceCustomSelects(mask);

        const close = (val) => { mask.remove(); resolve(val); };
        mask.addEventListener('click', (e) => { if (e.target === mask) close(null); });
        mask.querySelectorAll('[data-cancel]').forEach((b) => { b.onclick = () => close(null); });
        const form = mask.querySelector('form');
        const firstInput = form.querySelector('input, textarea, select');
        setTimeout(() => firstInput?.focus(), 20);

        form.onsubmit = async (e) => {
            e.preventDefault();
            const errEl = form.querySelector('#ll-dlg-err');
            const values = {};
            for (const f of fields) {
                const el = form.elements.namedItem(f.name);
                const raw = el ? String(el.value || '').trim() : '';
                if (f.required && !raw) {
                    errEl.textContent = `请填写${f.label}`;
                    el?.focus();
                    return;
                }
                values[f.name] = f.type === 'number' ? Number(raw) : raw;
            }
            if (typeof onSubmit === 'function') {
                try { await onSubmit(values); } catch (err) { errEl.textContent = err?.message || '操作失败'; return; }
            }
            close(values);
        };
    });
}

export function openImageLightbox(src, title = '图片预览') {
    if (!src) return;
    const mask = document.createElement('div');
    mask.className = 'll-dlg-mask';
    if (document.getElementById('ll-overlay')?.classList.contains('is-light')) mask.classList.add('is-light');
    mask.innerHTML = `
        <div class="ll-lb-card">
            <div class="ll-dlg-head">
                <b>${escapeHtml(title)}</b>
                <div style="display:flex; gap:6px; align-items:center;">
                    <a class="ll-btn-xs" href="${escapeHtml(src)}" download="lifelink-image.jpg" style="text-decoration:none; display:inline-flex; align-items:center; gap:4px;">${svgIcon('download', 13)}保存</a>
                    <button type="button" class="ll-close" data-close>×</button>
                </div>
            </div>
            <img class="ll-lb-img" src="${escapeHtml(src)}" alt="${escapeHtml(title)}" />
        </div>
    `;
    document.body.appendChild(mask);
    mask.addEventListener('click', (e) => { if (e.target === mask || e.target.closest('[data-close]')) mask.remove(); });
}
