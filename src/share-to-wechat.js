/**
 * ST-LifeLink · 全应用转发到微信 & 好友代付闭环引擎（淘宝/闲鱼/贴吧/抖音 -> 微信卡片 + AI 判决代付）
 */

import { formatMoney } from './utils.js';
import { getChatState, saveChatState, appendChatMessage, upsertContact, recordPendingStoryEvent } from './storage.js';
import { syncPromptInjectionToST } from './story-sync.js';
import { openFormDialog } from './ui-dialog.js';
import { generateWeChatReply } from './wechat-engine.js';
import { placeShopOrder } from './commerce-engine.js';
import { emitDanmakuNotice } from './ui-danmaku.js';

const SOURCE_LABEL = {
    taobao: '淘宝好物',
    xianyu: '闲鱼二手',
    tieba: '贴吧热帖',
    douyin: '抖音视频',
};

/**
 * 弹出转发/请代付选择弹窗，发入微信聊天并触发好友真实 AI 回复与代付判决
 */
export async function openShareToWeChatDialog({
    source = 'taobao', // taobao | xianyu | tieba | douyin
    title = '',
    subtitle = '',
    price = 0,
    shop = '',
    desc = '',
    item = null,
    allowPayForMe = false,
    openWeChatWith = null,
    rerender = null,
    notify = null,
}) {
    const st = getChatState();
    const cur = st.wallet.currency || '¥';
    const friends = (st.contacts || []).filter((c) => c.status === 'friend');
    if (!friends.length) {
        notify?.('暂无微信好友，请先去通讯录添加好友', 'error');
        return false;
    }

    const fields = [
        {
            name: 'peer', label: '发给哪位好友', type: 'select', value: friends[0].norm,
            options: friends.map((f) => ({ value: f.norm, label: `${f.name}（好感 ${f.affection ?? 50}）` })),
        },
    ];
    if (allowPayForMe) {
        fields.push({
            name: 'mode', label: '发送方式', type: 'select', value: 'share',
            options: [
                { value: 'share', label: '转发分享（问意见 / 种草）' },
                { value: 'pay_request', label: `发起好友代付（${formatMoney(price, cur)}）` },
            ],
        });
    }
    fields.push({
        name: 'note', label: '附言（可选）',
        placeholder: allowPayForMe ? '如：帮我看看好看吗 / 帮我代付一下嘛' : '如：快看这个笑死我了',
    });

    const res = await openFormDialog({
        title: allowPayForMe ? `转发或请代付 · ${title.slice(0, 14)}` : `转发到微信 · ${SOURCE_LABEL[source] || '内容'}`,
        fields,
        submitText: '发送到微信',
    });
    if (!res) return false;

    const peer = friends.find((f) => f.norm === res.peer) || friends[0];
    const isPayReq = allowPayForMe && res.mode === 'pay_request';
    const cardData = {
        source,
        sourceLabel: SOURCE_LABEL[source] || '分享',
        title: String(title || '').slice(0, 56),
        subtitle: String(subtitle || shop || '').slice(0, 60),
        price: Number(price) || 0,
        shop: String(shop || '').slice(0, 28),
        desc: String(desc || '').slice(0, 90),
        note: String(res.note || '').trim().slice(0, 80),
        item: item ? { title: item.title, shop: item.shop, price: item.price, desc: item.desc, platform: source } : null,
        payStatus: isPayReq ? 'pending' : '', // pending | paid | refused | self_paid
        paidBy: '',
        orderId: '',
    };

    const sentMsg = appendChatMessage(peer.norm, {
        sender: 'user',
        kind: isPayReq ? 'pay_request' : 'share_card',
        text: cardData.note || cardData.title,
        card: cardData,
    });
    notify?.(isPayReq ? `已向 ${peer.name} 发起代付，正在等待回复…` : `已转发给 ${peer.name}`);
    if (typeof openWeChatWith === 'function') openWeChatWith(peer.norm);
    else rerender?.();

    // 异步让好友按人设真实点评或判决代付
    try {
        const reply = await generateWeChatReply(peer, {
            kind: isPayReq ? 'pay_request' : 'share_card',
            card: cardData,
            text: cardData.note,
        });
        if (reply?.affectionDelta) {
            upsertContact({ name: peer.name, affection: (peer.affection ?? 50) + reply.affectionDelta });
        }
        if (isPayReq && sentMsg?.card) {
            const approved = reply?.payForOrderDecision === 'pay';
            if (approved && cardData.item) {
                const ord = placeShopOrder({
                    platform: source === 'xianyu' ? 'xianyu' : 'taobao',
                    item: cardData.item,
                    dealPrice: cardData.price,
                    paidBy: peer.name,
                });
                sentMsg.card.payStatus = 'paid';
                sentMsg.card.paidBy = peer.name;
                sentMsg.card.orderId = ord.id;
                emitDanmakuNotice({
                    app: 'wechat',
                    title: `${peer.name} 已为你代付`,
                    body: `「${cardData.title}」(${formatMoney(cardData.price, cur)}) 已下单`,
                    peerNorm: peer.norm,
                });
            } else {
                sentMsg.card.payStatus = 'refused';
                recordPendingStoryEvent(`请${peer.name}代付「${cardData.title}」(${formatMoney(cardData.price, cur)})，对方婉拒了`, { type: 'commerce', tier: 'ambient' });
            }
            saveChatState();
        }
        const lines = (reply?.messages || []).filter((m) => m?.text).slice(0, 3);
        for (const m of lines) {
            appendChatMessage(peer.norm, { sender: 'npc', kind: 'text', text: m.text });
        }
        if (!isPayReq) {
            recordPendingStoryEvent(`在微信把${cardData.sourceLabel}「${cardData.title}」转发给了${peer.name}`, { type: 'wechat', tier: 'ambient' });
        }
        saveChatState();
        syncPromptInjectionToST();
        rerender?.();
    } catch (err) {
        notify?.(`好友回复失败：${err.message}`, 'error');
    }
    return true;
}
