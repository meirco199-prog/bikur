#!/usr/bin/env node
// היפוך בפתיחה — B5 (SPY) + בדיקות המשך ל-B3 (PROTOCOL_B5_v1.0.md). 2016-02..2024-12 בלבד. לריפו: רק טבלאות מצטברות.
// מוריד (אם חסר) רק את ציטוט SPY ב-10:00 בימי B5; כל השאר מהמטמון של שלב 2.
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
// ================= ציטוט SPY ב-10:00 (הורדה אם חסר) =================
import { existsSync } from 'node:fs';
const spyDays = spyKeys.filter((k) => k <= END && SPY.get(k)?.pm != null && SPY.get(k).pm <= -0.01);
const sbf = join(D2, 'spybid10.json'), SB = existsSync(sbf) ? rd('spybid10.json', D2) : {};
if (spyDays.some((k) => !(k in SB))){
  const H = { 'APCA-API-KEY-ID': process.env.ALPACA_KEY_ID, 'APCA-API-SECRET-KEY': process.env.ALPACA_SECRET_KEY };
  const iso = (key, min) => new Date(nyMs(key, min)).toISOString();
  for (const k of spyDays){ if (k in SB) continue; await new Promise((r) => setTimeout(r, 320));
    const r = await fetch(`https://data.alpaca.markets/v2/stocks/quotes?symbols=SPY&start=${iso(k, 600)}&end=${iso(k, 600 + 1 / 6)}&limit=50&feed=sip`, { headers: H }).catch(() => null);
    const j = r && r.ok ? await r.json() : null; SB[k] = j ? R.firstBid((j.quotes?.SPY || []).map((z) => ({ bp: z.bp, ap: z.ap, bs: z.bs }))) : null; }
  writeFileSync(sbf, JSON.stringify(SB));
}

// ================= אירועי B3 (כמו שלב 2, v1.1) =================
const EV = [];
for (const s of syms) for (const [k, x] of P[s]){
  if (k < START || !inUni(s, k) || !(x.pm != null && x.pm <= O.THR) || !O.periodOf(k)) continue;
  const id = `${s}|${k}`, a = A[id], b = Q2[id]; if (!a || a.err || a.none || !(a.px > 0) || !(x.p10 > 0)) continue;
  const fct = x.fct ?? 1, raw10 = x.p10 * fct, exitBid = b?.bp > 0 ? b.bp : raw10 * (1 - 8e-4);
  const t2 = R.tradeMOO(a.px, exitBid, 2, 20000, raw10); if (!t2) continue;
  const tU = R.tradeMOO(a.px, exitBid * (1 - 10e-4), 2, 20000, raw10);
  EV.push({ s, key: k, market: (SPY.get(k)?.pm ?? 0) <= -0.01, n2: t2.net, net: t2.net, grossPct: t2.grossPct, entry: a.px, exitBid, sh: t2.sh,
    delayed: a.t > nyMs(k, 571), how: a.how, cover: b?.bp > 0 ? b.bsShares >= t2.sh : null, nU: tU.net, rS: rFH(SPY.get(k)), beta: BETA[s].get(k) ?? null });
}
const B3 = EV.filter((e) => e.market);
const res = {};
const md = ['# היפוך בפתיחה — B5 (SPY) ובדיקות המשך ל-B3 (2016-02..2024-12)', '', 'פרוטוקול: `PROTOCOL_B5_v1.0.md`. כל התקופה חשופה. 2025–2026 לא נקרא. תרחיש ההחלטה: 2 נ"ב לצד. נ"ב = 0.01%.', ''];

// ================= B5 =================
const spyTrade = (k, sc, notional) => { const a = A[`SPY|${k}`], x = SPY.get(k), b = SB[k]; if (!(a?.px > 0) || !(x?.p10 > 0)) return null;
  const exitBid = b?.bp > 0 ? b.bp : x.p10 * (1 - 8e-4); const t = R.tradeMOO(a.px, exitBid, sc, notional, x.p10); return t ? { ...t, key: k, fb: !(b?.bp > 0) } : null; };
