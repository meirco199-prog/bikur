// B3 — ניסיון הפרכה (invest/docs/research/volatile/PROTOCOL_B3X_v1.0.md). פונקציות טהורות: ביצוע במכרז/בציטוט עם מילוי חלקי ועלויות,
// Bootstrap לפי ימים, מדדי תיק. בלי רשת, בלי פקודות.

export const EXEC = Object.freeze({ auctionShare: 0.10, worseMin: 0.001, missExitPenalty: 0.005, perShare: 0.005, minCom: 1, feeMult: 1.3, maxPct: 0.01,
  sec: 27.8e-6, taf: 0.000166, tafMax: 8.30, hedgeBps: 2, sizes: Object.freeze([5000, 20000]), DECIDE_SIZE: 5000, maxPos: 5 });
export const ENTRIES = Object.freeze(['auc', 'q0930_05', 'q0930_30', 'q0931', 'q0932']);

const com = (sh, px) => sh <= 0 ? 0 : EXEC.feeMult * Math.min(Math.max(EXEC.minCom, EXEC.perShare * sh), EXEC.maxPct * sh * px);
const hs = (q) => (q.ap - q.bp) / ((q.ap + q.bp) / 2) / 2;

// כניסה: d = {auc:{px,size}, q0930_05:{bp,ap,bs,as}, ...}; מחזיר {sh, cost (דולרים ששולמו), avg} או {miss}
export function enter(d, how, notional){
  if (how === 'auc'){
    const a = d.auc; if (!a || !(a.px > 0)) return { miss: 'אין מכרז' };
    const want = Math.floor(notional / a.px), cap = Math.floor(EXEC.auctionShare * (a.size || 0)), sh = Math.min(want, cap);
    if (sh < 1) return { miss: 'מכרז קטן מדי' };
    return { sh, cost: sh * a.px, avg: a.px, partial: sh < want };
  }
  const q = d[how]; if (!q || !(q.bp > 0) || !(q.ap > q.bp)) return { miss: 'אין ציטוט' };
  const want = Math.floor(notional / q.ap); if (want < 1) return { miss: 'מחיר גבוה' };
  const top = Math.min(want, Math.max(0, q.as || 0)), rest = want - top, worse = q.ap * (1 + Math.max(2 * hs(q), EXEC.worseMin));
  const cost = top * q.ap + rest * worse;
  return { sh: want, cost, avg: cost / want, partial: rest > 0 };
}
// יציאה במחיר הקונה של 10:00 (או ציטוט עד 10:05); אחרת פתיחת נר 10:00 × (1 − 0.5%) ומסומן
export function exit(d, sh, min10Open){
  const q = d.q1000;
  if (q && q.bp > 0 && q.ap > q.bp){
    const top = Math.min(sh, Math.max(0, q.bs || 0)), rest = sh - top, worse = q.bp * (1 - Math.max(2 * hs(q), EXEC.worseMin));
    const val = top * q.bp + rest * worse; return { val, avg: val / sh, flag: rest > 0 ? 'חלקי' : null };
  }
  if (min10Open > 0){ const px = min10Open * (1 - EXEC.missExitPenalty); return { val: sh * px, avg: px, flag: 'בלי ציטוט' }; }
  return null;
}
// עסקה מלאה: נטו בדולרים ותשואה על הסכום שהושקע בפועל
export function trade(d, how, notional, min10Open){
  const e = enter(d, how, notional); if (e.miss) return { miss: e.miss };
  const x = exit(d, e.sh, min10Open); if (!x) return { miss: 'אין יציאה' };
  const fees = com(e.sh, e.avg) + com(e.sh, x.avg) + EXEC.sec * x.val + Math.min(EXEC.tafMax, EXEC.taf * e.sh);
  const net = x.val - e.cost - fees;
  return { sh: e.sh, inv: e.cost, net, ret: net / e.cost, gross: x.val / e.cost - 1, partial: e.partial, flag: x.flag };
}

// Bootstrap לפי ימים: values = מספר לכל יום אירוע. מחזיר {mean, lo, hi} (95%)
export function bootDays(values, B = 10000, seed = 17){
  const n = values.length; if (!n) return { mean: null, lo: null, hi: null, n: 0 };
  let s = seed; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const mean = values.reduce((a, b) => a + b, 0) / n, ms = [];
  for (let b = 0; b < B; b++){ let acc = 0; for (let i = 0; i < n; i++) acc += values[Math.floor(rnd() * n)]; ms.push(acc / n); }
  ms.sort((a, b) => a - b);
  return { mean, lo: ms[Math.floor(0.025 * B)], hi: ms[Math.floor(0.975 * B)], n };
}

// מדדי תיק מסדרת תשואות יומיות (ריבית דריבית): rf = תשואה יומית חסרת סיכון (מערך באותו אורך או מספר)
export function portStats(rets, rf = 0){
  const n = rets.length; if (!n) return null;
  let eq = 1, peak = 1, mdd = 0; for (const r of rets){ eq *= 1 + r; peak = Math.max(peak, eq); mdd = Math.min(mdd, eq / peak - 1); }
  const years = n / 252, cagr = eq ** (1 / years) - 1;
  const ex = rets.map((r, i) => r - (Array.isArray(rf) ? rf[i] : rf)), m = ex.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(ex.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1)), dd = Math.sqrt(ex.reduce((a, x) => a + Math.min(0, x) ** 2, 0) / n);
  return { cagr, sharpe: sd > 0 ? m / sd * Math.sqrt(252) : 0, sortino: dd > 0 ? m / dd * Math.sqrt(252) : 0, mdd, calmar: mdd < 0 ? cagr / -mdd : null, final: eq };
}

// β של מניה מול מדד: OLS על עד 60 תשואות יומיות שלפני היום
export function betaPrior(stockRows, idxRows, key, n = 60){
  const sI = stockRows.findIndex((r) => r[0] === key); if (sI < n + 1) return null;
  const im = new Map(idxRows.map((r, i) => [r[0], i])); const x = [], y = [];
  for (let j = sI - n; j < sI; j++){ const a = im.get(stockRows[j][0]), b = im.get(stockRows[j - 1][0]); if (a == null || b == null) continue; x.push(idxRows[a][4] / idxRows[b][4] - 1); y.push(stockRows[j][4] / stockRows[j - 1][4] - 1); }
  if (x.length < 40) return null;
  const mx = x.reduce((p, q) => p + q, 0) / x.length, my = y.reduce((p, q) => p + q, 0) / y.length; let c = 0, v = 0;
  for (let i = 0; i < x.length; i++){ c += (x[i] - mx) * (y[i] - my); v += (x[i] - mx) ** 2; }
  return v > 0 ? c / v : null;
}
