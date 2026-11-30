#!/usr/bin/env node
// היפוך בפתיחה שלב 2 — הרצה (PROTOCOL_B2-B4_v1.0.md). 2016-02..2024-12 בלבד; שום נתון אחרי 31/12/2024 לא נקרא. לריפו: רק טבלאות מצטברות.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { nyMinuteOfDay, nyDayKey, nyOffsetSec } from '../engine/daytrading.js';
import { features } from '../engine/premarket.js';
import * as O from '../engine/opening-reversal.js';
import * as R from '../engine/opening-reversal2.js';

const arg = (k) => process.argv[process.argv.indexOf(k) + 1];
const DATA = arg('--data'), D2 = arg('--data2'), OUT = 'invest/docs/research/opening-reversal/results';
const rd = (f, base = DATA) => JSON.parse(readFileSync(join(base, f), 'utf8'));
const universe = rd('universe.json'), div = rd('dividends.json'), Q1 = rd('quotes.json');
const A = rd('auction.json', D2), Q2 = rd('bid10.json', D2), LST = rd('listing.json', D2), meta = rd('meta.json', D2);
const ETFS = ['SPY', 'QQQ', 'XLK', 'XLC', 'XLY', 'XLF', 'XLV', 'XLI', 'XLE', 'XLP', 'XLB', 'XLU', 'XLRE'];
const END = 20241231, START = 20160201, yr = (k) => Math.floor(k / 10000);
const nyMs = (key, min) => { const d = String(key), t0 = Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)) / 1000 + min * 60; return (t0 - nyOffsetSec(t0)) * 1000; };

// ---- טעינה: לכל נייר מפה יום → {prev, open, p10, pm} ----
function load(s){
  const daily = rd(join('daily', s + '.json')).filter((x) => x.key <= END), buf = readFileSync(join(DATA, 'm5', s + '.bin')), byDay = new Map();
  for (let i = 0; i < buf.length / 24; i++){ const p = i * 24, ts = buf.readInt32LE(p) * 60, k = nyDayKey(ts); if (k > END) continue; let d = byDay.get(k); if (!d){ d = { t: [], o: [], h: [], l: [], c: [], v: [] }; byDay.set(k, d); }
    d.t.push(nyMinuteOfDay(ts)); d.o.push(buf.readFloatLE(p + 4)); d.h.push(buf.readFloatLE(p + 8)); d.l.push(buf.readFloatLE(p + 12)); d.c.push(buf.readFloatLE(p + 16)); d.v.push(buf.readFloatLE(p + 20)); }
  const out = new Map();
  for (let j = 1; j < daily.length; j++){
    const k = daily[j].key, dv = div[s]?.[k] || 0, prev = daily[j - 1].c * (dv && daily[j - 1].cr > 0 ? 1 - dv / daily[j - 1].cr : 1), d = byDay.get(k);
    const i10 = d ? d.t.indexOf(600) : -1, f = d ? features(d, prev) : null;
    // fct = גולמי / מתואם לפיצול באותו יום: עסקאות וציטוטים של Alpaca גולמיים, הנרות מתואמים (תיקון v1.1)
    out.set(k, { prev, open: daily[j].o, p10: i10 >= 0 ? d.o[i10] : null, pm: f ? f.pm : null, fct: daily[j].cr > 0 && daily[j].c > 0 ? daily[j].cr / daily[j].c : null });
  }
  return out;
}
const syms = [...new Set(Object.values(universe).flat())], P = {};
for (const s of [...syms, ...ETFS]) P[s] = load(s);
const SPY = P.SPY, spyKeys = [...SPY.keys()].filter((k) => k >= START).sort((a, b) => a - b);
const rFH = (x) => x && x.open > 0 && x.p10 > 0 ? x.p10 / x.open - 1 : null;
const inUni = (s, k) => (universe[String(yr(k))] || []).includes(s);

