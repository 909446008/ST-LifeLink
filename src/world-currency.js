/**
 * ST-LifeLink · L10 世界观货币显示（纯函数，零依赖）
 *
 * 账本永远只存基准单位数值；本模块只负责把基准数值拆成面额显示、以及票证（粮票 / 肉票等）
 * 的清单与流水行文本。票证不参与余额换算，也不进入 formatCurrencyAmount。
 */

function round2(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function formatNumber(n) {
    const r = round2(n);
    if (Object.is(r, -0) || r === 0) return '0';
    if (Number.isInteger(r)) return String(r);
    return r.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * 按 rateToBase 从大到小贪心拆面额，返回形如 `12 金 3 银 45 铜` 的显示文本。
 * - 内部按「分」（×100 四舍五入）做整数运算，避免浮点误差丢精度；
 * - 负数符号在最前；0 返回 `0 <base>`；面额缺失 / 为空回退 `${amountBase} ${base}`；
 * - 面额不足以表示的余数按基准单位补在末尾（不丢弃精度）。
 */
export function formatCurrencyAmount(amountBase, currencySystem, { separator = ' ' } = {}) {
    const cs = currencySystem && typeof currencySystem === 'object' ? currencySystem : {};
    const base = String(cs.base ?? '').trim();
    const sep = String(separator ?? '');
    let amt = Number(amountBase);
    if (!Number.isFinite(amt)) amt = 0;

    const denoms = [];
    if (Array.isArray(cs.denominations)) {
        for (const d of cs.denominations) {
            if (!d || typeof d !== 'object') continue;
            const name = String(d.name ?? d.symbol ?? d.id ?? '').trim();
            const rate = Number(d.rateToBase);
            if (!name || !Number.isFinite(rate) || rate <= 0) continue;
            const rateCents = Math.round(rate * 100);
            if (rateCents <= 0) continue;
            denoms.push({ name, rateCents, rate });
        }
    }

    if (!denoms.length) {
        const numText = formatNumber(amt);
        return base ? `${numText}${sep}${base}` : numText;
    }

    denoms.sort((a, b) => b.rateCents - a.rateCents || b.rate - a.rate);

    const negative = amt < 0;
    let remaining = Math.round(Math.abs(amt) * 100);
    if (!Number.isFinite(remaining) || remaining < 0) remaining = 0;

    const counts = [];
    for (const d of denoms) {
        const count = Math.floor(remaining / d.rateCents);
        counts.push(count);
        if (count > 0) remaining -= count * d.rateCents;
    }

    // 最小面额恰为 1 基准单位时，把不足一面额的余数并入该面额，保留小数精度
    const lastIdx = denoms.length - 1;
    if (remaining > 0 && denoms[lastIdx].rateCents === 100) {
        counts[lastIdx] += remaining / 100;
        remaining = 0;
    }

    const parts = [];
    for (let i = 0; i < denoms.length; i++) {
        if (counts[i] > 0) parts.push(`${formatNumber(counts[i])}${sep}${denoms[i].name}`);
    }

    if (remaining > 0) {
        const remText = `${formatNumber(remaining / 100)}${base ? `${sep}${base}` : ''}`;
        parts.push(remText);
    }

    if (!parts.length) return base ? `0${sep}${base}` : '0';
    const body = parts.join(sep);
    return negative ? `-${body}` : body;
}

/**
 * 基准单位简单显示：`1,234 铜`（千分位，最多两位小数，负数符号在前）
 */
export function formatBaseAmount(amountBase, currencySystem) {
    const base = String(currencySystem?.base ?? '').trim();
    let amt = Number(amountBase);
    if (!Number.isFinite(amt)) amt = 0;
    const r = round2(amt);
    const neg = r < 0;
    const fixed = Math.abs(r).toFixed(2);
    const [intPart, decRaw] = fixed.split('.');
    const intWithSep = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const dec = decRaw.replace(/0+$/, '');
    const isZero = intPart === '0' && !dec;
    const numText = `${neg && !isZero ? '-' : ''}${intWithSep}${dec ? `.${dec}` : ''}`;
    return base ? `${numText} ${base}` : numText;
}

/** 只返回票证清单（副本），绝不参与余额换算 */
export function listVouchers(currencySystem) {
    const list = Array.isArray(currencySystem?.vouchers) ? currencySystem.vouchers : [];
    const out = [];
    const seen = new Set();
    for (const v of list) {
        if (!v || typeof v !== 'object') continue;
        const name = String(v.name ?? '').trim();
        if (!name) continue;
        let id = String(v.id ?? '').trim() || `voucher_${out.length + 1}`;
        while (seen.has(id)) id = `${id}_2`;
        seen.add(id);
        out.push({
            id,
            name,
            scope: String(v.scope ?? '').trim(),
            notes: String(v.notes ?? '').trim(),
            exchangeable: v.exchangeable === true,
        });
    }
    return out;
}

/**
 * 把票证余额汇总成钱包展示行（只做文本，不参与余额换算）。
 * 兼容两种入参：
 * - 数组：[{ id?, name, scope?, notes?, unit?, balance }]
 * - 对象映射：{ [id]: number | { name?, scope?, notes?, unit?, balance } }
 * 返回 [{ id, name, scope, notes, balance, text }]，余额 <= 0 或非法项跳过。
 */
export function summarizeVouchers(voucherBalances) {
    const lines = [];
    const push = (id, raw) => {
        if (raw === null || raw === undefined) return;
        let name = '';
        let scope = '';
        let notes = '';
        let unit = '张';
        let balance = NaN;
        if (typeof raw === 'number') {
            balance = raw;
            name = String(id ?? '').trim();
        } else if (typeof raw === 'object') {
            name = String(raw.name ?? id ?? '').trim();
            scope = String(raw.scope ?? '').trim();
            notes = String(raw.notes ?? '').trim();
            unit = String(raw.unit ?? '张').trim();
            balance = Number(raw.balance ?? raw.amount ?? raw.count);
        } else {
            return;
        }
        if (!name || !Number.isFinite(balance) || balance <= 0) return;
        const balText = formatNumber(balance);
        const text = `${name} ${balText}${unit ? ` ${unit}` : ''}${scope ? `（${scope}）` : ''}${notes ? ` ${notes}` : ''}`;
        lines.push({ id: String(id ?? name), name, scope, notes, balance, text });
    };
    if (Array.isArray(voucherBalances)) {
        voucherBalances.forEach((item, i) => push(item?.id ?? `v_${i + 1}`, item));
    } else if (voucherBalances && typeof voucherBalances === 'object') {
        for (const [k, v] of Object.entries(voucherBalances)) push(k, v);
    }
    return lines;
}
