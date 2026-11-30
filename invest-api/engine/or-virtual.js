// מעקב וירטואלי — היפוך בפתיחה (החלטת מאיר 30/11/2026; פרוטוקול research/daytrading: invest/docs/research/opening-reversal/PROTOCOL_B2-B4_v1.0.md).
// מעקב בלבד — אין פקודות ואין כסף. כללים קפואים מ-30/11/2026, נרשמים מ-1/12/2026:
//   B-מקורי: מחיר אחרון בנרות 5 דקות שנסגרו עד 09:25 מול סגירת אתמול מתואמת לדיבידנד ≤ −2% → קנייה במכרז הפתיחה, מכירה ב-10:00.
//   B3: אותו אות, ובאותו יום SPY ≤ −1% עד 09:25.
//   B5 (נוסף 30/11/2026, PROTOCOL_B5_v1.0.md): ביום ש-SPY ≤ −1% עד 09:25 — SPY עצמה, אותו ביצוע מדומה.
//   ביצוע מדומה: כניסה = הדפסת המכרז של הבורסה הראשית (תנאי O), יציאה = מחיר הקונה הטוב ב-10:00:00; השפעת מחיר 0/2/5/10 נ"ב לצד; עמלה 0.005$ למניה (מינ' 1$) × 1.3.
export const FROZEN = Object.freeze({ thr: -0.02, spyThr: -0.01, pmEnd: 565, exit: 600, notional: 20000, impact: [0, 2, 5, 10], decide: 2, start: '2026-12-01' });
export const PRIMARY = Object.freeze({ NASDAQ: ['Q', 'T'], NYSE: ['N'], ARCA: ['P'], BATS: ['Z'], AMEX: ['A'] });

export const lastCloseBefore = (d, end) => { let p = null; for (let i = 0; i < d.t.length && d.t[i] + 5 <= end; i++) p = d.c[i]; return p; };
export const pmChange = (d, prevAdj) => { const p = prevAdj > 0 ? lastCloseBefore(d, FROZEN.pmEnd) : null; return p != null ? p / prevAdj - 1 : null; };
export const adjPrev = (prevSplit, prevRaw, div) => prevSplit * (div > 0 && prevRaw > 0 ? 1 - div / prevRaw : 1);
export function auctionPrint(trades, listing){
  const op = trades.filter((z) => (z.c || []).includes('O') && z.p > 0), codes = PRIMARY[listing] || [];
  const prim = op.find((z) => codes.includes(z.x)); if (prim) return { px: prim.p, size: prim.s, x: prim.x, t: prim.t, how: 'primary' };
  if (!op.length) return null; const big = op.reduce((a, b) => (b.s > a.s ? b : a)); return { px: big.p, size: big.s, x: big.x, t: big.t, how: 'fallback' };
}
export function firstBid(quotes){
  const q = quotes.find((z) => z.bp > 0 && z.ap > z.bp);
  return q ? { bp: q.bp, bsShares: (q.bs || 0) * 100, ap: q.ap, hsBps: (q.ap - q.bp) / ((q.ap + q.bp) / 2) / 2 * 1e4 } : null;
}
const com = (sh) => 1.3 * Math.max(1, 0.005 * sh);
export function simulate(entry, exitBid, ref10){
  if (!(entry > 0) || !(exitBid > 0)) return null;
  const sh = Math.floor(FROZEN.notional / entry); if (sh < 1) return null;
  const net = Object.fromEntries(FROZEN.impact.map((s) => [s, sh * (exitBid * (1 - s / 1e4) - entry * (1 + s / 1e4)) - 2 * com(sh)]));
  return { shares: sh, net, grossPct: (ref10 > 0 ? ref10 : exitBid) / entry - 1 };
}
export function summary(records, rule){
  const tr = records.filter((r) => r.rules?.includes(rule) && r.sim); const n = tr.length; if (!n) return { n: 0, days: 0 };
  const v = tr.map((r) => r.sim.net[FROZEN.decide]), net = v.reduce((a, b) => a + b, 0), w = v.filter((x) => x > 0).reduce((a, b) => a + b, 0), l = -v.filter((x) => x <= 0).reduce((a, b) => a + b, 0);
  return { n, days: new Set(tr.map((r) => r.date)).size, net, exp: net / n, hit: v.filter((x) => x > 0).length / n, pf: l > 0 ? w / l : null };
}
