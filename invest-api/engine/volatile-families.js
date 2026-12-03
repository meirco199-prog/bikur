// מניות תנודתיות — משפחות האסטרטגיה בגרסת הבסיס הקפואה (PROTOCOL_v1.0 סעיף 3). מחקר בלבד: פונקציות טהורות, בלי רשת, בלי פקודות.
// עסקה מוחזרת: {tIn, tOut (מספר ממוין: key*1e4 + דקה), pxIn, pxOut (גולמי), ret (גולמי, יחסי), pre, stopExit, path?: [[key, ret]]}
import * as DT from './daytrading.js';

export const SLOTS = 5;                    // עד 5 פוזיציות בו-זמנית, 20,000$ כל אחת (חלק 0.2 מההון)
const SLOT = 1 / SLOTS;
const T = (k, min) => k * 1e4 + min;

// ---------- הכנת יום של מניה (נרות דקה גולמיים) ----------
// מחזיר {k, rth:{t(sec),o,h,l,c,v} 09:30–16:00, pm:{...} 04:00–09:30, prevClose (גולמי), prevIdx, daily (מתואם, מוכפל לבסיס של אתמול), di}
export function prepSymbolDay(ctx, s, k, minute){
  const d = minute.get(k), S = ctx.stock[s]; if (!d || !S) return null;
  const j = S.idx.get(k), rj = S.ridx.get(k); if (j == null || rj == null || j < 1 || rj < 1) return null;
  const prevRaw = S.raw[rj - 1][4], prevAdj = S.daily[j - 1][4], f = prevRaw / prevAdj;
  if (!(f > 0)) return null;
  const rth = { t: [], o: [], h: [], l: [], c: [], v: [] }, pm = { t: [], o: [], h: [], l: [], c: [], v: [] };
  for (let i = 0; i < d.t.length; i++){ const x = d.t[i] >= 570 ? rth : pm; x.t.push(d.t[i]); x.o.push(d.o[i]); x.h.push(d.h[i]); x.l.push(d.l[i]); x.c.push(d.c[i]); x.v.push(d.v[i]); }
  if (rth.t.length < 200) return null;          // יום מקוצר או חסר — בלי מסחר
  // נרות יומיים עד אתמול, בבסיס המחיר של אתמול (כדי להתאים לנרות הדקה הגולמיים של היום)
  const hist = S.daily.slice(Math.max(0, j - 260), j).map((r) => ({ key: r[0], o: r[1] * f, h: r[2] * f, l: r[3] * f, c: r[4] * f, v: r[5] / f }));
  return { s, k, rth, pm, prevClose: prevRaw, hist, todayRaw: S.raw[rj], todayAdjRet: S.daily[j][4] / S.daily[j - 1][4] - 1 };
}

// ---------- קיבולת חשבון: עד 5 פוזיציות פתוחות; לפי זמן כניסה, ואז לפי מקום ביקום ----------
export function capacity(trades, slots = SLOTS){
  const tr = [...trades].sort((a, b) => a.tIn - b.tIn || a.rank - b.rank || (a.s < b.s ? -1 : 1));
  const open = [], keep = [];
  for (const t of tr){
    for (let i = open.length - 1; i >= 0; i--) if (open[i] <= t.tIn) open.splice(i, 1);
    if (open.length >= slots) continue;
    open.push(t.tOut); keep.push(t);
  }
  return keep;
}

const mk = (o) => ({ slot: SLOT, pre: false, stopExit: false, ...o });
const firstAt = (x, min) => { for (let i = 0; i < x.t.length; i++) if (x.t[i] >= min) return i; return -1; };
const lastBefore = (x, min) => { let p = -1; for (let i = 0; i < x.t.length && x.t[i] < min; i++) p = i; return p; };

