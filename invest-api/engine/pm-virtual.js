// מעקב וירטואלי (מסלול ג', החלטת מאיר 30/11/2026) אחרי הגרסה up4%_build_all_E4_X1 ממחקר המסחר המוקדם (ענף research/daytrading,
// invest/docs/research/premarket). מעקב בלבד — אין פקודות, אין כסף. כל הפרמטרים קפואים כמו במקור (v1.0, בלי שינוי):
//   אות: שינוי עד 09:25 (נרות 5 דקות שנסגרו עד 09:25) מול סגירת אתמול ≥ +4%, והמסלול "נבנה" (09:25 מול 08:00 ≥ 0)
//   כניסה: 10:00 (העסקה הראשונה מ-10:00), רק אם המחיר מעל הפתיחה ומעל ה-VWAP של 09:30–10:00. יציאה: 15:55.
//   עלויות: 2 נ"ב לצד + עמלה קבועה (0.005$ למניה, מינימום 1$) × 1.3. עסקה של 20,000$.
export const FROZEN = Object.freeze({ variant: 'up4%_build_all_E4_X1', thr: 0.04, pmEnd: 565, ref: 480, entry: 600, exit: 955, open: 570, bps: 2, notional: 20000 });
// מניות: רשימת 2026 של המחקר (60 הנזילות ב-S&P 500 לפי מחזור סוף 2025) — קפואה
export const UNIVERSE = Object.freeze(['TSLA', 'NVDA', 'AAPL', 'AMD', 'MSFT', 'AMZN', 'META', 'GOOGL', 'AVGO', 'PLTR', 'GOOG', 'MU', 'ORCL', 'NFLX', 'HOOD', 'LLY', 'INTC', 'COIN', 'UNH', 'JPM', 'APP', 'COST', 'BRK-B', 'V', 'SNDK', 'WMT', 'BAC', 'CRM', 'AMAT', 'GEV', 'GS', 'XOM', 'LRCX', 'JNJ', 'UBER', 'CAT', 'BA', 'MA', 'QCOM', 'PG', 'CSCO', 'BKNG', 'HD', 'PFE', 'TXN', 'C', 'WFC', 'IBM', 'WDC', 'NOW', 'ADBE', 'GE', 'ABBV', 'MRK', 'CVX', 'KLAC', 'CRWD', 'LIN', 'CVNA', 'VZ']);

const lastCloseBefore = (d, end) => { let p = null; for (let i = 0; i < d.t.length && d.t[i] + 5 <= end; i++) p = d.c[i]; return p; };
const firstAt = (d, m) => { for (let i = 0; i < d.t.length; i++) if (d.t[i] >= m) return i; return -1; };
// d = נרות 5 דקות של יום אחד: {t: דקה מתחילת היום בשעון ניו יורק, o, h, l, c, v}. מחזיר תיעוד מלא של היום למניה (גם כשאין אות)
export function evaluate(d, prevClose){
  const F = FROZEN, rec = { pm: null, pm8: null, path: null, signal: false, entry: null, exit: null, open: null, vwap: null, why: '' };
  if (!(prevClose > 0)) return { ...rec, why: 'אין סגירת אתמול' };
  const pmPx = lastCloseBefore(d, F.pmEnd); if (pmPx == null) return { ...rec, why: 'אין מסחר מוקדם' };
  let p8 = lastCloseBefore(d, F.ref); if (p8 == null){ const i = d.t.findIndex((m) => m < F.pmEnd); p8 = i >= 0 ? d.o[i] : pmPx; }
  rec.pm = pmPx / prevClose - 1; rec.pm8 = p8 / prevClose - 1; rec.path = rec.pm - rec.pm8 >= 0 ? 'build' : 'fade';
  if (!(rec.pm >= F.thr)) return { ...rec, why: 'שינוי מוקדם מתחת ל-4%' };
  if (rec.path !== 'build') return { ...rec, why: 'המסלול נמוג' };
  const iO = firstAt(d, F.open), iE = firstAt(d, F.entry), iX = firstAt(d, F.exit);
  if (iO < 0 || iE < 0) return { ...rec, why: 'אין מחיר בפתיחה או ב-10:00' };
  let pv = 0, vv = 0; for (let i = iO; i < d.t.length && d.t[i] < F.entry; i++){ pv += (d.h[i] + d.l[i] + d.c[i]) / 3 * d.v[i]; vv += d.v[i]; }
  rec.open = d.o[iO]; rec.vwap = vv > 0 ? pv / vv : null; const px = d.o[iE];
  if (!(px > rec.open && rec.vwap != null && px > rec.vwap)) return { ...rec, why: 'ב-10:00 לא מעל הפתיחה וה-VWAP' };
  let xp = iX >= 0 ? d.o[iX] : null; if (xp == null){ let j = -1; for (let i = 0; i < d.t.length; i++) if (d.t[i] < 960) j = i; xp = j >= 0 && d.t[j] >= F.entry ? d.c[j] : null; }
  if (!(xp > 0)) return { ...rec, why: 'אין מחיר יציאה' };
  const sh = Math.floor(F.notional / px), com = (n) => 1.3 * Math.max(1, 0.005 * n);
  const gross = sh * (xp - px), cost = F.bps / 1e4 * sh * (px + xp) + com(sh) + com(sh);
  return { ...rec, signal: true, entry: px, exit: xp, shares: sh, gross, cost, net: gross - cost, grossPct: xp / px - 1, why: 'אות' };
}
export function summary(log){
  const tr = log.filter((x) => x.signal); const n = tr.length; if (!n) return { n: 0 };
  const net = tr.reduce((a, x) => a + x.net, 0), w = tr.filter((x) => x.net > 0).reduce((a, x) => a + x.net, 0), l = -tr.filter((x) => x.net <= 0).reduce((a, x) => a + x.net, 0);
  return { n, net, exp: net / n, hit: tr.filter((x) => x.net > 0).length / n, pf: l > 0 ? w / l : null, grossPct: tr.reduce((a, x) => a + x.grossPct, 0) / n };
}