const B5 = Object.fromEntries(R.IMPACT.map((sc) => [sc, spyDays.map((k) => spyTrade(k, sc, 20000)).filter(Boolean)]));
res.B5 = { days: spyDays.length, traded: B5[2].length, noAuction: spyDays.filter((k) => !(A[`SPY|${k}`]?.px > 0)).length, noBid: B5[2].filter((t) => t.fb).length, scen: {}, years: {} };
md.push('## B5 — SPY: ירידה ≥1% עד 09:25 → מכרז הפתיחה → מחיר קונה ב-10:00', '', `ימים מתאימים: **${spyDays.length}**; עסקאות: ${B5[2].length} (בלי מכרז: ${res.B5.noAuction}; בלי ציטוט ב-10:00: ${res.B5.noBid}).`, '', ...HDR);
for (const sc of R.IMPACT){ res.B5.scen[sc] = stats(B5[sc]); md.push(row(`B5, 20,000$, השפעה ${sc} נ"ב`, res.B5.scen[sc])); }
md.push('', HDR[0].replace('| |', '| שנה |'), HDR[1]);
for (let y = 2016; y <= 2024; y++){ const st = stats(B5[2].filter((t) => yr(t.key) === y)); res.B5.years[y] = st; md.push(row(String(y), st)); }
md.push('');

// ================= השוואה בהון זהה =================
const nYears = 8 + 11 / 12;   // 2016-02..2024-12
res.cmp = {};
md.push('## B3 מול B5 באותו הון ובאותם ימים (2 נ"ב)', '', `כל ${spyDays.length} ימי B5. ביום בלי אות של B3 — B3 במזומן (0$).`, '',
  '| הון | B5 רווח כולל | B3 רווח כולל | B5 ליום | B3 ליום | B3 − B5 ליום | רווח סמך 95% (הפרש) | p (B3 > B5) | B5 לשנה | B3 לשנה | B5 % לשנה | B3 % לשנה | ירידה מקסימלית B5 / B3 |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const cap of [100000, 15000]){
  const d5 = [], d3 = [], diff = [];
  for (const k of spyDays){ const t5 = spyTrade(k, 2, cap); const v5 = t5 ? t5.net : 0;
    const day = B3.filter((e) => e.key === k), nt = R.perTradeNotional(cap, day.length);
    const v3 = day.reduce((a, e) => { const t = R.tradeMOO(e.entry, e.exitBid, 2, nt); return a + (t ? t.net : 0); }, 0);
    d5.push(v5); d3.push(v3); diff.push(v3 - v5); }
  const sum = (v) => v.reduce((a, b) => a + b, 0), bb = O.blockBoot(diff), b5 = O.blockBoot(d5), b3 = O.blockBoot(d3);
  res.cmp[cap] = { b5: sum(d5), b3: sum(d3), b5day: sum(d5) / d5.length, b3day: sum(d3) / d3.length, diff: bb, b5boot: b5, b3boot: b3, b5yr: sum(d5) / nYears, b3yr: sum(d3) / nYears, dd5: O.maxDrawdown(d5), dd3: O.maxDrawdown(d3) };
  const c = res.cmp[cap];
  md.push(`| ${cap.toLocaleString('en-US')}$ | ${usd(c.b5)} | ${usd(c.b3)} | ${usd(c.b5day)} | ${usd(c.b3day)} | ${usd(bb?.mean)} | [${usd(bb?.lo)}, ${usd(bb?.hi)}] | ${bb ? bb.p.toFixed(3) : '—'} | ${usd(c.b5yr)} | ${usd(c.b3yr)} | ${pct(c.b5yr / cap)} | ${pct(c.b3yr / cap)} | ${usd(c.dd5)} / ${usd(c.dd3)} |`);
}
const ci = (b, n) => b ? `[${usd(b.lo * n)}, ${usd(b.hi * n)}]` : '—';
const ev = spyDays.length / nYears;
md.push('', `ימי אירוע בשנה (ממוצע): ${ev.toFixed(1)}. רווח סמך 95% לרווח השנתי ב-100,000$: B5 ${ci(res.cmp[100000].b5boot, ev)}, B3 ${ci(res.cmp[100000].b3boot, ev)}.`, '');
res.eventsPerYear = ev;

