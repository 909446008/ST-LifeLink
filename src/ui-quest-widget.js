/**
 * ST-LifeLink · 三端差异化桌面「委托任务」小组件（AI 依上下文派发 / 完成领奖 / 重摇 / 放弃）
 */

import { escapeHtml } from './utils.js';
import { formatWorldMoney } from './world-profile-session.js';
import { generateQuest, completeQuest, abandonQuest } from './life-engine.js';
import { openAppByName } from './app-registry.js';
import { getChatState } from './storage.js';

function formatRewardText(q, currency) {
    const parts = [];
    if (q.rewardMoney > 0) parts.push(formatWorldMoney(q.rewardMoney, currency));
    if (q.rewardItem?.name) parts.push(q.rewardItem.name);
    if (q.rewardAffectionPeer && q.rewardAffectionDelta) {
        parts.push(`${q.rewardAffectionPeer}好感${q.rewardAffectionDelta > 0 ? '+' : ''}${q.rewardAffectionDelta}`);
    }
    return parts.join(' · ') || '剧情推进';
}

export function buildQuestWidgetHtml(st, variant = 'phone') {
    const cur = st.wallet.currency || '¥';
    const active = (st.quests || []).filter((q) => q.status === 'active');
    const shown = variant === 'phone' ? active.slice(0, 1) : (variant === 'desktop' ? active.slice(0, 6) : active.slice(0, 2));

    const itemsHtml = shown.length > 0
        ? shown.map((q) => `
            <div class="ll-qw-item" data-qid="${q.id}">
                <div class="ll-qw-top">
                    <b>${escapeHtml(q.title)}</b>
                    <span class="ll-qw-rew">${escapeHtml(formatRewardText(q, cur))}</span>
                </div>
                ${variant !== 'phone' || shown.length === 1 ? `<div class="ll-qw-desc">${escapeHtml(q.desc)}</div>` : ''}
                <div class="ll-qw-acts">
                    <button type="button" class="ll-btn-xs ll-btn-pri" data-qa="done" data-qid="${q.id}">领奖</button>
                    ${['wechat', 'taobao', 'xianyu', 'calendar', 'wallet', 'tieba', 'douyin'].includes(q.targetApp) ? `<button type="button" class="ll-btn-xs" data-qa="go" data-qid="${q.id}">去${{ wechat: '微信', taobao: '淘宝', xianyu: '闲鱼', calendar: '日历', wallet: '钱包', tieba: '贴吧', douyin: '抖音' }[q.targetApp]}</button>` : ''}
                    <button type="button" class="ll-btn-xs" data-qa="roll" data-qid="${q.id}">换一个</button>
                    <button type="button" class="ll-btn-xs ll-btn-danger" data-qa="drop" data-qid="${q.id}">放弃</button>
                </div>
            </div>
        `).join('')
        : '<div class="ll-qw-empty">暂无委托</div>';

    return `
        <div class="ll-widget-card ll-quest-widget is-${variant}">
            <div class="ll-qw-head">
                <span class="ll-wid-date">${variant === 'desktop' ? (active.length ? `进行中 ${active.length} 项` : '暂无进行中委托') : `委托任务${active.length ? ` (${active.length})` : ''}`}</span>
                <button type="button" class="ll-btn-xs" data-qa="new">接委托</button>
            </div>
            <div class="ll-qw-list">${itemsHtml}</div>
        </div>
    `;
}

export function bindQuestWidgetEvents(root, { rerender, notify }) {
    if (!root) return;
    root.querySelectorAll('[data-qa]').forEach((btn) => {
        btn.onclick = async (e) => {
            e.stopPropagation();
            const act = btn.dataset.qa;
            const qid = btn.dataset.qid || '';
            if (act === 'done') {
                const res = completeQuest(qid);
                if (res) notify?.(`委托完成，获得 ${res.rewards.join('、') || '奖励'}`);
                rerender?.();
                return;
            }
            if (act === 'drop') {
                abandonQuest(qid);
                notify?.('已放弃该委托');
                rerender?.();
                return;
            }
            if (act === 'go') {
                const q = (getChatState().quests || []).find((x) => x.id === qid);
                if (q?.targetApp && !openAppByName(q.targetApp)) notify?.('该应用暂不可用');
                return;
            }
            const orig = btn.textContent;
            btn.disabled = true;
            btn.textContent = act === 'roll' ? '刷新中…' : '生成中…';
            try {
                await generateQuest({ replaceId: act === 'roll' ? qid : '' });
                rerender?.();
            } catch (err) {
                notify?.(`生成委托失败：${err.message}`, 'error');
                btn.disabled = false;
                btn.textContent = orig;
            }
        };
    });
}
