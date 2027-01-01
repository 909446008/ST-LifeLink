/**
 * ST-LifeLink · 非模态表单与图片预览（Apple HIG 三端原生呈现）
 * macOS：独立 NSPanel，无遮罩、背景可操作；iPadOS / iOS：附着式半屏 Sheet。
 * 保持 openFormDialog / openImageLightbox 的 Promise 契约与 .ll-dlg-card 类名兼容。
 */

import { escapeHtml } from './utils.js';
import { svgIcon } from './ui-icons.js';
import { enhanceCustomSelects } from './ui-select.js';
import { installOsStyles } from './ui-os-kit.js';
import { openOsPanel, closeOsPanel } from './ui-os-session.js';

function shellMode() {
    const ov = document.getElementById('ll-overlay');
    if (!ov) return 'desktop';
    if (ov.classList.contains('ll-mode-phone')) return 'phone';
    if (ov.classList.contains('ll-mode-tablet')) return 'tablet';
    return 'desktop';
}

export function openFormDialog({ title = '输入', fields = [], submitText = '确定', onSubmit = null } = {}) {
    return new Promise((resolve) => {
        installOsStyles();
        const mode = shellMode();
        const fieldsHtml = fields.map((f) => {
            const val = escapeHtml(f.value ?? '');
            const ph = escapeHtml(f.placeholder || '');
            const fn = escapeHtml(f.name);
            if (f.type === 'textarea') {
                return `<label class="ll-field" data-field="${fn}"><span>${escapeHtml(f.label)}</span><textarea class="ll-input" name="${fn}" rows="${f.rows || 3}" placeholder="${ph}">${val}</textarea></label>`;
            }
            if (f.type === 'select') {
                const opts = (f.options || []).map((o) => `<option value="${escapeHtml(o.value)}" ${o.value === f.value ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('');
                return `<label class="ll-field" data-field="${fn}"><span>${escapeHtml(f.label)}</span><select class="ll-select" name="${fn}">${opts}</select></label>`;
            }
            return `<label class="ll-field" data-field="${fn}"><span>${escapeHtml(f.label)}</span><input class="ll-input" type="${escapeHtml(f.type || 'text')}" name="${fn}" placeholder="${ph}" value="${val}" /></label>`;
        }).join('');

        const form = document.createElement('form');
        form.className = 'll-dlg-card ll-os-form';
        form.setAttribute('role', 'dialog');
        form.setAttribute('aria-label', title);
        form.innerHTML = `
            ${mode !== 'desktop' ? '<span class="ll-os-sheet-grab" aria-hidden="true"></span>' : ''}
            <div class="ll-dlg-head">
                ${mode === 'desktop' ? '<span></span>' : `<b>${escapeHtml(title)}</b>`}
                <button type="button" class="ll-close" data-cancel aria-label="关闭">×</button>
            </div>
            <div class="ll-dlg-body ll-form-grid">${fieldsHtml}</div>
            <div class="ll-status-line is-err" id="ll-dlg-err"></div>
            <div class="ll-dlg-foot">
                <button type="button" class="ll-btn-xs" data-cancel>取消</button>
                <button type="submit" class="ll-btn-xs ll-btn-pri">${escapeHtml(submitText)}</button>
            </div>
        `;

        let cleanup = () => {};
        if (mode === 'desktop') {
            const panelId = `dlg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
            const stage = document.getElementById('ll-stage');
            const rect = stage?.getBoundingClientRect();
            const width = 380;
            const height = Math.min(560, Math.max(240, 170 + fields.length * 66));
            openOsPanel({
                id: panelId, title, html: '', width, height,
                x: Math.max(24, Math.round(((rect?.width || 1000) - width) / 2)),
                y: Math.max(40, Math.round(((rect?.height || 640) - height) / 2)),
                stageEl: stage,
                onMount: (body) => { body.style.padding = '0'; body.appendChild(form); },
            });
            cleanup = () => closeOsPanel(panelId);
        } else {
            const host = document.createElement('div');
            host.className = `ll-os-sheet-host is-${mode}`;
            const sheet = document.createElement('div');
            sheet.className = 'll-os-sheet';
            sheet.appendChild(form);
            host.appendChild(sheet);
            (document.getElementById('ll-overlay') || document.body).appendChild(host);
            host.addEventListener('click', (e) => { if (e.target === host) close(null); });
            cleanup = () => host.remove();
        }
        enhanceCustomSelects(form);

        const onEsc = (e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            close(null);
        };
        document.addEventListener('keydown', onEsc, true);
        const close = (val) => {
            document.removeEventListener('keydown', onEsc, true);
            cleanup();
            resolve(val);
        };
        form.querySelectorAll('[data-cancel]').forEach((b) => { b.onclick = () => close(null); });
        const readCurrentValues = () => {
            const cur = {};
            for (const f of fields) {
                const el = form.elements.namedItem(f.name);
                cur[f.name] = el ? String(el.value || '').trim() : '';
            }
            return cur;
        };
        const syncVisibility = () => {
            const cur = readCurrentValues();
            for (const f of fields) {
                if (typeof f.visibleWhen !== 'function') continue;
                const wrap = form.querySelector(`[data-field="${CSS.escape ? CSS.escape(f.name) : f.name}"]`);
                if (wrap) wrap.style.display = f.visibleWhen(cur) ? '' : 'none';
            }
        };
        syncVisibility();
        form.addEventListener('change', syncVisibility);
        form.addEventListener('input', syncVisibility);
        const firstInput = form.querySelector('input, textarea, select');
        setTimeout(() => firstInput?.focus(), 20);

        form.onsubmit = async (e) => {
            e.preventDefault();
            const errEl = form.querySelector('#ll-dlg-err');
            const cur = readCurrentValues();
            const values = {};
            for (const f of fields) {
                const visible = typeof f.visibleWhen === 'function' ? Boolean(f.visibleWhen(cur)) : true;
                const el = form.elements.namedItem(f.name);
                const raw = el ? String(el.value || '').trim() : '';
                if (visible && f.required && !raw) {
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
    installOsStyles();
    const mode = shellMode();
    let host;
    let cleanup;
    if (mode === 'desktop') {
        const panelId = `lb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const stage = document.getElementById('ll-stage');
        const rect = stage?.getBoundingClientRect();
        openOsPanel({
            id: panelId, title, html: '', width: 460, height: 480,
            x: Math.max(24, Math.round(((rect?.width || 1000) - 460) / 2)),
            y: Math.max(40, Math.round(((rect?.height || 640) - 480) / 2)),
            stageEl: stage,
            onMount: (body) => {
                body.style.padding = '0';
                body.innerHTML = `<img class="ll-lb-img" src="${escapeHtml(src)}" alt="${escapeHtml(title)}" />
                    <div class="ll-os-lb-foot"><a class="ll-btn-xs" href="${escapeHtml(src)}" download="lifelink-image.jpg" style="text-decoration:none; display:inline-flex; align-items:center; gap:4px;">${svgIcon('download', 13)}保存</a></div>`;
            },
        });
        cleanup = () => closeOsPanel(panelId);
    } else {
        host = document.createElement('div');
        host.className = `ll-os-sheet-host is-${mode}`;
        host.innerHTML = `<div class="ll-os-sheet ll-os-sheet-img"><span class="ll-os-sheet-grab" aria-hidden="true"></span>
            <div class="ll-dlg-head"><b>${escapeHtml(title)}</b><button type="button" class="ll-close" data-close>×</button></div>
            <img class="ll-lb-img" src="${escapeHtml(src)}" alt="${escapeHtml(title)}" />
            <div class="ll-os-lb-foot"><a class="ll-btn-xs" href="${escapeHtml(src)}" download="lifelink-image.jpg" style="text-decoration:none; display:inline-flex; align-items:center; gap:4px;">${svgIcon('download', 13)}保存</a></div>
        </div>`;
        (document.getElementById('ll-overlay') || document.body).appendChild(host);
        host.addEventListener('click', (e) => { if (e.target === host || e.target.closest('[data-close]')) cleanup(); });
        cleanup = () => host.remove();
    }
    const onEsc = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    const close = () => { document.removeEventListener('keydown', onEsc, true); cleanup(); };
    document.addEventListener('keydown', onEsc, true);
}
