#!/usr/bin/env node
// מחקר היפוך בפתיחה — הרצה (PROTOCOL_v1.0.md): אימות עצמאי 2016-02..2017-12 ותקופה חשופה 2018..2024. שום נתון אחרי 31/12/2024 לא נקרא.
// + שחזור Iwanaga & Sakemoto על SPY ו-QQQ.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { nyMinuteOfDay, nyDayKey } from '../engine/daytrading.js';
import { features } from '../engine/premarket.js';
import * as O from '../engine/opening-reversal.js';

const DATA = process.argv[process.argv.indexOf('--data') + 1], OUT = 'invest/docs/research/opening-reversal/results';
const rd = (f) => JSON.parse(readFileSync(join(DATA, f), 'utf8'));
const universe = rd('universe.json'), div = rd('dividends.json'), Q = rd('quotes.json'), EARN = rd('earnings.json');
const ETFS = ['SPY', 'QQQ', 'XLK', 'XLC', 'XLY', 'XLF', 'XLV', 'XLI', 'XLE', 'XLP', 'XLB', 'XLU', 'XLRE'];
function load(s){
  const daily = rd(join('daily', s + '.json')).filter((x) => x.key <= 20241231), buf = readFileSync(join(DATA, 'm5', s + '.bin')), byDay = new Map();
  for (let i = 0; i < buf.length / 24; i++){ const p = i * 24, ts = buf.readInt32LE(p) * 60, k = nyDayKey(ts); if (k > 20241231) continue; let d = byDay.get(k); if (!d){ d = { t: [], o: [], h: [], l: [], c: [], v: [] }; byDay.set(k, d); }
    d.t.push(nyMinuteOfDay(ts)); d.o.push(buf.readFloatLE(p + 4)); d.h.push(buf.readFloatLE(p + 8)); d.l.push(buf.readFloatLE(p + 12)); d.c.push(buf.readFloatLE(p + 16)); d.v.push(buf.readFloatLE(p + 20)); }
  return { daily, byDay };
}
const adjPrev = (s, daily, j) => { const dv = div[s]?.[daily[j].key] || 0; return daily[j - 1].c * (dv && daily[j - 1].cr > 0 ? 1 - dv / daily[j - 1].cr : 1); };
const at = (d, m) => { const i = d.t.indexOf(m); return i >= 0 ? d.o[i] : null; };
// PM של הקרנות (לאבחון)
const etfPm = {};
for (const e of ETFS){ const { daily, byDay } = load(e); etfPm[e] = {}; for (let j = 1; j < daily.length; j++){ const d = byDay.get(daily[j].key); const f = d ? features(d, adjPrev(e, daily, j)) : null; if (f) etfPm[e][daily[j].key] = f.pm; } }
const spyDays = rd('daily/SPY.json').map((x) => x.key), prevDay = (k) => { const i = spyDays.indexOf(k); return i > 0 ? spyDays[i - 1] : null; };