// ---------- משפחה 1: מסחר יומי — 6 האסטרטגיות (daytrading.js), בסיס: כניסה בנר שמסתיים מ-10:00, סטופ מבני, יעד 2R, יציאה בסוף היום ----------
function dtState(ctx, s){ ctx.dt ||= {}; return (ctx.dt[s] ||= { st: DT.indState(), cumHist: [], lastK: 0 }); }
function daytrading(ctx, day){
  const S = dtState(ctx, day.s), r = day.rth, base = 1e6;              // שניות מדומות: יום אחד, 09:30 = base
  const m = { t: r.t.map((x) => base + (x - 570) * 60), o: r.o, h: r.h, l: r.l, c: r.c, v: r.v };
  const d = { key: day.k, i0: 0, i1: m.t.length, open: base, close: base + (r.t[r.t.length - 1] >= 900 ? 390 : 210) * 60 };
  const b5 = DT.bars5(m, d), ind = b5.map((b) => DT.indUpdate(S.st, b));
  let pv = 0, vv = 0, cv = 0; const vwap = [], cum = new Float64Array(80).fill(NaN);
  for (let i = 0; i < b5.length; i++){ pv += b5[i].tpv; vv += b5[i].v; vwap.push(vv > 0 ? pv / vv : NaN); cv += b5[i].v; if (b5[i].k < 80) cum[b5[i].k] = cv; }
  const rvol = b5.map((b) => { const xs = S.cumHist.map((h) => h[b.k]).filter(Number.isFinite); return xs.length >= 10 ? cum[b.k] / (xs.reduce((a, x) => a + x, 0) / xs.length) : NaN; });
  for (let q = 1; q < 80; q++) if (!Number.isFinite(cum[q]) && Number.isFinite(cum[q - 1])) cum[q] = cum[q - 1];
  S.cumHist.push(cum); if (S.cumHist.length > 20) S.cumHist.shift();
  if (!day.trade) return null;
  const dc = DT.dailyCtx(day.hist, day.hist.length);
  if (!dc || !ind.length || !ind[ind.length - 1].warm || b5.length < 20) return null;
  const sig = DT.signals(b5, ind, vwap, rvol, dc, d.open), out = [];
  const lastEntry = Math.min(d.open + 5.5 * 3600, d.close - 1800), t0 = d.open + 30 * 60;
  for (const name of DT.STRATS){
    const g = sig[name].find((x) => x.fixedTime ? b5[x.i].end === t0 : b5[x.i].end >= t0);
    if (!g || b5[g.i].end > lastEntry) continue;
    let iE = b5[g.i].i1; while (iE < d.i1 && m.t[iE] < b5[g.i].end) iE++;
    if (iE >= d.i1) continue;
    const entry = m.o[iE], atr = ind[g.i].atr, stop = DT.normStop(entry, g.stop, atr, 's');
    if (stop == null || !(atr > 0)) continue;
    const x = DT.simulateExit(m, [d], 0, iE, entry, stop, atr, DT.VARIANTS[0][1]);
    const px = x.fills.reduce((a, [fr, p]) => a + fr * p, 0);
    out.push(mk({ sub: name, tIn: T(day.k, r.t[iE]), tOut: T(day.k, 570 + Math.round((x.tExit - base) / 60)), pxIn: entry, pxOut: px, ret: px / entry - 1, stopExit: x.kind === 'stop' }));
  }
  return out;
}


// ---------- עזרי נרות דקה ----------
const openIdx = (r, min) => firstAt(r, min);                       // הנר הראשון מ-min
const pxOpenAt = (r, min) => { const i = firstAt(r, min); return i < 0 ? null : { i, px: r.o[i], t: r.t[i] }; };
function pmLast(day, endMin){ const p = day.pm; let px = null; for (let i = 0; i < p.t.length && p.t[i] + 1 <= endMin; i++) px = p.c[i]; return px; }
function walkBracket(r, i0, entry, tgt, stp, tLimit, fromNext = false){   // סטופ קודם באותה דקה
  for (let i = fromNext ? i0 + 1 : i0; i < r.t.length; i++){
    if (tLimit != null && r.t[i] >= tLimit) return { px: r.o[i], t: r.t[i], why: 'time' };
    if (stp != null && r.l[i] <= stp) return { px: Math.min(stp, r.o[i]), t: r.t[i], why: 'stop' };
    if (tgt != null && r.h[i] >= tgt) return { px: Math.max(tgt, r.o[i]), t: r.t[i], why: 'target' };
  }
  const j = r.t.length - 1; return { px: r.c[j], t: r.t[j] + 1, why: 'eod' };
}
const tr = (day, iIn, pxIn, x, extra = {}) => mk({ tIn: T(day.k, day.rth.t[iIn] ?? 570), tOut: T(day.k, x.t), pxIn, pxOut: x.px, ret: x.px / pxIn - 1, stopExit: x.why === 'stop', ...extra });