// β מתגלגל (פתיחה→10:00 מול SPY, עבר בלבד) לכל מניה
const BETA = {};
for (const s of syms){ const ks = [...P[s].keys()].filter((k) => rFH(P[s].get(k)) != null && rFH(SPY.get(k)) != null).sort((a, b) => a - b);
  const b = R.rollingBeta(ks.map((k) => rFH(P[s].get(k))), ks.map((k) => rFH(SPY.get(k)))); BETA[s] = new Map(ks.map((k, i) => [k, b[i]])); }

// ---- סטטיסטיקה (כמו שלב 1) ----
function stats(tr, f = 'net'){
  if (!tr.length) return { n: 0, days: 0 };
  const w = tr.filter((x) => x[f] > 0).reduce((a, x) => a + x[f], 0), l = -tr.filter((x) => x[f] <= 0).reduce((a, x) => a + x[f], 0);
  const byDay = new Map(); for (const x of tr) byDay.set(x.key, (byDay.get(x.key) || 0) + x[f]);
  const days = [...byDay].sort((a, b) => a[0] - b[0]).map((x) => x[1]), perDay = tr.length / days.length, bb = O.blockBoot(days);
  return { n: tr.length, days: days.length, exp: tr.reduce((a, x) => a + x[f], 0) / tr.length, grossPct: tr.reduce((a, x) => a + (x.grossPct ?? 0), 0) / tr.length,
    hit: tr.filter((x) => x[f] > 0).length / tr.length, pf: l > 0 ? w / l : Infinity, lo: bb ? bb.lo / perDay : null, hi: bb ? bb.hi / perDay : null, p: bb ? bb.p : null, dd: O.maxDrawdown(days), sum: tr.reduce((a, x) => a + x[f], 0) };
}
const usd = (x) => x == null || !isFinite(x) ? '—' : (x >= 0 ? '+' : '‎−') + Math.abs(Math.round(x)).toLocaleString('en-US') + '$';
const pct = (x, d = 2) => x == null || !isFinite(x) ? '—' : (x >= 0 ? '+' : '‎−') + Math.abs(x * 100).toFixed(d) + '%';
const bps = (x, d = 1) => x == null || !isFinite(x) ? '—' : (x >= 0 ? '+' : '‎−') + Math.abs(x * 1e4).toFixed(d);
const f2 = (x) => x == null || !isFinite(x) ? '—' : x.toFixed(2);
const HDR = ['| | עסקאות | ימים | תוחלת נטו | גולמי | הצלחה | PF | רווח סמך 95% (לעסקה) | p (בלוקים) | ירידה מקסימלית |', '|---|---|---|---|---|---|---|---|---|---|'];
const row = (name, s) => `| ${name} | ${s.n} | ${s.days ?? '—'} | ${usd(s.exp)} | ${pct(s.grossPct)} | ${s.hit != null ? Math.round(s.hit * 100) + '%' : '—'} | ${f2(s.pf)} | [${usd(s.lo)}, ${usd(s.hi)}] | ${s.p != null ? s.p.toFixed(3) : '—'} | ${usd(s.dd)} |`;
const q = (v, p) => { const a = v.filter((x) => x != null && isFinite(x)).sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(p * (a.length - 1)))] : null; };
const passS1 = (s) => s.n > 0 && s.exp > 0 && s.pf >= 1.1 && s.grossPct >= 0.0015 && s.p != null && s.p < 0.05;

