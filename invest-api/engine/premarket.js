// מחקר "המסחר המוקדם" (invest/docs/research/premarket/PROTOCOL_v1.0.md). פונקציות טהורות בלבד: מדדים עד 09:25, מחירים בזמנים קבועים,
// תיאור (חלק א'), כללי לונג (חלק ב'), עלויות לפי הבדיקה בפועל אצל מאיר. בלי רשת, בלי פקודות.

// יום = { t: [דקה מתחילת היום בשעון ניו יורק, תחילת הנר], o, h, l, c, v } — נרות 5 דקות, 04:00–16:00, ממוינים
const lastCloseBefore = (d, endMin) => { let p = null; for (let i = 0; i < d.t.length && d.t[i] + 5 <= endMin; i++) p = d.c[i]; return p; };
const firstIdxAt = (d, m, upTo = 960) => { for (let i = 0; i < d.t.length; i++) if (d.t[i] >= m && d.t[i] < upTo) return i; return -1; };

export const T = Object.freeze({ PM_END: 565, P0800: 480, E1: 555, OPEN: 570, E3: 600, EXIT: 955, CLOSE: 960 });

// מדדים שידועים עד 09:25. prevClose = סגירת אתמול; avgPmVol = ממוצע מחזור מוקדם ב-20 הימים הקודמים (או null)
// endMin = עד מתי מותר להשתמש בנרות (סגורים): 565 = 09:25 לכניסות מהפתיחה; 555 = 09:15 לכניסה E1 (תיקון v1.1)
export function features(d, prevClose, avgPmVol = null, endMin = T.PM_END){
  if (!(prevClose > 0)) return null;
  const pmPx = lastCloseBefore(d, endMin); if (pmPx == null) return null;
  let p8 = lastCloseBefore(d, Math.min(T.P0800, endMin));
  if (p8 == null){ const i = d.t.findIndex((m) => m < endMin); p8 = i >= 0 ? d.o[i] : null; }
  let pmVol = 0; for (let i = 0; i < d.t.length && d.t[i] + 5 <= endMin; i++) pmVol += d.v[i];
  const pm = pmPx / prevClose - 1, pm8 = p8 / prevClose - 1;
  return { pm, pm8, path: pm - pm8 >= 0 ? 'build' : 'fade', pmVol, relVol: avgPmVol > 0 ? pmVol / avgPmVol : null };
}

// מחירים בזמנים: E1 (09:15, מוקדם), פתיחה, 10:00, יציאה (15:55); VWAP מהפתיחה עד 10:00
export function prices(d){
  const i1 = firstIdxAt(d, T.E1, T.OPEN), iO = firstIdxAt(d, T.OPEN), i3 = firstIdxAt(d, T.E3), iX = firstIdxAt(d, T.EXIT);
  let pv = 0, vv = 0; for (let i = Math.max(0, iO); iO >= 0 && i < d.t.length && d.t[i] < T.E3; i++){ pv += (d.h[i] + d.l[i] + d.c[i]) / 3 * d.v[i]; vv += d.v[i]; }
  let iLast = -1; for (let i = 0; i < d.t.length; i++) if (d.t[i] < T.CLOSE) iLast = i;
  const exitPx = iX >= 0 ? d.o[iX] : (iLast >= 0 && d.t[iLast] >= T.OPEN ? d.c[iLast] : null);
  return { i1, iO, i3, iX: iX >= 0 ? iX : iLast, e1: i1 >= 0 ? d.o[i1] : null, open: iO >= 0 ? d.o[iO] : null, p10: i3 >= 0 ? d.o[i3] : null, vwap10: vv > 0 ? pv / vv : null, exit: exitPx };
}

// חלק א' — תשואות קטעים ליום אחד (null כשחסר מחיר)
export function segments(f, p, prevClose){
  const r = (a, b) => a > 0 && b > 0 ? b / a - 1 : null;
  return { pm: f.pm, path: f.path, e1ToOpen: r(p.e1, p.open), openTo10: r(p.open, p.p10), tenToClose: r(p.p10, p.exit), openToClose: r(p.open, p.exit), e1ToClose: r(p.e1, p.exit), gapToOpen: r(prevClose, p.open) };
}
export const PM_BUCKETS = Object.freeze([['≤−2%', -Infinity, -0.02], ['−2%..−0.5%', -0.02, -0.005], ['±0.5%', -0.005, 0.005], ['+0.5%..+2%', 0.005, 0.02], ['≥+2%', 0.02, Infinity]]);
export const bucketOf = (pm) => (PM_BUCKETS.find(([, a, b]) => pm >= a && pm < b) || PM_BUCKETS[4])[0];

// עלויות (פרוטוקול סעיף 5)
export const COST = Object.freeze({ notional: 20000, perShare: 0.005, minOrder: 1, feeMult: 1.3, bpsPre: 8, bpsRth: 2, bpsStop: 10 });
const com = (sh) => COST.feeMult * Math.max(COST.minOrder, COST.perShare * sh);