// ---------- משפחות תוך-יומיות (כל אחת: גרסת הבסיס) ----------
// B — היפוך בפתיחה: שינוי עד 09:25 ≤ −2% → קנייה בפתיחה, מכירה ב-10:00 (or-virtual.js FROZEN)
function famB(ctx, day, needSpy){
  if (!day.trade) return null;
  const p = pmLast(day, 565); if (p == null || !(p / day.prevClose - 1 <= -0.02)) return null;
  if (needSpy){ const q = ctx.spyPm.get(day.k); if (!(q <= -0.01)) return null; }
  const r = day.rth, e = pxOpenAt(r, 570), x = pxOpenAt(r, 600); if (!e || !x || e.t > 575) return null;
  return { ...tr(day, e.i, e.px, { px: x.px, t: x.t, why: 'time' }), pm: p / day.prevClose - 1 };   // pm — לאבחון בלבד
}
// מסלול ג' — עלייה של 4%+ שנבנית (pm-virtual.js FROZEN): כניסה ב-10:00 אם מעל הפתיחה ומעל VWAP, יציאה ב-15:55
function famC(ctx, day){
  if (!day.trade) return null;
  const pm = pmLast(day, 565); if (pm == null) return null;
  const PM = pm / day.prevClose - 1; if (!(PM >= 0.04)) return null;
  let p8 = pmLast(day, 480); if (p8 == null){ const i = day.pm.t.findIndex((t) => t + 1 <= 565); p8 = i >= 0 ? day.pm.o[i] : null; }
  if (p8 == null || !(PM - (p8 / day.prevClose - 1) >= 0)) return null;
  const r = day.rth, o = pxOpenAt(r, 570), e = pxOpenAt(r, 600); if (!o || !e) return null;
  let pv = 0, vv = 0; for (let i = 0; i < r.t.length && r.t[i] < 600; i++){ pv += (r.h[i] + r.l[i] + r.c[i]) / 3 * r.v[i]; vv += r.v[i]; }
  if (!(vv > 0) || !(e.px > o.px && e.px > pv / vv)) return null;
  const x = pxOpenAt(r, 955) || { px: r.c[r.t.length - 1], t: r.t[r.t.length - 1] + 1 };
  return tr(day, e.i, e.px, { px: x.px, t: x.t, why: 'time' });
}
// אירוע (תחליף לדוח רבעוני, event-edge H1 gap2%_held_1000): פער פתיחה ≥ +2% ומחזור לפני הפתיחה ≥ פי 3 מהממוצע של 20 הימים → אם ב-10:00 המחיר ≥ הפתיחה: קנייה ב-10:00, מכירה ב-15:55
function famEvent(ctx, day){
  ctx.pmv ||= {}; const h = (ctx.pmv[day.s] ||= []);
  const v = day.pm.v.reduce((a, b) => a + b, 0), avg = h.length >= 20 ? h.reduce((a, b) => a + b, 0) / h.length : null;
  h.push(v); if (h.length > 20) h.shift();
  if (!day.trade || avg == null || !(v >= 3 * avg)) return null;
  const r = day.rth, o = pxOpenAt(r, 570), e = pxOpenAt(r, 600); if (!o || !e || o.t > 575) return null;
  if (!(o.px / day.prevClose - 1 >= 0.02) || !(e.px >= o.px)) return null;
  const x = pxOpenAt(r, 955) || { px: r.c[r.t.length - 1], t: r.t[r.t.length - 1] + 1 };
  return tr(day, e.i, e.px, { px: x.px, t: x.t, why: 'time' });
}
// בוט 4 (amit4-open.js, T5-d0.5-g1.5-s1-N2): ב-5 הדקות הראשונות, קנייה ממתינה ברצועת בולינגר התחתונה (20 סגירות קודמות, 2σ) × 0.995; יעד +1.5%, סטופ −1%, יציאה אחרי 2 דקות
function famBot4(ctx, day){
  if (!day.trade) return null;
  const c = [...day.pm.c, ...day.rth.c], off = day.pm.c.length, r = day.rth;
  for (let i = 0; i < r.t.length && r.t[i] < 575; i++){
    const g = off + i; if (g < 20) continue;
    let m = 0; for (let j = g - 20; j < g; j++) m += c[j]; m /= 20; let vv = 0; for (let j = g - 20; j < g; j++) vv += (c[j] - m) ** 2;
    const px = (m - 2 * Math.sqrt(vv / 20)) * 0.995; if (!(px > 0) || !(r.l[i] <= px)) continue;
    const entry = Math.min(px, r.o[i]);
    for (let j = i + 1; j < r.t.length; j++){
      if (r.l[j] <= entry * 0.99) return tr(day, i, entry, { px: Math.min(entry * 0.99, r.o[j]), t: r.t[j], why: 'stop' });
      if (r.h[j] >= entry * 1.015) return tr(day, i, entry, { px: Math.max(entry * 1.015, r.o[j]), t: r.t[j], why: 'target' });
      if (r.t[j] + 1 - r.t[i] >= 2) return tr(day, i, entry, { px: r.c[j], t: r.t[j] + 1, why: 'time' });
    }
    return null;
  }
  return null;
}
// נרות 5 דקות של היום (שעות רגילות)
function b5of(r){ const out = []; let cur = null; for (let i = 0; i < r.t.length; i++){ const k = Math.floor((r.t[i] - 570) / 5); if (!cur || cur.k !== k){ if (cur) out.push(cur); cur = { k, o: r.o[i], h: r.h[i], l: r.l[i], c: r.c[i], v: r.v[i], i0: i, i1: i + 1, t: 570 + k * 5 }; } else { cur.h = Math.max(cur.h, r.h[i]); cur.l = Math.min(cur.l, r.l[i]); cur.c = r.c[i]; cur.v += r.v[i]; cur.i1 = i + 1; } } if (cur) out.push(cur); return out; }
// קנייה בקריסה חדה (research.js F-reclaim-n3-d12-full, מותאם למניות): נר 5 דקות שהשפל שלו ≥ 12% מתחת לשיא 3 הנרות הקודמים, מחזור ≥ פי 3 מממוצע 48 הנרות הקודמים, סגירה בחצי התחתון;
// כניסה אחרי הנר הירוק הראשון (עד 6 נרות), סטופ בשפל, יעד = השיא הקודם; יציאה בסוף היום (במקום 24 שעות — אין החזקה ללילה)
function famFlash(ctx, day){
  ctx.fv ||= {}; const hist = (ctx.fv[day.s] ||= []);
  const b = b5of(day.rth); let out = null;
  for (let i = 0; i < b.length; i++){
    const avg = hist.length >= 48 ? hist.slice(-48).reduce((a, x) => a + x, 0) / 48 : null;
    if (day.trade && !out && i >= 3 && avg != null){
      const ref = Math.max(b[i - 1].h, b[i - 2].h, b[i - 3].h), lo = b[i].l;
      if (lo <= ref * 0.88 && b[i].v >= 3 * avg && b[i].c <= lo + 0.5 * (ref - lo)){
        for (let j = i + 1; j <= i + 6 && j + 1 < b.length; j++) if (b[j].c > b[j].o){
          const e = b[j + 1], x = walkBracket(day.rth, e.i0, e.o, ref, lo, null);
          out = tr(day, e.i0, e.o, x); break;
        }
      }
    }
    hist.push(b[i].v); if (hist.length > 200) hist.splice(0, hist.length - 48);
  }
  return out;
}
// סקאלפינג (7טז, אמצע הרשת): מומנטום של 5 דקות ≥ 0.3% → קנייה בדקה הבאה; סטופ 0.2%, יעד 0.4%, עד 60 דקות; עסקה אחת בכל רגע, 09:35–15:30
function famScalp(ctx, day){
  if (!day.trade) return null;
  const r = day.rth, out = []; let i = 5;
  while (i + 1 < r.t.length && r.t[i] < 930){
    if (r.t[i] >= 575 && r.c[i] / r.c[i - 5] - 1 >= 0.003){
      const iE = i + 1, e = r.o[iE], x = walkBracket(r, iE, e, e * 1.004, e * 0.998, r.t[iE] + 60);
      out.push(tr(day, iE, e, x));
      let j = iE; while (j < r.t.length && r.t[j] < x.t) j++; i = Math.max(j, i + 1); continue;
    }
    i++;
  }
  return out;
}
// פריצת תנודתיות (research-hourly.js VBO0.7-ma20): נר שעה שנסגר מעל פתיחת היום + 0.7 × הטווח של אתמול, וסגירת אתמול מעל ממוצע 20 → כניסה בפתיחת השעה הבאה, יציאה בסגירה
function famVBO(ctx, day){
  if (!day.trade) return null;
  const H = day.hist, n = H.length; if (n < 21) return null;
  const ma20 = H.slice(n - 20).reduce((a, x) => a + x.c, 0) / 20; if (!(H[n - 1].c > ma20)) return null;
  const r = day.rth, trig = r.o[0] + 0.7 * (H[n - 1].h - H[n - 1].l);
  for (let hEnd = 630; hEnd < 960; hEnd += 60){
    const iLast = lastBefore(r, hEnd); if (iLast < 0) continue;
    if (r.c[iLast] > trig){ const e = pxOpenAt(r, hEnd); if (!e) return null; const j = r.t.length - 1; return tr(day, e.i, e.px, { px: r.c[j], t: r.t[j] + 1, why: 'eod' }); }
  }
  return null;
}
// שיטת 2% (7יא): כל מניה ביקום, קנייה בפתיחה; יעד +2%, סטופ −2% (באותה דקה — סטופ), אחרת בסגירה. חלק 1/N מההון לכל מניה
function famTwoPct(ctx, day){
  if (!day.trade) return null;
  const r = day.rth, e = pxOpenAt(r, 570); if (!e || e.t > 575) return null;
  return { ...tr(day, e.i, e.px, walkBracket(r, e.i, e.px, e.px * 1.02, e.px * 0.98, null)), slotN: true };
}
// מומנטום בוקר אחרי 3 ימי עלייה (losers-up3): מבין מניות היקום שעלו 3+ ימים ברצף, הנבחרות לפי תשואת 3 ימים — קנייה בפתיחה, מכירה ב-12:30
function famUp3(ctx, day){
  if (!day.trade) return null;
  const sel = ctx.sel.up3.get(day.k); if (!sel || !sel.has(day.s)) return null;
  const r = day.rth, e = pxOpenAt(r, 570), x = pxOpenAt(r, 750); if (!e || !x || e.t > 575) return null;
  return { ...tr(day, e.i, e.px, { px: x.px, t: x.t, why: 'time' }), needRank: sel.get(day.s) };
}
// 6 אסטרטגיות המסחר היומי — חישוב אחד ליום, מחולק לפי אסטרטגיה
function dtPart(name){ return (ctx, day) => { if (!('dt' in day)) day.dt = daytrading(ctx, day) || []; return day.dt.filter((x) => x.sub === name); }; }