// ================= B2 =================
const EV = [], dq = { noFct: 0, exitDiff: [], events: 0, primary: 0, fallback: 0, noAuction: 0, err: 0, delayed: 0, noBid: 0, bidCover: 0, part: [], diffDaily: [], diffSign: [] };
for (const s of syms) for (const [k, x] of P[s]){
  if (k < START || !inUni(s, k) || !(x.pm != null && x.pm <= O.THR)) continue;
  const per = O.periodOf(k); if (!per) continue;
  dq.events++;
  const id = `${s}|${k}`, a = A[id], b = Q2[id], q1 = Q1[id] || {};
  const market = (SPY.get(k)?.pm ?? 0) <= -0.01;
  const orig = x.open > 0 && x.p10 > 0 ? O.trade(x.open, x.p10, q1.in ?? 8, q1.out ?? 8) : null;
  if (!a || a.err){ dq.err++; continue; }
  if (a.none || !(a.px > 0)){ dq.noAuction++; continue; }
  dq[a.how]++; if (a.t > nyMs(k, 571)) dq.delayed++;
  if (!(x.p10 > 0)) continue;
  if (x.fct == null) dq.noFct++;
  const fct = x.fct ?? 1, raw10 = x.p10 * fct, rawOpen = x.open * fct;   // כל חישובי הביצוע בגולמי
  const exitBid = b?.bp > 0 ? b.bp : raw10 * (1 - 8e-4); if (!(b?.bp > 0)) dq.noBid++;
  const t = Object.fromEntries(R.IMPACT.map((sc) => [sc, R.tradeMOO(a.px, exitBid, sc, 20000, raw10)]));
  if (!t[0]) continue;
  dq.part.push(t[0].sh / a.size); if (b?.bsShares >= t[0].sh) dq.bidCover++;
  if (rawOpen > 0){ dq.diffDaily.push(Math.abs(a.px / rawOpen - 1) * 1e4); dq.diffSign.push((a.px / rawOpen - 1) * 1e4); }
  if (b?.bp > 0) dq.exitDiff.push((b.bp / raw10 - 1) * 1e4);
  EV.push({ s, key: k, per, market, grossPct: t[0].grossPct, orig: orig ? orig.net : null, origG: orig ? orig.grossPct : null, ...Object.fromEntries(R.IMPACT.map((sc) => ['n' + sc, t[sc].net])),
    entry: a.px, exitBid, open: x.open, hs10: b?.hsBps ?? null, sh: t[0].sh, rS: rFH(SPY.get(k)), beta: BETA[s].get(k) ?? null, sector: O.sectorOf(s) });
}
const res = { meta, dq: { ...dq, part: undefined, diffDaily: undefined, diffSign: undefined, exitDiff: undefined } };
const md = ['# היפוך בפתיחה — שלב 2: מסלולים B2, B3, B4 (2016-02..2024-12)', '', 'פרוטוקול: `PROTOCOL_B2-B4_v1.0.md` + תיקון באג `v1.1` (מחירים גולמיים מול מתואמים לפיצול). כל התקופה חשופה. 2025–2026 לא נקרא. עסקה של 20,000$. נ"ב = נקודות בסיס (0.01%).', ''];
md.push('## B2 — מודל עלויות של הוראת פתיחה', '',
  `אירועים: ${dq.events}. מכרז נמצא בבורסה הראשית: ${dq.primary}; חלופה (הדפסת O הגדולה): ${dq.fallback}; בלי מכרז עד 10:00 (לא בוצע): ${dq.noAuction}; שגיאות הורדה: ${dq.err}.`,
  `שיעור ביצוע (יש מכרז עד 10:00): ${pct((dq.primary + dq.fallback) / Math.max(1, dq.events - dq.err), 1)}. מכרז שהתעכב מעבר ל-09:31: ${dq.delayed}.`,
  `השתתפות במכרז (מניות שלנו / נפח המכרז): חציון ${pct(q(dq.part, 0.5), 3)}, אחוזון 90 ${pct(q(dq.part, 0.9), 3)}, מעל 1%: ${dq.part.filter((v) => v > 0.01).length}, מעל 5%: ${dq.part.filter((v) => v > 0.05).length}.`,
  `יציאה: בלי ציטוט ב-10:00 (עסקה ראשונה − 8 נ"ב): ${dq.noBid}. גודל הקונה הטוב מכסה את כל ההוראה: ${pct(dq.bidCover / Math.max(1, EV.length), 1)} מהעסקאות. חציון חצי המרווח ב-10:00: ${f2(q(EV.map((e) => e.hs10), 0.5))} נ"ב.`,
  `מחיר המכרז מול נר היומי של שלב 1: הפרש מוחלט חציוני ${f2(q(dq.diffDaily, 0.5))} נ"ב, אחוזון 90 ${f2(q(dq.diffDaily, 0.9))} נ"ב, ממוצע עם סימן ${f2(dq.diffSign.reduce((a, b) => a + b, 0) / Math.max(1, dq.diffSign.length))} נ"ב (חציון עם סימן ${f2(q(dq.diffSign, 0.5))}).`,
  `מחיר הקונה ב-10:00 מול העסקה הראשונה ב-10:00 (היציאה של שלב 1): ממוצע ${f2(dq.exitDiff.reduce((a, b) => a + b, 0) / Math.max(1, dq.exitDiff.length))} נ"ב, חציון ${f2(q(dq.exitDiff, 0.5))} נ"ב. בלי יחס גולמי/מתואם: ${dq.noFct}.`, '');