// ================= פירוק הפער =================
const bx = B3.filter((e) => e.beta != null && e.rS != null);
const mean = (v) => v.reduce((a, b) => a + b, 0) / (v.length || 1);
const dayAvg = [...B3.reduce((m, e) => m.set(e.key, [...(m.get(e.key) || []), e.n2]), new Map()).values()].map(mean);
const spyTW = mean(B3.filter((e) => e.rS != null).map((e) => e.rS * 20000)), spyDW = mean([...new Set(B3.map((e) => e.key))].map((k) => rFH(SPY.get(k)) * 20000));
const betaSpy = mean(bx.map((e) => e.beta * e.rS * 20000)), hedge = mean(bx.map((e) => Math.abs(e.beta) * 20000 * 2e-4)), nBx = mean(bx.map((e) => e.n2));
const tradesTop = (() => { const m = new Map(); for (const e of B3) m.set(e.key, (m.get(e.key) || 0) + 1); return [...m.values()].sort((a, b) => b - a); })();
res.gap = { perTrade: mean(B3.map((e) => e.n2)), perDay: mean(dayAvg), spyTradeWeighted: spyTW, spyDayWeighted: spyDW, betaMedian: q(bx.map((e) => e.beta), 0.5), betaMean: mean(bx.map((e) => e.beta)), betaSpy, hedge, nWithBeta: nBx, excess: nBx - betaSpy - hedge, top10DaysShareOfTrades: tradesTop.slice(0, 10).reduce((a, b) => a + b, 0) / B3.length };
const g = res.gap;
md.push('## פירוק הפער: ‎+82$ ל-B3, ‎+24$ ל-SPY, β 1.26, עודף ‎+5$', '', '| רכיב | ערך |', '|---|---|',
  `| B3 — ממוצע לעסקה (כל עסקה שווה) | ${usd(g.perTrade)} |`, `| B3 — ממוצע ליום (כל יום שווה) | ${usd(g.perDay)} |`,
  `| SPY פתיחה→10:00, ממוצע ליום (20,000$) | ${usd(g.spyDayWeighted)} |`, `| SPY פתיחה→10:00, משוקלל לפי עסקאות B3 (כל עסקה מקבלת את SPY של היום שלה) | ${usd(g.spyTradeWeighted)} |`,
  `| חלק העסקאות ב-10 הימים העמוסים | ${pct(g.top10DaysShareOfTrades, 0)} |`, `| β חציוני / ממוצע | ${f2(g.betaMedian)} / ${f2(g.betaMean)} |`,
  `| B3 לעסקה (רק עסקאות עם β) | ${usd(g.nWithBeta)} |`, `| פחות: β × SPY × 20,000$ (ממוצע לעסקה) | ${usd(-g.betaSpy)} |`, `| פחות: עלות גידור (1 נ"ב לצד × β) | ${usd(-g.hedge)} |`, `| = עודף לעסקה | **${usd(g.excess)}** |`, '');