// ---- עסקאות ----
const T = { val: [], exposed: [] }, dq = { events: 0, noExit: 0, noQuoteIn: 0, noQuoteOut: 0, openDiffBps: [] };
const syms = [...new Set(Object.values(universe).flat())];
for (const s of syms){
  const { daily, byDay } = load(s);
  for (let j = 1; j < daily.length; j++){
    const key = daily[j].key, per = O.periodOf(key); if (!per || !(universe[String(Math.floor(key / 10000))] || []).includes(s)) continue;
    const d = byDay.get(key); if (!d) continue;
    const f = features(d, adjPrev(s, daily, j)); if (!f || !(f.pm <= O.THR)) continue;
    dq.events++;
    const open = daily[j].o, exit = at(d, 600), first = at(d, 570); if (!(exit > 0) || !(open > 0)){ dq.noExit++; continue; }
    if (first > 0) dq.openDiffBps.push(Math.abs(first / open - 1) * 1e4);
    const q = Q[`${s}|${key}`] || {}; if (q.in == null) dq.noQuoteIn++; if (q.out == null) dq.noQuoteOut++;
    const hin = q.in ?? 8, hout = q.out ?? 8, b = O.trade(open, exit, hin, hout), st = O.trade(open, exit, hin, hout, 'stress'); if (!b) continue;
    const sec = O.sectorOf(s), secPm = etfPm[sec]?.[key];
    T[per].push({ key, s, net: b.net, netS: st.net, grossPct: b.grossPct, hin, hout, pm: f.pm,
      market: (etfPm.SPY[key] ?? 0) <= -0.01, sector: secPm == null ? null : secPm <= -0.01, earn: !!(EARN[key]?.includes(s) || EARN[prevDay(key)]?.includes(s)) });
  }
}
function stats(tr, f = 'net'){
  if (!tr.length) return { n: 0 };
  const w = tr.filter((x) => x[f] > 0).reduce((a, x) => a + x[f], 0), l = -tr.filter((x) => x[f] <= 0).reduce((a, x) => a + x[f], 0);
  const byDay = new Map(); for (const x of tr) byDay.set(x.key, (byDay.get(x.key) || 0) + x[f]);
  const days = [...byDay].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  // ממוצע לעסקה: ממוצע יומי / ממוצע עסקאות ביום — רווח הסמך מחושב על הסכום היומי ומומר לעסקה
  const perDay = tr.length / days.length, bb = O.blockBoot(days);
  return { n: tr.length, days: days.length, exp: tr.reduce((a, x) => a + x[f], 0) / tr.length, grossPct: tr.reduce((a, x) => a + x.grossPct, 0) / tr.length,
    hit: tr.filter((x) => x[f] > 0).length / tr.length, pf: l > 0 ? w / l : Infinity, lo: bb ? bb.lo / perDay : null, hi: bb ? bb.hi / perDay : null, p: bb ? bb.p : null, dd: O.maxDrawdown(days) };
}
const pass = (s) => s.n > 0 && s.exp > 0 && s.pf >= 1.1 && s.grossPct >= 0.0015 && s.p != null && s.p < 0.05;
const usd = (x) => x == null || !isFinite(x) ? '—' : (x >= 0 ? '+' : '‎−') + Math.abs(Math.round(x)).toLocaleString('en-US') + '$';
const pct = (x, d = 2) => x == null || !isFinite(x) ? '—' : (x >= 0 ? '+' : '‎−') + Math.abs(x * 100).toFixed(d) + '%';
const f2 = (x) => x == null || !isFinite(x) ? '—' : x.toFixed(2);
const row = (name, s) => `| ${name} | ${s.n} | ${usd(s.exp)} | ${pct(s.grossPct)} | ${s.hit != null ? Math.round(s.hit * 100) + '%' : '—'} | ${f2(s.pf)} | [${usd(s.lo)}, ${usd(s.hi)}] | ${s.p != null ? s.p.toFixed(3) : '—'} | ${usd(s.dd)} |`;
const HDR = ['| | עסקאות | תוחלת נטו | גולמי | הצלחה | PF | רווח סמך 95% (נטו לעסקה) | p (בלוקים) | ירידה מקסימלית |', '|---|---|---|---|---|---|---|---|---|'];
const res = {};
const md = ['# מחקר היפוך בפתיחה — הרצה 1: אימות עצמאי 2016-02..2017-12 ותקופה חשופה 2018–2024', '',
  `אות: ירידה ≤ −2% עד 09:25 מול סגירה מתואמת לדיבידנד → קנייה בפתיחה, מכירה ב-10:00. עסקה של 20,000$. 2025–2026 לא נקרא.`, '',
  `נתונים: ${dq.events} אירועים; בלי מחיר ב-10:00: ${dq.noExit}; בלי ציטוטים בכניסה/ביציאה: ${dq.noQuoteIn}/${dq.noQuoteOut} (8 נ"ב במקום). פער חציוני בין הפתיחה הרשמית לעסקה הראשונה בנר 09:30: ${(dq.openDiffBps.sort((a, b) => a - b)[Math.floor(dq.openDiffBps.length / 2)] || 0).toFixed(1)} נ"ב.`, ''];