res.B2 = {};
for (const per of ['val', 'exposed']){
  const tr = EV.filter((e) => e.per === per); res.B2[per] = { orig: stats(tr.filter((e) => e.orig != null).map((e) => ({ ...e, grossPct: e.origG })), 'orig') };
  md.push(`### ${per === 'val' ? '2016-02..2017-12' : '2018–2024'}`, '', ...HDR, row('מודל מקורי (שלב 1)', res.B2[per].orig));
  for (const sc of R.IMPACT){ res.B2[per]['s' + sc] = stats(tr, 'n' + sc); md.push(row(`מכרז + מחיר קונה, השפעה ${sc} נ"ב`, res.B2[per]['s' + sc])); }
  res.B2[per].pass = passS1(res.B2[per]['s' + R.DECIDE]);
  md.push('', `קריטריון שלב 1 על המודל המתוקן (${R.DECIDE} נ"ב): ${res.B2[per].pass ? '**עובר**' : 'לא עובר'}`, '');
}
md.push('| שנה (מתוקן, 2 נ"ב) | עסקאות | ימים | תוחלת נטו | גולמי | הצלחה | PF | רווח סמך 95% | p | ירידה מקסימלית |', '|---|---|---|---|---|---|---|---|---|---|');
for (const y of [...new Set(EV.map((e) => yr(e.key)))].sort()) md.push(row(String(y), stats(EV.filter((e) => yr(e.key) === y), 'n2')));
md.push('');

