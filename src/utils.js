/**
 * ST-LifeLink · 基础工具与 SillyTavern 上下文桥接
 */

export function getSTContext() {
    if (typeof window !== 'undefined' && window.SillyTavern && typeof window.SillyTavern.getContext === 'function') {
        try { return window.SillyTavern.getContext(); } catch { return null; }
    }
    if (typeof globalThis !== 'undefined' && globalThis.SillyTavern && typeof globalThis.SillyTavern.getContext === 'function') {
        try { return globalThis.SillyTavern.getContext(); } catch { return null; }
    }
    return null;
}

export function getActiveChatId() {
    const ctx = getSTContext();
    const raw = ctx?.chatId || ctx?.getCurrentChatId?.() || '';
    if (raw && String(raw).trim()) return String(raw).trim();
    const ch = ctx?.characters?.[ctx?.characterId];
    if (ch?.name) return `char_${normalizeName(ch.name)}`;
    return '__global_sandbox__';
}

export function normalizeName(name) {
    return String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function uid(prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function deepClone(obj) {
    try { return structuredClone(obj); } catch { return JSON.parse(JSON.stringify(obj)); }
}

export function parseJsonLoose(raw) {
    const text = String(raw || '').trim();
    if (!text) return null;
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const body = fenced ? fenced[1].trim() : text;
    try { return JSON.parse(body); } catch { /* fallthrough */ }
    const objMatch = body.match(/\{[\s\S]*\}/);
    if (objMatch) {
        try { return JSON.parse(objMatch[0]); } catch { /* fallthrough */ }
    }
    const arrMatch = body.match(/\[[\s\S]*\]/);
    if (arrMatch) {
        try { return JSON.parse(arrMatch[0]); } catch { /* fallthrough */ }
    }
    return null;
}

export function formatMoney(amount, currency = '¥') {
    const num = Number(amount) || 0;
    const fixed = Number.isInteger(num) ? String(num) : num.toFixed(2);
    if (/^[¥$€£]$/.test(currency)) return `${currency}${fixed}`;
    return `${fixed} ${currency}`;
}

export function formatWorldClock(wt) {
    if (!wt) return '第1天 12:00';
    const d = wt.date ? String(wt.date) : '第1天';
    const w = wt.weekday ? ` ${wt.weekday}` : '';
    const t = wt.time ? ` ${wt.time}` : '';
    return `${d}${w}${t}`.trim();
}

export function advanceDateString(dateStr, days = 1) {
    const m = String(dateStr || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) {
        const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days);
        const y = dt.getFullYear();
        const mo = String(dt.getMonth() + 1).padStart(2, '0');
        const da = String(dt.getDate()).padStart(2, '0');
        const wk = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][dt.getDay()];
        return { date: `${y}-${mo}-${da}`, weekday: wk };
    }
    const dm = String(dateStr || '').match(/第(\d+)天/);
    const cur = dm ? Number(dm[1]) : 1;
    return { date: `第${Math.max(1, cur + days)}天`, weekday: '' };
}

export function isMobileViewport() {
    return typeof window !== 'undefined' && window.innerWidth <= 760;
}

export function bindSoftConfirm(btn, onConfirm, { confirmText = '确认删除', timeoutMs = 3200 } = {}) {
    if (!btn) return;
    let armed = false;
    let timer = null;
    const orig = btn.innerHTML;
    const disarm = () => {
        armed = false;
        if (timer) { clearTimeout(timer); timer = null; }
        btn.classList.remove('is-armed');
        btn.innerHTML = orig;
        document.removeEventListener('click', onOutside, true);
    };
    const onOutside = (e) => {
        if (!btn.contains(e.target)) disarm();
    };
    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!armed) {
            armed = true;
            btn.classList.add('is-armed');
            btn.textContent = confirmText;
            timer = setTimeout(disarm, timeoutMs);
            setTimeout(() => document.addEventListener('click', onOutside, true), 0);
            return;
        }
        disarm();
        onConfirm(e);
    });
}