// חלק ב' — עסקה אחת. v = {dir:'up'|'down', thr, path:'build'|'fade'|'all', trend:'ma20'|'all', entry:'E1'|'E2'|'E3'|'E4', exit:'X1'|'X2'}
// side = 1 לונג (ברירת מחדל), −1 שורט (לידיעה בלבד). מחזיר {gross, net, grossPct, how} או null
export function trade(d, f, p, ctx, v, side = 1, costMult = 1){
  if (v.dir === 'up' ? !(f.pm >= v.thr) : !(f.pm <= -v.thr)) return null;
  if (v.path !== 'all' && f.path !== v.path) return null;
  if (v.trend === 'ma20' && !ctx.aboveMa20) return null;
  let iE, px, preEntry = false;
  if (v.entry === 'E1'){ iE = p.i1; px = p.e1; preEntry = true; }
  else if (v.entry === 'E2'){ iE = p.iO; px = p.open; }
  else { iE = p.i3; px = p.p10; if (v.entry === 'E4' && !(px > p.open && p.vwap10 != null && px > p.vwap10)) return null; }
  if (iE < 0 || !(px > 0) || p.iX < 0 || p.iX <= iE || !(p.exit > 0)) return null;
  let xp = p.exit, how = 'close';
  if (v.exit === 'X2'){
    const tgt = px * (1 + 0.02 * side), stp = px * (1 - 0.02 * side);
    for (let i = iE; i < p.iX; i++){
      const hitStop = side > 0 ? d.l[i] <= stp : d.h[i] >= stp, hitTgt = side > 0 ? d.h[i] >= tgt : d.l[i] <= tgt;
      if (hitStop){ xp = i > iE && (side > 0 ? d.o[i] < stp : d.o[i] > stp) ? d.o[i] : stp; how = 'stop'; break; }
      if (hitTgt){ xp = i > iE && (side > 0 ? d.o[i] > tgt : d.o[i] < tgt) ? d.o[i] : tgt; how = 'target'; break; }
    }
  }
  const sh = Math.floor(COST.notional / px); if (sh < 1) return null;
  const gross = side * sh * (xp - px);
  const bIn = preEntry ? COST.bpsPre : COST.bpsRth, bOut = COST.bpsRth + (how === 'stop' ? COST.bpsStop : 0);
  const slip = costMult * (bIn * px + bOut * xp) / 1e4 * sh;
  return { gross, net: gross - slip - costMult * (com(sh) + com(sh)), grossPct: side * (xp / px - 1), how };
}

export const GRID = Object.freeze(['up', 'down'].flatMap((dir) => [0.01, 0.02, 0.04].flatMap((thr) => ['build', 'fade', 'all'].flatMap((path) => ['ma20', 'all'].flatMap((trend) =>
  ['E1', 'E2', 'E3', 'E4'].flatMap((entry) => ['X1', 'X2'].map((exit) => Object.freeze({ dir, thr, path, trend, entry, exit, k: `${dir}${thr * 100}%_${path}_${trend}_${entry}_${exit}` }))))))));

// סטטיסטיקה: עסקאות [{key, net, gross, grossPct}] → n, תוחלת נטו, PF, גולמי %, t לפי ימים, p חד-צדדי בדגימה חוזרת של ימים
export function stats(tr, { boot = 0, seed = 11 } = {}){
  const n = tr.length; if (!n) return { n: 0 };
  const net = tr.reduce((a, x) => a + x.net, 0), win = tr.filter((x) => x.net > 0), w = win.reduce((a, x) => a + x.net, 0), l = -tr.filter((x) => x.net <= 0).reduce((a, x) => a + x.net, 0);
  const byDay = new Map(); for (const x of tr) byDay.set(x.key, (byDay.get(x.key) || 0) + x.net);
  const days = [...byDay.values()], m = days.reduce((a, b) => a + b, 0) / days.length, sd = Math.sqrt(days.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, days.length - 1));
  const out = { n, exp: net / n, pf: l > 0 ? w / l : Infinity, hit: win.length / n, grossPct: tr.reduce((a, x) => a + x.grossPct, 0) / n, t: sd > 0 ? m / (sd / Math.sqrt(days.length)) : 0, days: days.length };
  if (boot){
    let s = seed; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
    const c = days.map((x) => x - m); let ge = 0;
    for (let b = 0; b < boot; b++){ let acc = 0; for (let i = 0; i < c.length; i++) acc += c[Math.floor(rnd() * c.length)]; if (acc / c.length >= m) ge++; }
    out.p = (ge + 1) / (boot + 1);
  }
  return out;
}
export function holm(ps){ const idx = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]), out = new Array(ps.length); let run = 0; idx.forEach(([p, i], r) => { run = Math.max(run, Math.min(1, (ps.length - r) * p)); out[i] = run; }); return out; }
export const period = (key) => key <= 20221231 ? 'dev' : key <= 20241231 ? 'val' : 'test';