// ================= B3 =================
const B3 = EV.filter((e) => e.market), b3days = [...new Set(B3.map((e) => e.key))].sort((a, b) => a - b);
res.B3 = { scen: {}, years: {} };
md.push('## B3 — היפוך כשכל השוק יורד (SPY ≤ −1% עד 09:25) — חשוף, לא אימות', '', `ימי מסחר ייחודיים: **${b3days.length}**; עסקאות: **${B3.length}**.`, '', ...HDR);
for (const sc of R.IMPACT){ res.B3.scen[sc] = stats(B3, 'n' + sc); md.push(row(`B3, השפעה ${sc} נ"ב`, res.B3.scen[sc])); }
for (const sc of R.IMPACT) md.push(row(`מקורי בלי מסנן שוק, השפעה ${sc} נ"ב`, stats(EV, 'n' + sc)));
// השוואות באותם ימים, לכל יום (תשואה ל-20,000$)
const medHs10 = q(EV.map((e) => e.hs10), 0.5) ?? 2;
const cmp = { spy: [], basket: [], b3: [] };
for (const k of b3days){
  const sx = SPY.get(k), sa = A[`SPY|${k}`], ent = sa?.px > 0 ? sa.px : sx.open;
  if (ent > 0 && sx.p10 > 0){ const sh = Math.floor(20000 / ent), g = sx.p10 / ent - 1; cmp.spy.push({ key: k, grossPct: g, net: sh * (sx.p10 * (1 - 1e-4) - ent * (1 + 1e-4)) - 2 * 1.3 * Math.max(1, 0.005 * sh) }); }
  const rs = syms.filter((s) => inUni(s, k)).map((s) => P[s].get(k)).filter((x) => x && x.open > 0 && x.p10 > 0);
  if (rs.length){ const g = rs.reduce((a, x) => a + (x.p10 / x.open - 1), 0) / rs.length, sh = rs.reduce((a, x) => a + Math.floor(20000 / x.open), 0) / rs.length;
    cmp.basket.push({ key: k, grossPct: g, net: 20000 * (g - (2 * R.DECIDE + medHs10) / 1e4) - 2 * 1.3 * Math.max(1, 0.005 * sh) }); }
  const day = B3.filter((e) => e.key === k); cmp.b3.push({ key: k, grossPct: day.reduce((a, e) => a + e.grossPct, 0) / day.length, net: day.reduce((a, e) => a + e.n2, 0) / day.length });
}
res.B3.cmp = { b3: stats(cmp.b3), spy: stats(cmp.spy), basket: stats(cmp.basket) };
md.push('', `**השוואה באותם ${b3days.length} ימים** (ממוצע ליום, לפוזיציה של 20,000$; B3 = ממוצע העסקאות של היום, 2 נ"ב):`, '', ...HDR,
  row('B3 (ממוצע יומי)', res.B3.cmp.b3), row('קניית SPY (מכרז Arca → 10:00, 1 נ"ב לצד)', res.B3.cmp.spy), row(`סל 60 המניות במשקל שווה (2 נ"ב + חצי מרווח ${f2(medHs10)} נ"ב)`, res.B3.cmp.basket), '');
// תשואה עודפת אחרי β
const ex = B3.filter((e) => e.beta != null && e.rS != null).map((e) => { const hedge = e.beta * 20000 * e.rS, hc = Math.abs(e.beta) * 20000 * 2e-4;
  return { key: e.key, grossPct: e.grossPct - e.beta * e.rS, net: e.n2 - hedge - hc }; });
res.B3.excess = stats(ex); res.B3.betaMissing = B3.length - ex.length; res.B3.betaMedian = q(B3.map((e) => e.beta), 0.5);
md.push(`**תשואה עודפת אחרי β** (β חציוני ${f2(res.B3.betaMedian)}; בלי β: ${res.B3.betaMissing} עסקאות):`, '', ...HDR, row('B3 פחות β × SPY, נטו (2 נ"ב + גידור 1 נ"ב לצד)', res.B3.excess), '');
// ריכוז, 2020, שנים
const dailyB3 = [...B3.reduce((m, e) => m.set(e.key, (m.get(e.key) || 0) + e.n2), new Map())];
const conc = R.concentration(dailyB3, 5); res.B3.conc = conc;
const no2020 = stats(B3.filter((e) => yr(e.key) !== 2020), 'n2'), noTop = stats(B3.filter((e) => !conc.topDays.includes(e.key)), 'n2'); res.B3.no2020 = no2020; res.B3.noTop5 = noTop;
md.push(`**ריכוז (2 נ"ב):** רווח כולל ${usd(conc.total)}; 5 הימים הטובים (${conc.topDays.join(', ')}) = ${usd(conc.topSum)} (${conc.topShare != null ? Math.round(conc.topShare * 100) + '%' : '—'} מהרווח).`, '', ...HDR,
  row('בלי 5 הימים הטובים', noTop), row('בלי 2020', no2020), row('רק 2020', stats(B3.filter((e) => yr(e.key) === 2020), 'n2')), '', ...HDR.map((h, i) => i ? h : h.replace('| |', '| שנה |')));
