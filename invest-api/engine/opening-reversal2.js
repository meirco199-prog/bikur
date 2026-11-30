// היפוך בפתיחה שלב 2 (invest/docs/research/opening-reversal/PROTOCOL_B2-B4_v1.0.md). פונקציות טהורות: הדפסת מכרז הפתיחה, יציאה במחיר קונה,
// עסקה עם השפעת מחיר, β מהעבר בלבד, Fama-MacBeth עם Newey-West, ריכוז רווחים, חלוקת הון יומית. בלי רשת, בלי פקודות.

export const IMPACT = Object.freeze([0, 2, 5, 10]);
export const DECIDE = 2;                                   // תרחיש ההחלטה (נ"ב לצד)
export const PRIMARY = Object.freeze({ NASDAQ: ['Q', 'T'], NYSE: ['N'], ARCA: ['P'], BATS: ['Z'], AMEX: ['A'] });
const com = (sh) => 1.3 * Math.max(1, 0.005 * sh);

// הדפסת מכרז: trades = [{t (ms), x, p, s, c[]}] ממוינות. listing = 'NASDAQ'|'NYSE'|... או null. מחזיר {px, size, x, t, how:'primary'|'fallback'} או null
export function auctionPrint(trades, listing){
  const op = trades.filter((z) => (z.c || []).includes('O') && z.p > 0);
  const codes = PRIMARY[listing] || [];
  const prim = op.find((z) => codes.includes(z.x));
  if (prim) return { px: prim.p, size: prim.s, x: prim.x, t: prim.t, how: 'primary' };
  if (!op.length) return null;
  const big = op.reduce((a, b) => (b.s > a.s ? b : a));
  return { px: big.p, size: big.s, x: big.x, t: big.t, how: 'fallback' };
}
// הציטוט התקין הראשון: {bp, bsShares, ap, hsBps} או null
export function firstBid(quotes){
  const q = quotes.find((z) => z.bp > 0 && z.ap > z.bp);
  return q ? { bp: q.bp, bsShares: (q.bs || 0) * 100, ap: q.ap, hsBps: (q.ap - q.bp) / ((q.ap + q.bp) / 2) / 2 * 1e4 } : null;
}
// עסקה: כניסה במכרז × (1+s), יציאה במחיר קונה × (1−s), עמלות. ref10 = עסקה ראשונה ב-10:00 (לתשואה הגולמית)
export function tradeMOO(entry, exitBid, s, notional = 20000, ref10 = null){
  if (!(entry > 0) || !(exitBid > 0)) return null;
  const sh = Math.floor(notional / entry); if (sh < 1) return null;
  const pin = entry * (1 + s / 1e4), pout = exitBid * (1 - s / 1e4);
  return { sh, net: sh * (pout - pin) - 2 * com(sh), grossPct: (ref10 > 0 ? ref10 : exitBid) / entry - 1 };
}
// β מהעבר בלבד: לכל אינדקס i — cov/var על עד `win` תצפיות קודמות (מינימום minObs), אחרת null
export function rollingBeta(x, m, win = 250, minObs = 120){
  const out = [];
  for (let i = 0; i < x.length; i++){
    const a = Math.max(0, i - win), n = i - a; if (n < minObs){ out.push(null); continue; }
    let sx = 0, sm = 0; for (let j = a; j < i; j++){ sx += x[j]; sm += m[j]; }
    const mx = sx / n, mm = sm / n; let c = 0, v = 0; for (let j = a; j < i; j++){ c += (x[j] - mx) * (m[j] - mm); v += (m[j] - mm) ** 2; }
    out.push(v > 0 ? c / v : null);
  }
  return out;
}
// ממוצע סדרה עם t של Newey-West
export function nwMean(z, L = 5){
  const n = z.length; if (n < 3) return { mean: null, t: null, n };
  const m = z.reduce((a, b) => a + b, 0) / n, u = z.map((v) => v - m);
  let S = u.reduce((a, v) => a + v * v, 0) / n;
  for (let l = 1; l <= L; l++){ let g = 0; for (let i = l; i < n; i++) g += u[i] * u[i - l]; S += 2 * (1 - l / (L + 1)) * g / n; }
  const se = Math.sqrt(S / n); return { mean: m, t: se > 0 ? m / se : null, n };
}
// שיפוע OLS בחתך (y על x) ושיפועים נפרדים ל-x>0 ול-x<0 (y = a + bU·max(x,0) + bD·min(x,0))
export function csSlope(x, y){
  const n = x.length; if (n < 3) return null;
  const mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n; let sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++){ sxx += (x[i] - mx) ** 2; sxy += (x[i] - mx) * (y[i] - my); }
  return sxx > 0 ? sxy / sxx : null;
}
export function csPiecewise(x, y){
  const n = x.length; if (n < 4) return null;
  const u = x.map((v) => Math.max(v, 0)), d = x.map((v) => Math.min(v, 0));
  const mean = (a) => a.reduce((p, q) => p + q, 0) / n, mu = mean(u), md = mean(d), my = mean(y);
  let suu = 0, sdd = 0, sud = 0, suy = 0, sdy = 0;
  for (let i = 0; i < n; i++){ const a = u[i] - mu, b = d[i] - md, c = y[i] - my; suu += a * a; sdd += b * b; sud += a * b; suy += a * c; sdy += b * c; }
  const det = suu * sdd - sud * sud; if (!(Math.abs(det) > 1e-18) || suu === 0 || sdd === 0) return null;
  return { up: (suy * sdd - sdy * sud) / det, down: (sdy * suu - suy * sud) / det };
}
// ריכוז: חלק הרווח מ-k הימים הטובים, והסכום בלעדיהם. daily = [[key, pnl]]
export function concentration(daily, k = 5){
  const tot = daily.reduce((a, d) => a + d[1], 0), top = [...daily].sort((a, b) => b[1] - a[1]).slice(0, k), topSum = top.reduce((a, d) => a + d[1], 0);
  return { total: tot, topSum, topShare: tot !== 0 ? topSum / tot : null, without: tot - topSum, topDays: top.map((d) => d[0]) };
}
// חלוקת הון יומית שווה בין האותות (עד cap לעסקה)
export const perTradeNotional = (capital, nSignals, cap = 20000) => nSignals > 0 ? Math.min(cap, capital / nSignals) : 0;