// ---------- משפחות יומיות ----------
const kN = (base, N) => Math.min(base, Math.max(1, Math.floor(N / 3)));
const uni = (ctx, k, N) => (ctx.rankOn.get(k) || []).filter((x) => x.rank < N);
function rowsUpTo(S, k){ const j = S.idx.get(k); return j == null ? null : j; }
const C = (S, j) => S.daily[j][4];
const retN = (S, j, n) => (j - n >= 0 ? C(S, j) / C(S, j - n) - 1 : NaN);
const sma = (S, j, n) => { if (j - n + 1 < 0) return NaN; let s = 0; for (let i = j - n + 1; i <= j; i++) s += C(S, i); return s / n; };
function sdRet(S, j, n){ if (j - n < 0) return NaN; const xs = []; for (let i = j - n + 1; i <= j; i++) xs.push(C(S, i) / C(S, i - 1) - 1); const m = xs.reduce((a, b) => a + b, 0) / n; return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1)); }
function rsi14(S, j){ if (j < 100) return NaN; let g = 0, l = 0; for (let i = j - 99; i <= j; i++){ const d = C(S, i) - C(S, i - 1), up = Math.max(d, 0), dn = Math.max(-d, 0); if (i < j - 85){ g += up / 14; l += dn / 14; } else { g = (g * 13 + up) / 14; l = (l * 13 + dn) / 14; } } return l === 0 ? 100 : 100 - 100 / (1 + g / l); }
const avgDv = (S, j, n) => { if (j - n < 0) return NaN; let s = 0; for (let i = j - n; i < j; i++) s += S.daily[i][4] * S.daily[i][5]; return s / n; };