let posYears = 0;
for (const y of [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024]){ const st = stats(B3.filter((e) => yr(e.key) === y), 'n2'); res.B3.years[y] = st; if (st.n && st.exp > 0) posYears++; md.push(row(String(y), st)); }
res.B3.posYears = posYears;
// חשיפה יומית ומגבלות הון
const perDayN = b3days.map((k) => B3.filter((e) => e.key === k).length);
md.push('', `**חשיפה יומית:** עסקאות ביום — חציון ${q(perDayN, 0.5)}, אחוזון 90 ${q(perDayN, 0.9)}, מקסימום ${Math.max(...perDayN)}; סכום כולל ב-20,000$ לעסקה — חציון ${usd(20000 * q(perDayN, 0.5))}, מקסימום ${usd(20000 * Math.max(...perDayN))}.`, '');
res.B3.capital = {};
md.push('| הון (בלי מינוף, חלוקה שווה, עד 20,000$ לעסקה, 2 נ"ב) | ימים | רווח כולל | תשואה מצטברת על ההון | ירידה מקסימלית | ימים בלי הון ל-20,000$ לעסקה |', '|---|---|---|---|---|---|');
for (const cap of [100000, 15000]){
  let tot = 0, short = 0; const ser = [];
  for (const k of b3days){ const day = B3.filter((e) => e.key === k), nt = R.perTradeNotional(cap, day.length); if (nt < 20000) short++;
    const pnl = day.reduce((a, e) => { const t = R.tradeMOO(e.entry, e.exitBid, R.DECIDE, nt); return a + (t ? t.net : 0); }, 0); tot += pnl; ser.push(pnl); }
  res.B3.capital[cap] = { total: tot, ret: tot / cap, dd: O.maxDrawdown(ser), shortDays: short };
  md.push(`| ${usd(cap).replace('+', '')} | ${b3days.length} | ${usd(tot)} | ${pct(tot / cap, 1)} | ${usd(O.maxDrawdown(ser))} | ${short} |`);
}
md.push('');
// תנאי ההמלצה
const s2 = res.B3.scen[2], s5 = res.B3.scen[5];
const cond = [['נטו > 0, PF ≥ 1.1, p < 0.05 (2 נ"ב)', s2.exp > 0 && s2.pf >= 1.1 && s2.p != null && s2.p < 0.05], ['נטו > 0 ב-5 נ"ב', s5.exp > 0], ['נטו > 0 בלי 2020', no2020.exp > 0],
  ['נטו > 0 בלי 5 הימים הטובים', noTop.exp > 0], ['לפחות 6 מתוך 9 שנים חיוביות', posYears >= 6], ['תשואה עודפת אחרי β ועלויות > 0', res.B3.excess.exp > 0], ['לפחות 60 ימי מסחר ייחודיים', b3days.length >= 60]];
res.B3.conditions = cond; res.recommendOpen = cond.every((c) => c[1]);
md.push('**תנאי ההמלצה לפתוח את 2025–2026 (נקבעו מראש):**', '', ...cond.map(([n, ok]) => `- ${ok ? '✔' : '✘'} ${n}`), '', `**מסקנה לפי הפרוטוקול:** ${res.recommendOpen ? 'כל התנאים מתקיימים — יש הצדקה לבקש ממאיר לפתוח את 2025–2026 לבדיקה של B3 בלבד.' : 'לא כל התנאים מתקיימים — ההמלצה היא לא לפתוח את 2025–2026; ממשיכים רק במעקב הווירטואלי.'}`, '');

