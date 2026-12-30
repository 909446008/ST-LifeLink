/**
 * ST-LifeLink · 全功能开放提示词编辑器（按任务切换、条目开关、增删改、恢复默认）
 */

import { escapeHtml, bindSoftConfirm } from './utils.js';
import { enhanceCustomSelects } from './ui-select.js';
import {
    PROMPT_TASKS,
    getTaskPromptEntries,
    saveTaskPromptEntries,
    resetTaskPromptEntries,
    addPromptEntry,
} from './prompts.js';

let selectedTaskId = PROMPT_TASKS[0].id;
let promptSaveTimer = null;

export function renderPromptsSettingsPane(container, { notify }) {
    const prevScroll = container.scrollTop || 0;
    const taskMeta = PROMPT_TASKS.find((t) => t.id === selectedTaskId) || PROMPT_TASKS[0];
    selectedTaskId = taskMeta.id;
    const entries = getTaskPromptEntries(selectedTaskId);

    container.innerHTML = `
        <div class="ll-card-col ll-form-grid">
            <div class="ll-pane-head">
                <b>功能提示词</b>
                <div style="display:flex; gap:6px;">
                    <button type="button" class="ll-btn-xs ll-btn-pri" id="ll-pm-add">新增条目</button>
                    <button type="button" class="ll-btn-xs" id="ll-pm-reset">恢复默认</button>
                </div>
            </div>
            <select class="ll-select" id="ll-pm-task">
                ${PROMPT_TASKS.map((t) => `<option value="${t.id}" ${t.id === selectedTaskId ? 'selected' : ''}>${escapeHtml(t.label)}</option>`).join('')}
            </select>
            <div class="ll-var-bar">
                ${taskMeta.vars.map((v) => `<span class="ll-chip">${escapeHtml(v)}</span>`).join('')}
            </div>
        </div>
        <div class="ll-list" id="ll-pm-list"></div>
    `;

    container.querySelector('#ll-pm-task').onchange = (e) => {
        selectedTaskId = e.target.value;
        renderPromptsSettingsPane(container, { notify });
    };
    container.querySelector('#ll-pm-add').onclick = () => {
        addPromptEntry(selectedTaskId, 'user', '');
        renderPromptsSettingsPane(container, { notify });
    };
    bindSoftConfirm(container.querySelector('#ll-pm-reset'), () => {
        resetTaskPromptEntries(selectedTaskId);
        notify(`已恢复「${taskMeta.label}」默认提示词`);
        renderPromptsSettingsPane(container, { notify });
    }, { confirmText: '确认恢复' });

    const listEl = container.querySelector('#ll-pm-list');
    entries.forEach((entry, idx) => {
        const card = document.createElement('div');
        card.className = `ll-card-col ${entry.enabled === false ? 'is-muted-card' : ''}`;
        card.innerHTML = `
            <div class="ll-pane-head">
                <div style="display:flex; align-items:center; gap:8px;">
                    <input type="checkbox" class="ll-pm-en" ${entry.enabled !== false ? 'checked' : ''} />
                    <select class="ll-select ll-pm-role" style="width:auto; padding:3px 8px; font-size:11.5px;">
                        <option value="system" ${entry.role === 'system' ? 'selected' : ''}>system</option>
                        <option value="user" ${entry.role !== 'system' ? 'selected' : ''}>user</option>
                    </select>
                    <small class="ll-muted">#${idx + 1}</small>
                </div>
                <button type="button" class="ll-btn-xs ll-btn-danger ll-pm-del">删除</button>
            </div>
            <textarea class="ll-input ll-pm-ta" rows="4">${escapeHtml(entry.content || '')}</textarea>
        `;
        const persist = () => saveTaskPromptEntries(selectedTaskId, entries);
        card.querySelector('.ll-pm-en').onchange = (e) => { entry.enabled = e.target.checked; persist(); card.classList.toggle('is-muted-card', !entry.enabled); };
        card.querySelector('.ll-pm-role').onchange = (e) => { entry.role = e.target.value; persist(); };
        const ta = card.querySelector('.ll-pm-ta');
        ta.oninput = (e) => {
            entry.content = e.target.value;
            if (promptSaveTimer) clearTimeout(promptSaveTimer);
            promptSaveTimer = setTimeout(() => { promptSaveTimer = null; persist(); }, 250);
        };
        ta.onchange = (e) => {
            if (promptSaveTimer) { clearTimeout(promptSaveTimer); promptSaveTimer = null; }
            entry.content = e.target.value;
            persist();
        };
        bindSoftConfirm(card.querySelector('.ll-pm-del'), () => {
            entries.splice(idx, 1);
            persist();
            renderPromptsSettingsPane(container, { notify });
        });
        listEl.appendChild(card);
    });
    enhanceCustomSelects(container);
    if (prevScroll > 0) container.scrollTop = prevScroll;
}