// עסקה יומית: כניסה בפתיחה/סגירה של eK, יציאה בפתיחה/סגירה של xK. path = תשואה יומית (מתואמת) לכל יום בדרך
export function dailyTrade(ctx, s, eK, eW, xK, xW, slot){
  const S = ctx.stock[s], je = S.idx.get(eK), jx = S.idx.get(xK), re = S.ridx.get(eK), rx = S.ridx.get(xK);
  if (je == null || jx == null || re == null || rx == null || jx < je || (jx === je && eW === 'close')) return null;
  const pin = eW === 'open' ? S.daily[je][1] : S.daily[je][4], pout = xW === 'open' ? S.daily[jx][1] : S.daily[jx][4];
  const path = []; let prev = pin;
  for (let j = je; j <= jx; j++){
    const end = j === jx ? pout : S.daily[j][4];
    if (j === je && eW === 'close'){ prev = pin; continue; }
    path.push([S.daily[j][0], end / prev - 1]); prev = S.daily[j][4];
  }
  return mk({ s, key: eK, keyOut: xK, tIn: T(eK, eW === 'open' ? 570 : 960), tOut: T(xK, xW === 'open' ? 570 : 960), pxIn: eW === 'open' ? S.raw[re][1] : S.raw[re][4], pxOut: xW === 'open' ? S.raw[rx][1] : S.raw[rx][4], ret: pout / pin - 1, path, slot });
}
const calAt = (ctx, k, off) => { const i = ctx.ci.get(k); const j = Math.min(ctx.cal.length - 1, i + off); return i == null ? null : ctx.cal[j]; };

// חתך (xsec וקנייה/מכירה של יורדות ועולות): בכל יום — המועמדות ביקום שעוברות תנאי, ממוינות לפי ציון; kN הראשונות; החזקה H ימים (מנות מדורגות)
function xsFamily({ score, kBase, H, entry = 'nextOpen', exitW = 'close', market = null }){
  return (ctx, N) => {
    const k0 = kN(kBase, N), out = [], slot = 1 / (k0 * H);
    for (let i = 0; i < ctx.cal.length; i++){
      const k = ctx.cal[i]; if (market && !market(ctx, k)) continue;
      const c = [];
      for (const { s, rank } of uni(ctx, k, N)){ const S = ctx.stock[s]; if (!S) continue; const j = S.idx.get(k); if (j == null || j < 1) continue; const v = score(S, j, ctx, k); if (v != null && Number.isFinite(v)) c.push({ s, v, rank }); }
      c.sort((a, b) => b.v - a.v || a.rank - b.rank);
      for (const x of c.slice(0, k0)){
        const eK = entry === 'nextOpen' ? calAt(ctx, k, 1) : k, eW = entry === 'close' ? 'close' : 'open';
        if (entry === 'nextOpen' && eK === k) continue;
        const xK = exitW === 'open' ? calAt(ctx, eK, H) : calAt(ctx, eK, entry === 'close' ? H : H - 1);
        const t = dailyTrade(ctx, x.s, eK, eW, xK, xK === eK && exitW === 'open' ? 'close' : exitW, slot); if (t) out.push({ ...t, rank: x.rank });
      }
    }
    return out;
  };
}
// החזקה לפי תנאי (מגמה): לכל מניה ביקום — נכנסים בפתיחה שאחרי יום שבו התנאי נדלק, יוצאים בפתיחה שאחרי כיבוי או יציאה מהיקום. חלק 1/N לכל מניה
function tsFamily(step){
  return (ctx, N) => {
    const out = [], slot = 1 / N;
    for (const s of Object.keys(ctx.stock)){
      const S = ctx.stock[s]; let pos = null, st = {};
      for (let i = 0; i < ctx.cal.length; i++){
        const k = ctx.cal[i], j = S.idx.get(k); if (j == null) continue;
        const inU = uni(ctx, k, N).some((x) => x.s === s);
        const want = step(S, j, st, !!pos);
        const nk = calAt(ctx, k, 1);
        if (!pos && inU && want && nk !== k){ pos = { eK: nk, st }; }
        else if (pos && (!want || !inU)){ const t = dailyTrade(ctx, s, pos.eK, 'open', nk === k ? k : nk, nk === k ? 'close' : 'open', slot); if (t) out.push({ ...t, rank: 0 }); pos = null; st.entry = null; }
      }
      if (pos){ const last = ctx.cal[ctx.cal.length - 1]; const t = dailyTrade(ctx, s, pos.eK, 'open', last, 'close', slot); if (t) out.push({ ...t, rank: 0 }); }
    }
    return out;
  };
}
// איזון תקופתי (מומנטום בין מניות): בכל יום החלטה — רשימת נבחרות; מחזיקים מהפתיחה הבאה עד הפתיחה שאחרי ההחלטה הבאה; נבחרת שנשארת — עסקה אחת רציפה
function rebalFamily({ isReb, pick, slot }){
  return (ctx, N) => {
    const out = [], held = new Map();   // s → eK
    for (let i = 0; i < ctx.cal.length; i++){
      const k = ctx.cal[i]; if (!isReb(ctx, i)) continue;
      const nk = calAt(ctx, k, 1); if (nk === k) break;
      const sel = new Set(pick(ctx, k, N));
      for (const [s, eK] of [...held]) if (!sel.has(s)){ const t = dailyTrade(ctx, s, eK, 'open', nk, 'open', slot); if (t) out.push({ ...t, rank: 0 }); held.delete(s); }
      for (const s of sel) if (!held.has(s)) held.set(s, nk);
    }
    const last = ctx.cal[ctx.cal.length - 1];
    for (const [s, eK] of held){ const t = dailyTrade(ctx, s, eK, 'open', last, 'close', slot); if (t) out.push({ ...t, rank: 0 }); }
    return out;
  };
}
const mktRet = (ctx, sym, k) => { const M = ctx.mkt[sym], j = M.idx.get(k); return j > 0 ? M.daily[j][4] / M.daily[j - 1][4] - 1 : NaN; };
const mktGap = (ctx, sym, k) => { const M = ctx.mkt[sym], j = M.idx.get(k); return j > 0 ? M.daily[j][1] / M.daily[j - 1][4] - 1 : NaN; };
const mktAbove = (ctx, sym, k, n) => { const M = ctx.mkt[sym], j = M.idx.get(k); if (j == null || j < n) return false; let s = 0; for (let i = j - n + 1; i <= j; i++) s += M.daily[i][4]; return M.daily[j][4] > s / n; };
const gap = (S, j) => S.daily[j][1] / S.daily[j - 1][4] - 1;
const volX = (S, j) => S.daily[j][5] / (S.daily.slice(Math.max(0, j - 20), j).reduce((a, r) => a + r[5], 0) / Math.min(20, j));