// ================= B4 =================
md.push('## B4 — אפקט הלילה במניות בודדות (Fama-MacBeth, Newey-West 5)', '', 'y = פתיחה→10:00 פחות הייחוס. x (א) = לילה עד הפתיחה פחות הייחוס; x (ב) = עד 09:25 (זמין לפני הגשת ההוראה) פחות הייחוס. שיפוע שלילי = היפוך.', '',
  '| ייחוס | x | ימים | שיפוע | t | שיפוע אחרי עלייה (x>0) | t | שיפוע אחרי ירידה (x<0) | t | לונג-שורט חמישונים (נ"ב ליום) | t | רק לונג (תחתון) | רק שורט (עליון) | עלות איזון לצד (נ"ב) |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
res.B4 = {};
for (const ref of ['SPY', 'sector']) for (const ver of ['A', 'B']){
  const sl = [], up = [], dn = [], ls = [], lo = [], sh = [], byYear = {};
  for (const k of spyKeys){
    const xs = [], ys = [];
    for (const s of syms){ if (!inUni(s, k)) continue; const x = P[s].get(k), rn = ref === 'SPY' ? 'SPY' : (O.sectorOf(s) === 'unknown' ? 'SPY' : O.sectorOf(s)), r = P[rn]?.get(k);
      if (!x || !r || !(x.prev > 0) || !(r.prev > 0) || rFH(x) == null || rFH(r) == null) continue;
      const xv = ver === 'A' ? (x.open / x.prev - 1) - (r.open / r.prev - 1) : (x.pm != null && r.pm != null ? x.pm - r.pm : null); if (xv == null || !isFinite(xv)) continue;
      xs.push(xv); ys.push(rFH(x) - rFH(r)); }
    if (xs.length < 10) continue;
    const b = R.csSlope(xs, ys), pw = R.csPiecewise(xs, ys); if (b != null) sl.push(b); if (pw){ up.push(pw.up); dn.push(pw.down); }
    const idx = xs.map((v, i) => [v, i]).sort((a, c) => a[0] - c[0]), m = Math.max(2, Math.floor(xs.length / 5));
    const lowY = idx.slice(0, m).reduce((a, [, i]) => a + ys[i], 0) / m, highY = idx.slice(-m).reduce((a, [, i]) => a + ys[i], 0) / m;
    ls.push(lowY - highY); lo.push(lowY); sh.push(-highY); (byYear[yr(k)] ||= []).push(lowY - highY);
  }
  const S = R.nwMean(sl), U = R.nwMean(up), D = R.nwMean(dn), L = R.nwMean(ls), Lo = R.nwMean(lo), Sh = R.nwMean(sh);
  res.B4[`${ref}_${ver}`] = { slope: S, up: U, down: D, ls: L, long: Lo, short: Sh, years: Object.fromEntries(Object.entries(byYear).map(([y, v]) => [y, R.nwMean(v)])) };
  md.push(`| ${ref === 'SPY' ? 'שוק (SPY)' : 'סקטור'} | ${ver === 'A' ? '(א) עד הפתיחה' : '(ב) עד 09:25'} | ${S.n} | ${f2(S.mean)} | ${f2(S.t)} | ${f2(U.mean)} | ${f2(U.t)} | ${f2(D.mean)} | ${f2(D.t)} | ${bps(L.mean)} | ${f2(L.t)} | ${bps(Lo.mean)} | ${bps(Sh.mean)} | ${bps(L.mean != null ? L.mean / 4 : null)} |`);
}
md.push('', '| שנה — לונג-שורט, ייחוס סקטור (נ"ב ליום) | (א) עד הפתיחה | t | (ב) עד 09:25 | t |', '|---|---|---|---|---|');
for (const y of [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024]){ const a = res.B4.sector_A.years[y], b = res.B4.sector_B.years[y]; md.push(`| ${y} | ${bps(a?.mean)} | ${f2(a?.t)} | ${bps(b?.mean)} | ${f2(b?.t)} |`); }
md.push('');
writeFileSync(join(OUT, 'run2.md'), md.join('\n') + '\n'); writeFileSync(join(OUT, 'run2.json'), JSON.stringify(res));
console.error('done', EV.length, B3.length);