// ================= איכות ביצוע =================
md.push('## איכות ביצוע (2 נ"ב)', '', HDR[0].replace('| |', '| קבוצה |'), HDR[1]);
res.exec = {};
for (const [name, set] of [['B3', B3], ['כל האירועים (B-מקורי)', EV]]){
  for (const [lab, fn, f] of [['מכרז בזמן (עד 09:31)', (e) => !e.delayed], ['מכרז מאוחר (אחרי 09:31)', (e) => e.delayed], ['בבורסה הראשית', (e) => e.how === 'primary'], ['בחלופה', (e) => e.how === 'fallback'],
    ['הקונה מכסה את ההוראה', (e) => e.cover === true], ['הקונה לא מכסה', (e) => e.cover === false], ['הקונה לא מכסה, ועוד 10 נ"ב ביציאה', (e) => e.cover === false, 'nU']]){
    const st = stats(set.filter(fn), f || 'net'); res.exec[`${name}|${lab}`] = st; md.push(row(`${name} — ${lab}`, st)); }
}
md.push('');

// ================= עוצמה סטטיסטית =================
const nw = (z, L = 5) => { const n = z.length, m = mean(z), u = z.map((v) => v - m); let s0 = u.reduce((a, v) => a + v * v, 0) / n, S = s0; for (let l = 1; l <= L; l++){ let gg = 0; for (let i = l; i < n; i++) gg += u[i] * u[i - l]; S += 2 * (1 - l / (L + 1)) * gg / n; } return { m, sd: Math.sqrt(s0 * n / (n - 1)), vif: s0 > 0 ? Math.max(1, S / s0) : 1, n }; };
const exByDay = (() => { const m = new Map(); for (const e of bx) m.set(e.key, [...(m.get(e.key) || []), e.n2 - e.beta * e.rS * 20000 - Math.abs(e.beta) * 20000 * 2e-4]); return [...m].sort((a, b) => a[0] - b[0]).map((x) => mean(x[1])); })();
const series = [['B3 עודף אחרי β, ממוצע לפוזיציה של 20,000$ ליום', exByDay], ['B5 נטו, 20,000$ ליום', B5[2].map((t) => t.net)],
  ['B3 − B5, הון 100,000$ ליום', spyDays.map((k) => { const t5 = spyTrade(k, 2, 100000); const day = B3.filter((e) => e.key === k), nt = R.perTradeNotional(100000, day.length);
    return day.reduce((a, e) => { const t = R.tradeMOO(e.entry, e.exitBid, 2, nt); return a + (t ? t.net : 0); }, 0) - (t5 ? t5.net : 0); })]];
const Z = 1.645 + 0.842;
res.power = {};
md.push('## עוצמה סטטיסטית (α 5% חד-צדדי, עוצמה 80%)', '', `N = VIF · ((1.645+0.842)·σ/δ)². ימי אירוע בשנה: ${ev.toFixed(1)}. "יתרון כלכלי משמעותי" = 10 נ"ב לפוזיציה (20$ ל-20,000$; 100$ ל-100,000$).`, '',
  '| סדרה | ימים | μ | σ | VIF (תלות) | ימים ל-δ=μ | ימים ל-5 נ"ב | ימים ל-10 נ"ב | ימים ל-20 נ"ב | שנים ל-10 נ"ב |', '|---|---|---|---|---|---|---|---|---|---|');
for (const [name, z] of series){
  const s = nw(z), scale = name.includes('100,000') ? 5 : 1, need = (d) => d > 0 ? Math.ceil(s.vif * (Z * s.sd / d) ** 2) : null;
  const r = { n: s.n, mu: s.m, sd: s.sd, vif: s.vif, nMu: need(s.m), n5: need(10 * scale), n10: need(20 * scale), n20: need(40 * scale) }; res.power[name] = r;
  md.push(`| ${name} | ${r.n} | ${usd(r.mu)} | ${usd(r.sd)} | ${f2(r.vif)} | ${r.nMu ?? '— (μ ≤ 0)'} | ${r.n5} | ${r.n10} | ${r.n20} | ${(r.n10 / ev).toFixed(1)} |`);
}
md.push('');
writeFileSync(join(OUT, 'run3.md'), md.join('\n') + '\n'); writeFileSync(join(OUT, 'run3.json'), JSON.stringify(res));
console.error('done', spyDays.length, B3.length);