export const FAMILIES = [
  // תוך-יומיות (נרות דקה) — עד 5 פוזיציות של 20,000$
  ...DT.STRATS.map((n) => ({ id: 'dt_' + n, name: `מסחר יומי: ${({ pullback: 'משיכה במגמה', breakout_retest: 'פריצה ובדיקה', reversal: 'היפוך עם אישור', orb: 'פריצת טווח הפתיחה', vwap_reclaim: 'חזרה מעל VWAP', momentum_rvol: 'מומנטום ומחזור' })[n]}`, kind: 'intraday', run: dtPart(n) })),
  { id: 'or_B', name: 'היפוך בפתיחה B (≤−2% לפני הפתיחה)', kind: 'intraday', run: (c, d) => famB(c, d, false) },
  { id: 'or_B3', name: 'היפוך בפתיחה B3 (+ SPY ≤−1%)', kind: 'intraday', run: (c, d) => famB(c, d, true) },
  { id: 'pm_C', name: 'מסלול ג׳: +4% נבנה, כניסה 10:00', kind: 'intraday', run: famC },
  { id: 'ev_H1', name: 'אירוע: פער +2% + מחזור חריג, כניסה 10:00', kind: 'intraday', run: famEvent },
  { id: 'bot4', name: 'בוט 4: צניחה מתחת לבולינגר בפתיחה', kind: 'intraday', run: famBot4 },
  { id: 'flash', name: 'קנייה בקריסה חדה (5 דקות)', kind: 'intraday', run: famFlash },
  { id: 'scalp', name: 'סקאלפינג (מומנטום 5 דקות)', kind: 'intraday', run: famScalp },
  { id: 'vbo', name: 'פריצת תנודתיות 0.7 + ממוצע 20', kind: 'intraday', run: famVBO },
  { id: 'two_pct', name: 'שיטת 2% (פתיחה, ±2%)', kind: 'intraday', run: famTwoPct, slotN: true },
  { id: 'up3', name: 'בוקר אחרי 3 ימי עלייה (עד 12:30)', kind: 'intraday', run: famUp3 },
  // יומיות — חתך (xsec 7ד, בסיס = הטובה בפיתוח ב-S&P 500)
  { id: 'x_los1', name: 'xsec: הכי יורדות ביום (3, 10 ימים)', kind: 'daily', run: xsFamily({ score: (S, j) => (retN(S, j, 1) < 0 ? -retN(S, j, 1) : null), kBase: 3, H: 10 }) },
  { id: 'x_mom10', name: 'xsec: מומנטום 10 ימים (2, 20 ימים)', kind: 'daily', run: xsFamily({ score: (S, j) => (retN(S, j, 10) > 0 ? retN(S, j, 10) : null), kBase: 2, H: 20 }) },
  { id: 'x_pb5', name: 'xsec: תיקון במגמה (2, 20 ימים)', kind: 'daily', run: xsFamily({ score: (S, j) => (C(S, j) > sma(S, j, 200) && retN(S, j, 252) >= 0.2 && retN(S, j, 5) <= -0.03 ? -retN(S, j, 5) : null), kBase: 2, H: 20 }) },
  { id: 'x_rsi', name: 'xsec: RSI14 < 20 (3, 5 ימים)', kind: 'daily', run: xsFamily({ score: (S, j) => { const r = rsi14(S, j); return r < 20 ? -r : null; }, kBase: 3, H: 5 }) },
  { id: 'x_brk', name: 'xsec: שיא שנתי (2, 20 ימים)', kind: 'daily', run: xsFamily({ score: (S, j) => { if (j < 253) return null; let m = -Infinity; for (let i = j - 252; i < j; i++) m = Math.max(m, S.daily[i][2]); return C(S, j) > m ? retN(S, j, 20) : null; }, kBase: 2, H: 20 }) },
  { id: 'x_volx', name: 'xsec: +4% ומחזור כפול (3, 5 ימים)', kind: 'daily', run: xsFamily({ score: (S, j) => (retN(S, j, 1) >= 0.04 && C(S, j) * S.daily[j][5] >= 2 * avgDv(S, j, 20) ? retN(S, j, 1) : null), kBase: 3, H: 5 }) },
  { id: 'x_earn', name: 'xsec: פער 4% + מחזור ×3 (3, 5 ימים)', kind: 'daily', run: xsFamily({ score: (S, j) => (gap(S, j) >= 0.04 && volX(S, j) >= 3 && C(S, j) >= S.daily[j][1] ? gap(S, j) : null), kBase: 3, H: 5 }) },
  { id: 'x_rsday', name: 'xsec: עולה ביום ש-SPY יורד 1% (3, 5 ימים)', kind: 'daily', run: xsFamily({ score: (S, j) => (retN(S, j, 1) > 0 ? retN(S, j, 1) : null), kBase: 3, H: 5, market: (c, k) => mktRet(c, 'SPY', k) <= -0.01 }) },
  { id: 'x_gapup', name: 'xsec: פער עולה 2%, פתיחה→סגירה', kind: 'daily', run: xsFamily({ score: (S, j) => (gap(S, j) >= 0.02 ? gap(S, j) : null), kBase: 3, H: 1, entry: 'sameOpen' }) },
  { id: 'x_gapdn', name: 'xsec: פער יורד 2%, פתיחה→סגירה', kind: 'daily', run: xsFamily({ score: (S, j) => (gap(S, j) <= -0.02 ? -gap(S, j) : null), kBase: 3, H: 1, entry: 'sameOpen' }) },
  { id: 'x_ramom', name: 'xsec: מומנטום מותאם סיכון (2, 20 ימים)', kind: 'daily', run: xsFamily({ score: (S, j) => { const r = retN(S, j, 252), v = sdRet(S, j, 60); return Number.isFinite(r) && v > 0 ? r / v : null; }, kBase: 2, H: 20 }) },
  { id: 'x_lowvol', name: 'xsec: התנודתיות הנמוכה (2, 20 ימים)', kind: 'daily', run: xsFamily({ score: (S, j) => { const v = sdRet(S, j, 60); return v > 0 ? -v : null; }, kBase: 2, H: 20 }) },
  // יומיות — יורדות ועולות (7ג, 7יד, מעבדה)
  { id: 'l_cc', name: 'יורדות היום: סגירה→סגירה', kind: 'daily', run: xsFamily({ score: (S, j) => (retN(S, j, 1) < 0 ? -retN(S, j, 1) : null), kBase: 5, H: 1, entry: 'close' }) },
  { id: 'l_oc', name: 'יורדות אתמול: פתיחה→סגירה', kind: 'daily', run: xsFamily({ score: (S, j) => (retN(S, j, 1) < 0 ? -retN(S, j, 1) : null), kBase: 10, H: 1 }) },
  { id: 'l_3d', name: 'יורדות 3 ימים: פתיחה→פתיחה', kind: 'daily', run: xsFamily({ score: (S, j) => (retN(S, j, 3) < 0 ? -retN(S, j, 3) : null), kBase: 5, H: 1, exitW: 'open' }) },
  { id: 'w_3d', name: 'עולות 3 ימים: סגירה→סגירה', kind: 'daily', run: xsFamily({ score: (S, j) => (retN(S, j, 3) > 0 ? retN(S, j, 3) : null), kBase: 5, H: 1, entry: 'close' }) },
  { id: 'w_1d5', name: 'עולות היום: החזקה 5 ימים', kind: 'daily', run: xsFamily({ score: (S, j) => (retN(S, j, 1) > 0 ? retN(S, j, 1) : null), kBase: 3, H: 5 }) },
  { id: 'lag_qqq', name: 'מפגרות ביום ש-QQQ עלה 1% (מחליף סקטור)', kind: 'daily', run: xsFamily({ score: (S, j) => -retN(S, j, 1), kBase: 3, H: 1, market: (c, k) => mktRet(c, 'QQQ', k) >= 0.01 }) },
  { id: 'gap_qqq', name: 'פער חלש כש-QQQ פותח +2% (מחליף סקטור)', kind: 'daily', run: xsFamily({ score: (S, j) => -gap(S, j), kBase: 3, H: 1, entry: 'sameOpen', market: (c, k) => mktGap(c, 'QQQ', k) >= 0.02 }) },
  // יומיות — מגמה לכל מניה (סעיף 5, 7כא)
  { id: 't_ma50', name: 'מגמה: מעל ממוצע 50', kind: 'daily', run: tsFamily((S, j) => C(S, j) > sma(S, j, 50)) },
  { id: 't_ts14', name: 'מגמה: תשואת 14 יום חיובית', kind: 'daily', run: tsFamily((S, j) => retN(S, j, 14) > 0) },
  { id: 't_dc', name: 'מגמה: ערוץ 20/10', kind: 'daily', run: tsFamily((S, j, st, inPos) => { if (j < 21) return false; let hi = -Infinity, lo = Infinity; for (let i = j - 20; i < j; i++) hi = Math.max(hi, C(S, i)); for (let i = j - 10; i < j; i++) lo = Math.min(lo, C(S, i)); return inPos ? C(S, j) >= lo : C(S, j) > hi; }) },
  { id: 't_tf100', name: 'מגמה: ממוצע 100 עולה', kind: 'daily', run: tsFamily((S, j, st, inPos) => { const m = sma(S, j, 100), m20 = sma(S, j - 20, 100); return inPos ? C(S, j) >= m : C(S, j) > m && m > m20; }) },
  { id: 't_br', name: 'מגמה: פריצה ובדיקה (20/2%/10)', kind: 'daily', run: tsFamily((S, j, st, inPos) => {
      if (j < 21) return false;
      if (inPos){ let lo = Infinity; for (let i = j - 10; i < j; i++) lo = Math.min(lo, C(S, i)); return !(C(S, j) < lo || C(S, j) < st.level * 0.95); }
      let hi = -Infinity; for (let i = j - 20; i < j; i++) hi = Math.max(hi, C(S, i));
      if (C(S, j) > hi && !(st.brk && j - st.brk <= 10)){ st.brk = j; st.level = hi; return false; }
      if (st.brk && j - st.brk <= 10){ if (C(S, j) < st.level * 0.95){ st.brk = null; return false; } if (S.daily[j][3] <= st.level * 1.02 && C(S, j) > st.level){ st.brk = null; return true; } }
      return false; }) },
  { id: 't_mp', name: 'מגמה: תיקון של 8% במגמה עולה', kind: 'daily', run: tsFamily((S, j, st, inPos) => {
      if (inPos) return !(C(S, j) < sma(S, j, 100) || C(S, j) < st.entry * 0.85);
      if (C(S, j) > sma(S, j, 200) && sma(S, j, 50) > sma(S, j, 200)){ let hi = -Infinity; for (let i = j - 19; i <= j; i++) hi = Math.max(hi, C(S, i)); if (C(S, j) <= hi * 0.92){ st.entry = C(S, j); return true; } }
      return false; }) },
  // יומיות — מומנטום בין מניות באיזון תקופתי
  { id: 'r_xs14', name: 'מומנטום 14 יום, 3 הכי חזקות (שבועי, QQQ מעל 200)', kind: 'daily', run: rebalFamily({ slot: 1 / 3, isReb: (c, i) => i === 0 || new Date(Date.UTC(Math.floor(c.cal[i] / 1e4), Math.floor(c.cal[i] / 100) % 100 - 1, c.cal[i] % 100)).getUTCDay() < new Date(Date.UTC(Math.floor(c.cal[i - 1] / 1e4), Math.floor(c.cal[i - 1] / 100) % 100 - 1, c.cal[i - 1] % 100)).getUTCDay(),
      pick: (c, k, N) => { if (!mktAbove(c, 'QQQ', k, 200)) return []; return uni(c, k, N).map(({ s }) => { const S = c.stock[s], j = S?.idx.get(k); return [s, j != null ? retN(S, j, 14) : NaN]; }).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x[0]); } }) },
  { id: 'r_xsra', name: 'מומנטום מותאם סיכון XSRA (4 מניות, QQQ מעל 100)', kind: 'daily', run: (() => {
      const pick = (c, k, N) => { if (!mktAbove(c, 'QQQ', k, 100)) return []; return uni(c, k, N).map(({ s }) => { const S = c.stock[s], j = S?.idx.get(k); if (j == null || !(C(S, j) > sma(S, j, 50))) return [s, NaN]; const v = sdRet(S, j, 21); return [s, v > 0 ? retN(S, j, 21) / v : NaN]; }).filter((x) => Number.isFinite(x[1])).sort((a, b) => b[1] - a[1]).slice(0, 4).map((x) => x[0]); };
      const dow = (k) => new Date(Date.UTC(Math.floor(k / 1e4), Math.floor(k / 100) % 100 - 1, k % 100)).getUTCDay();
      const a = rebalFamily({ slot: 1 / 8, pick, isReb: (c, i) => i === 0 || dow(c.cal[i]) < dow(c.cal[i - 1]) });            // מנה 1: היום הראשון בשבוע
      const b = rebalFamily({ slot: 1 / 8, pick, isReb: (c, i) => dow(c.cal[i]) >= 3 && (i === 0 || dow(c.cal[i - 1]) < 3 || dow(c.cal[i]) < dow(c.cal[i - 1])) }); // מנה 2: רביעי (או הראשון אחריו)
      return (c, N) => [...a(c, N), ...b(c, N)];
    })() },
];

// בחירות יומיות שהמשפחות התוך-יומיות צריכות (מידע עד סגירת אתמול)
export function prepSelections(ctx){
  const up3 = new Map();
  for (let i = 1; i < ctx.cal.length; i++){
    const k = ctx.cal[i], d = ctx.cal[i - 1], c = [];
    for (const { s, rank } of uni(ctx, d, 15)){
      const S = ctx.stock[s]; const j = S?.idx.get(d); if (j == null || j < 3) continue;
      if (C(S, j) > C(S, j - 1) && C(S, j - 1) > C(S, j - 2) && C(S, j - 2) > C(S, j - 3)) c.push({ s, v: retN(S, j, 3), rank });
    }
    c.sort((a, b) => b.v - a.v);
    up3.set(k, new Map(c.map((x, r) => [x.s, { r, rank: x.rank, list: c.map((y) => y.rank) }])));
  }
  return { up3 };
}
