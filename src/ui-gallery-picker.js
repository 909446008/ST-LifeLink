/**
 * ST-LifeLink · 朋友圈 / QQ 空间从 BubbleSkin 图库选配图（只读 ref，不复制 blob）
 * 单装或无图库条目时返回 null；Esc / 点外关闭。
 */
import { listBridgeGalleryItems } from './bridge-client.js';
import { resolveMediaRef } from './media-store.js';

const STYLE_ID = 'll-gal-pick-style';
const LAYER_ID = 'll-gal-pick';

function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = `
#${LAYER_ID} { position:fixed; inset:0; z-index:100085; display:flex; align-items:center; justify-content:center; background:rgba(6,8,15,0.32); }
#${LAYER_ID} .ll-gp-card { width:min(460px, calc(100vw - 28px)); max-height:min(76dvh, 620px); overflow:auto; border:1px solid var(--ll-border, #303648); border-radius:16px; background:var(--ll-panel, var(--ll-card, #1b1e2b)); color:var(--ll-fg, #edf0f8); padding:14px; }
#${LAYER_ID} .ll-gp-head { display:flex; align-items:center; justify-content:space-between; font-size:13px; font-weight:600; margin-bottom:10px; }
#${LAYER_ID} .ll-gp-grid { display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:8px; }
#${LAYER_ID} .ll-gp-item { border:1px solid var(--ll-border-soft, rgba(255,255,255,0.12)); border-radius:10px; padding:4px; background:transparent; cursor:pointer; color:inherit; text-align:left; }
#${LAYER_ID} .ll-gp-item:hover { border-color:var(--ll-acc, #3b82f6); }
#${LAYER_ID} .ll-gp-item img { width:100%; aspect-ratio:1; object-fit:cover; border-radius:7px; display:block; background:rgba(127,127,127,0.12); }
#${LAYER_ID} .ll-gp-item small { display:block; font-size:10px; color:var(--ll-muted, #93a0b8); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; margin-top:4px; }
@media (pointer: coarse) { #${LAYER_ID} .ll-gp-item { min-height:44px; } }
`;
    document.head.appendChild(st);
}

/** 打开图库选图器，选中返回 idb:// ref；取消或无条目返回 null */
export async function pickGalleryImage() {
    const items = await listBridgeGalleryItems();
    if (!items.length || typeof document === 'undefined') return null;
    ensureStyle();
    document.getElementById(LAYER_ID)?.remove();
    return await new Promise((resolve) => {
        const mask = document.createElement('div');
        mask.id = LAYER_ID;
        mask.innerHTML = `<div class="ll-gp-card" role="dialog" aria-label="从图库选配图">
            <div class="ll-gp-head"><span>从图库选配图</span><button type="button" class="ll-btn-xs" data-close aria-label="关闭">×</button></div>
            <div class="ll-gp-grid"></div>
        </div>`;
        let settled = false;
        const finish = (ref) => {
            if (settled) return;
            settled = true;
            document.removeEventListener('keydown', onEsc);
            mask.remove();
            resolve(ref);
        };
        const onEsc = (e) => { if (e.key === 'Escape') finish(null); };
        mask.addEventListener('click', (e) => { if (e.target === mask || e.target.closest('[data-close]')) finish(null); });
        document.addEventListener('keydown', onEsc);
        const grid = mask.querySelector('.ll-gp-grid');
        items.forEach((it) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'll-gp-item';
            btn.innerHTML = `<img alt="" /><small>${String(it.label || it.id || '图库图片').slice(0, 24)}</small>`;
            const img = btn.querySelector('img');
            const mount = (u) => { if (u) img.src = u; };
            const immediate = resolveMediaRef(it.ref, mount);
            if (immediate) mount(immediate);
            btn.onclick = () => finish(it.ref);
            grid.appendChild(btn);
        });
        document.body.appendChild(mask);
    });
}