for (const per of ['val', 'exposed']){
  const tr = T[per], b = stats(tr), s = stats(tr, 'netS'); res[per] = { base: b, stress: s, pass: pass(b) };
  const hs = (k) => { const v = tr.map((x) => x[k]).sort((a, c) => a - c); return v.length ? v[Math.floor(v.length / 2)].toFixed(1) : '—'; };
  md.push(`## ${per === 'val' ? 'אימות עצמאי 2016-02..2017-12' : 'תקופה חשופה 2018–2024'}`, '', `חצי מרווח חציוני נמדד: כניסה ${hs('hin')} נ"ב, יציאה ${hs('hout')} נ"ב.`, '', ...HDR, row('עלויות בסיס', b), row('עלויות מחמירות', s), '',
    `**עובר את הקריטריון:** ${pass(b) ? '**כן**' : 'לא'}`, '', '| אבחון | עסקאות | תוחלת נטו | גולמי | הצלחה | PF | רווח סמך 95% | p | ירידה מקסימלית |', '|---|---|---|---|---|---|---|---|---|');
  for (const [name, fn] of [['השוק כולו ירד (SPY ≤ −1%)', (x) => x.market], ['רק המניה (SPY > −1%)', (x) => !x.market], ['הסקטור ירד (≤ −1%)', (x) => x.sector === true], ['הסקטור לא ירד', (x) => x.sector === false], ['סקטור לא ידוע', (x) => x.sector == null], ['יום דוח או אחריו', (x) => x.earn], ['בלי דוח', (x) => !x.earn]]){
    const st = stats(tr.filter(fn)); res[per][name] = st; md.push(row(name, st)); }
  md.push('', '| שנה | עסקאות | תוחלת נטו | גולמי | הצלחה | PF | רווח סמך 95% | p | ירידה מקסימלית |', '|---|---|---|---|---|---|---|---|---|');
  for (const y of [...new Set(tr.map((x) => Math.floor(x.key / 10000)))].sort()){ const st = stats(tr.filter((x) => Math.floor(x.key / 10000) === y)); res[per][y] = st; md.push(row(String(y), st)); }
  md.push('');
}
const ok = res.val.pass && res.exposed.pass;
md.push(`**מסקנה לפי הפרוטוקול:** ${ok ? '**עובר בשתי התקופות** — מועמד. 2025–2026 נשאר סגור עד אישור מפורש של מאיר.' : '**נכשל** — לא עובר בשתי התקופות. לא משנים סף, שעה או מסנן.'}`, '');

// ---- שחזור Iwanaga & Sakemoto ----
md.push('## שחזור Iwanaga & Sakemoto (2026): תשואת הלילה מול חצי השעה הראשונה', '');
res.replication = {};
for (const e of ['SPY', 'QQQ']){
  const { daily, byDay } = load(e), x = [], y = [], keys = [];
  for (let j = 1; j < daily.length; j++){ const k = daily[j].key; if (k < 20160201) continue; const d = byDay.get(k); const p10 = d ? at(d, 600) : null; if (!(p10 > 0)) continue;
    x.push(daily[j].o / adjPrev(e, daily, j) - 1); y.push(p10 / daily[j].o - 1); keys.push(k); }
  const r = O.olsNW(x, y), qn = O.expandingQuintiles(x), byQ = [1, 2, 3, 4, 5].map((q) => { const v = y.filter((_, i) => qn[i] === q); return { q, n: v.length, mean: v.reduce((a, b) => a + b, 0) / (v.length || 1) }; });
  const strat = []; for (let i = 0; i < x.length; i++){ if (qn[i] !== 1 && qn[i] !== 5) continue; const side = qn[i] === 1 ? 1 : -1, d = byDay.get(keys[i]), o = daily.find((z) => z.key === keys[i]).o, p10 = at(d, 600);
    const t = O.trade(o, p10, -1, -1); /* 1 נ"ב לצד: hs = −1 → −1 + 2 */ strat.push({ key: keys[i], grossPct: side * (p10 / o - 1), net: side * (t.gross) - (t.gross - t.net) }); }
  const st = stats(strat); res.replication[e] = { reg: r, byQ, strat: st };
  md.push(`### ${e} (${x.length} ימים, 2016-02..2024-12)`, '', `רגרסיה r_FH = a + b·r_ON: b = ${r.b.toFixed(3)}, t (Newey-West, 5) = ${r.t.toFixed(2)}. ${r.b < 0 && r.t < -1.96 ? 'שלילי ומובהק — כמו במאמר.' : r.b < 0 ? 'שלילי אבל לא מובהק.' : 'לא שלילי — לא כמו במאמר.'}`, '',
    '| חמישון תשואת לילה (לפי עבר בלבד) | ימים | ממוצע פתיחה→10:00 |', '|---|---|---|', ...byQ.map((q) => `| ${q.q} | ${q.n} | ${pct(q.mean, 3)} |`), '',
    `אסטרטגיה (מחקר בלבד): לונג בחמישון 1, שורט בחמישון 5, פתיחה→10:00, עלות 1 נ"ב לצד + עמלה:`, '', ...HDR, row('כל התקופה', st));
  for (const y0 of [...new Set(strat.map((z) => Math.floor(z.key / 10000)))].sort()) md.push(row(String(y0), stats(strat.filter((z) => Math.floor(z.key / 10000) === y0))));
  md.push('');
}
writeFileSync(join(OUT, 'run1.md'), md.join('\n') + '\n'); writeFileSync(join(OUT, 'run1.json'), JSON.stringify({ dq: { ...dq, openDiffBps: undefined }, res }));
console.error('done');
