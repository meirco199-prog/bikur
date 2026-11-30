#!/usr/bin/env node
// מחקר המסחר המוקדם — הרצה (PROTOCOL_v1.0.md). --phase run1: פיתוח ואימות בלבד (ימי המבחן לא נקראים בכלל).
// --phase final: רק הגרסאות שנבחרו ב-results/candidates.json, במבחן, פעם אחת + Walk-Forward שנתי.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { nyMinuteOfDay, nyDayKey } from '../engine/daytrading.js';
import * as P from '../engine/premarket.js';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const DATA = arg('--data', join(process.env.HOME || '.', 'pmdata')), PHASE = arg('--phase', 'run1');
const OUT = 'invest/docs/research/premarket/results';
const log = (...a) => console.error(new Date().toISOString().slice(11, 19), ...a);
const universe = JSON.parse(readFileSync(join(DATA, 'universe.json'), 'utf8'));
const inUni = (s, key) => s === 'SPY' || s === 'QQQ' || (universe[String(Math.floor(key / 10000))] || []).includes(s);
const syms = [...new Set([...Object.values(universe).flat(), 'SPY', 'QQQ'])];
const V11 = PHASE === 'run1b'; // תיקון v1.1: E1 וסטטיסטיקות 09:15 לפי נרות עד 09:15
const want = (key) => PHASE === 'final' ? P.period(key) === 'test' : P.period(key) !== 'test';
const cands = PHASE === 'final' ? JSON.parse(readFileSync(join(OUT, 'candidates.json'), 'utf8')).keys : null;
const VARS = cands ? P.GRID.filter((v) => cands.includes(v.k)) : P.GRID;

// חלק א': מצבר לפי תקופה|קבוצה|מסלול → מערכי תשואות לכל קטע
const SEG = ['e1ToOpen', 'openTo10', 'tenToClose', 'openToClose', 'e1ToClose'];
const A = new Map(); const addA = (k, s) => { let r = A.get(k); if (!r){ r = Object.fromEntries(SEG.map((x) => [x, []])); A.set(k, r); } for (const x of SEG) if (s[x] != null) r[x].push(s[x]); };
const A15 = new Map(); const OBS15 = { dev: { n: 0, openBelowE1: 0, tenBelowOpen: 0, closeBelowOpen: 0 }, val: { n: 0, openBelowE1: 0, tenBelowOpen: 0, closeBelowOpen: 0 } };
const OBS = { dev: { n: 0, openBelowE1: 0, tenBelowOpen: 0, closeBelowOpen: 0 }, val: { n: 0, openBelowE1: 0, tenBelowOpen: 0, closeBelowOpen: 0 } };
const TR = new Map(VARS.map((v) => [v.k, { long: [], short: [] }])); const TR2 = new Map(VARS.map((v) => [v.k, []])); // TR2 = עלויות כפולות
const dq = { days: 0, noPre: 0, noOpen: 0 };

for (const s of syms){
  const f = join(DATA, 'm5', s + '.bin'); if (!existsSync(f)) continue;
  const buf = readFileSync(f), n = buf.length / 24;
  const daily = JSON.parse(readFileSync(join(DATA, 'daily', s + '.json'), 'utf8'));
  const dIdx = new Map(daily.map((d, i) => [d.key, i]));
  // נרות לפי יום
  const byDay = new Map();
  for (let i = 0; i < n; i++){ const p = i * 24, ts = buf.readInt32LE(p) * 60, k = nyDayKey(ts); let d = byDay.get(k); if (!d){ d = { t: [], o: [], h: [], l: [], c: [], v: [] }; byDay.set(k, d); }
    d.t.push(nyMinuteOfDay(ts)); d.o.push(buf.readFloatLE(p + 4)); d.h.push(buf.readFloatLE(p + 8)); d.l.push(buf.readFloatLE(p + 12)); d.c.push(buf.readFloatLE(p + 16)); d.v.push(buf.readFloatLE(p + 20)); }
  const keys = [...byDay.keys()].sort((a, b) => a - b), pmVols = [];
  for (const key of keys){
    const d = byDay.get(key);
    let pv = 0; for (let i = 0; i < d.t.length && d.t[i] + 5 <= P.T.PM_END; i++) pv += d.v[i];
    const avgPv = pmVols.length >= 10 ? pmVols.slice(-20).reduce((a, b) => a + b, 0) / Math.min(20, pmVols.length) : null; pmVols.push(pv);
    if (!want(key) || !inUni(s, key) || key > 20261013) continue;
    // סגירת אתמול וממוצע 20 מהנרות היומיים (ימים לפני key)
    let j = dIdx.get(key); if (j === undefined){ j = daily.findIndex((x) => x.key > key); if (j < 0) j = daily.length; }
    if (j < 21) continue;
    const prevClose = daily[j - 1].c, ma20 = daily.slice(j - 20, j).reduce((a, x) => a + x.c, 0) / 20, ctx = { aboveMa20: prevClose > ma20 };
    dq.days++;
    const fe = P.features(d, prevClose, avgPv); if (!fe){ dq.noPre++; continue; }
    const pr = P.prices(d); if (!(pr.open > 0)){ dq.noOpen++; continue; }
    const per = P.period(key);
    const fe15 = V11 ? P.features(d, prevClose, avgPv, 555) : fe;
    if (PHASE !== 'final' && s !== 'SPY' && s !== 'QQQ'){
      const sg = P.segments(fe, pr, prevClose);
      addA(`${per}|${P.bucketOf(fe.pm)}|${fe.path}`, sg); addA(`${per}|${P.bucketOf(fe.pm)}|all`, sg);
      if (V11 && fe15 && pr.e1 > 0){ const sg15 = P.segments(fe15, pr, prevClose), k = `${per}|${P.bucketOf(fe15.pm)}`; let r = A15.get(k); if (!r){ r = { e1ToOpen: [], e1ToClose: [] }; A15.set(k, r); } if (sg15.e1ToOpen != null) r.e1ToOpen.push(sg15.e1ToOpen); if (sg15.e1ToClose != null) r.e1ToClose.push(sg15.e1ToClose);
        if (fe15.pm >= 0.01 && pr.p10 > 0 && pr.exit > 0){ const o = OBS15[per]; o.n++; if (pr.open < pr.e1) o.openBelowE1++; if (pr.p10 < pr.open) o.tenBelowOpen++; if (pr.exit < pr.open) o.closeBelowOpen++; } }
      if (fe.pm >= 0.01 && pr.e1 > 0 && pr.p10 > 0 && pr.exit > 0){ const o = OBS[per]; o.n++; if (pr.open < pr.e1) o.openBelowE1++; if (pr.p10 < pr.open) o.tenBelowOpen++; if (pr.exit < pr.open) o.closeBelowOpen++; }
    }
    if (s === 'SPY' || s === 'QQQ') continue; // הקרנות — רק כהקשר, לא בעסקאות
    for (const v of VARS){
      const fv = v.entry === 'E1' ? fe15 : fe; if (!fv) continue;
      const t = P.trade(d, fv, pr, ctx, v); if (t){ TR.get(v.k).long.push({ key, per, net: t.net, grossPct: t.grossPct }); const t2 = P.trade(d, fv, pr, ctx, v, 1, 2); TR2.get(v.k).push({ key, per, net: t2.net, grossPct: t2.grossPct }); }
      const ts = P.trade(d, fv, pr, ctx, v, -1); if (ts) TR.get(v.k).short.push({ key, per, net: ts.net, grossPct: ts.grossPct });
    }
  }
  log(s, 'days so far', dq.days);
}

const pct = (x, d = 2) => x == null || !isFinite(x) ? '—' : (x >= 0 ? '+' : '‎−') + Math.abs(x * 100).toFixed(d) + '%';
const usd = (x) => x == null ? '—' : (x >= 0 ? '+' : '‎−') + Math.abs(Math.round(x)).toLocaleString('en-US') + '$';
const f2 = (x) => x == null || !isFinite(x) ? '—' : x.toFixed(2);
const summ = (arr) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); return { n: arr.length, mean: arr.reduce((a, b) => a + b, 0) / arr.length, med: s[Math.floor(s.length / 2)], pos: arr.filter((x) => x > 0).length / arr.length }; };

if (PHASE === 'final'){
  const md = ['# מחקר המסחר המוקדם — מבחן סופי (2025-01-02 עד 2026-10-13), פעם אחת', '', '| גרסה | עסקאות | תוחלת נטו | PF | גולמי | t | עלויות כפולות PF | עובר |', '|---|---|---|---|---|---|---|---|'];
  const res = {};
  for (const v of VARS){ const s = P.stats(TR.get(v.k).long), s2 = P.stats(TR2.get(v.k)); const ok = s.n > 0 && s.exp > 0 && s.pf >= 1.1 && s.grossPct >= 0.0015; res[v.k] = { s, s2, ok };
    const wf = {}; for (const x of TR.get(v.k).long){ const y = Math.floor(x.key / 10000); (wf[y] ||= []).push(x); }
    res[v.k].wf = Object.fromEntries(Object.entries(wf).map(([y, a]) => [y, P.stats(a)]));
    md.push(`| ${v.k} | ${s.n} | ${usd(s.exp)} | ${f2(s.pf)} | ${pct(s.grossPct)} | ${f2(s.t)} | ${f2(s2.pf)} | ${ok ? '**כן**' : 'לא'} |`); }
  writeFileSync(join(OUT, 'final.md'), md.join('\n') + '\n'); writeFileSync(join(OUT, 'final.json'), JSON.stringify(res));
  process.exit(0);
}

// ---- run1: דוח ----
const md = [V11 ? '# מחקר המסחר המוקדם — הרצה 1ב (תיקון v1.1: כניסה ב-09:15 וסטטיסטיקות 09:15 רק לפי נרות עד 09:15). פיתוח ואימות בלבד' : '# מחקר המסחר המוקדם — הרצה 1: פיתוח 2018–2022 ואימות 2023–2024', '',
  `נתונים: ${dq.days} ימי-מניה; בלי מסחר מוקדם עד 09:25: ${dq.noPre}; בלי פתיחה: ${dq.noOpen}. המבחן (2025–2026) לא נקרא.`, '',
  '## חלק א\' — מה קורה בין המסחר המוקדם לסגירה (תיאור, ממוצע / חציון / % ימים חיוביים)', ''];
for (const per of ['dev', 'val']){
  md.push(`### ${per === 'dev' ? 'פיתוח 2018–2022' : 'אימות 2023–2024'}`, '', '| שינוי במוקדם (09:25) | מסלול | ימים | 09:15→פתיחה | פתיחה→10:00 | 10:00→סגירה | פתיחה→סגירה | 09:15→סגירה |', '|---|---|---|---|---|---|---|---|');
  for (const [b] of P.PM_BUCKETS) for (const path of ['build', 'fade', 'all']){
    const r = A.get(`${per}|${b}|${path}`); if (!r) continue;
    const cell = (x) => { const s = summ(r[x]); return s ? `${pct(s.mean)} / ${pct(s.med)} / ${Math.round(s.pos * 100)}%` : '—'; };
    md.push(`| ${b} | ${path === 'build' ? 'נבנה' : path === 'fade' ? 'נמוג' : 'הכול'} | ${r.openToClose.length} | ${cell('e1ToOpen')} | ${cell('openTo10')} | ${cell('tenToClose')} | ${cell('openToClose')} | ${cell('e1ToClose')} |`);
  }
  const o = OBS[per]; md.push('', `**בימים עם עלייה של 1%+ במוקדם (${o.n}):** הפתיחה נמוכה מהמחיר של 09:15 ב-${Math.round(o.openBelowE1 / o.n * 100)}%; המחיר ב-10:00 נמוך מהפתיחה ב-${Math.round(o.tenBelowOpen / o.n * 100)}%; הסגירה נמוכה מהפתיחה ב-${Math.round(o.closeBelowOpen / o.n * 100)}%.`, '');
}
if (V11){ md.push('### תיקון v1.1 — לפי השינוי עד 09:15 (מה שבאמת ידוע ב-09:15)', '', '| תקופה | שינוי עד 09:15 | ימים | 09:15→פתיחה | 09:15→סגירה |', '|---|---|---|---|---|');
  for (const per of ['dev', 'val']) for (const [b] of P.PM_BUCKETS){ const r = A15.get(`${per}|${b}`); if (!r) continue; const c = (x) => { const s = summ(r[x]); return s ? `${pct(s.mean)} / ${pct(s.med)} / ${Math.round(s.pos * 100)}%` : '—'; }; md.push(`| ${per === 'dev' ? 'פיתוח' : 'אימות'} | ${b} | ${r.e1ToOpen.length} | ${c('e1ToOpen')} | ${c('e1ToClose')} |`); }
  for (const per of ['dev', 'val']){ const o = OBS15[per]; md.push('', `**${per === 'dev' ? 'פיתוח' : 'אימות'} — עלייה של 1%+ עד 09:15 (${o.n} ימים):** פתיחה נמוכה מ-09:15 ב-${Math.round(o.openBelowE1 / o.n * 100)}%; 10:00 נמוך מהפתיחה ב-${Math.round(o.tenBelowOpen / o.n * 100)}%; סגירה נמוכה מהפתיחה ב-${Math.round(o.closeBelowOpen / o.n * 100)}%.`); } md.push(''); }
// חלק ב'
const rows = VARS.map((v) => { const a = TR.get(v.k).long, dev = a.filter((x) => x.per === 'dev'), val = a.filter((x) => x.per === 'val');
  const sd = P.stats(dev, { boot: 1000 }), sv = P.stats(val), s2 = P.stats(TR2.get(v.k).filter((x) => x.per === 'dev'));
  const sh = TR.get(v.k).short; return { v, sd, sv, s2, shd: P.stats(sh.filter((x) => x.per === 'dev')), shv: P.stats(sh.filter((x) => x.per === 'val')) }; });
const ps = rows.map((r) => r.sd.p ?? 1), adj = P.holm(ps); rows.forEach((r, i) => { r.pAdj = adj[i]; });
const pass = (r) => r.sd.n >= 100 && r.sv.n >= 50 && r.sd.exp > 0 && r.sv.exp > 0 && r.sd.pf >= 1.1 && r.sv.pf >= 1.1 && r.sd.grossPct >= 0.0015 && r.sv.grossPct >= 0.0015 && r.pAdj < 0.05;
const sel = rows.filter(pass).sort((a, b) => b.sd.t - a.sd.t).slice(0, 3);
md.push('## חלק ב\' — כללי לונג (288 גרסאות). 25 הגבוהות בפיתוח לפי t', '', 'עסקה של 20,000$, עלויות בפועל (מוקדם 8 נ"ב לצד, רגיל 2, סטופ +10), עמלה קבועה × 1.3.', '',
  '| גרסה | פיתוח: עסקאות | תוחלת נטו | PF | גולמי | t | p אחרי Holm | אימות: עסקאות | תוחלת נטו | PF | גולמי | עלויות כפולות PF | עובר |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of rows.filter((r) => r.sd.n >= 100).sort((a, b) => b.sd.t - a.sd.t).slice(0, 25))
  md.push(`| ${r.v.k} | ${r.sd.n} | ${usd(r.sd.exp)} | ${f2(r.sd.pf)} | ${pct(r.sd.grossPct)} | ${f2(r.sd.t)} | ${f2(r.pAdj)} | ${r.sv.n} | ${usd(r.sv.exp)} | ${f2(r.sv.pf)} | ${pct(r.sv.grossPct)} | ${f2(r.s2.pf)} | ${pass(r) ? '**כן**' : 'לא'} |`);
// סיכום לפי ממד (ממוצע תוחלת נטו של כל הגרסאות בכל ערך) — איזה כיוון/מסלול/כניסה עדיפים
md.push('', '### לפי ממד (תוחלת נטו ממוצעת לעסקה, על כל הגרסאות עם ≥100 עסקאות בפיתוח)', '', '| ממד | ערך | פיתוח | אימות |', '|---|---|---|---|');
for (const [dim, vals] of [['dir', ['up', 'down']], ['path', ['build', 'fade', 'all']], ['trend', ['ma20', 'all']], ['entry', ['E1', 'E2', 'E3', 'E4']], ['exit', ['X1', 'X2']]]){
  for (const val of vals){ const rr = rows.filter((r) => r.v[dim] === val && r.sd.n >= 100); if (!rr.length) continue;
    const m = (f) => rr.reduce((a, r) => a + (r[f].exp || 0), 0) / rr.length; md.push(`| ${dim} | ${val} | ${usd(m('sd'))} | ${usd(m('sv'))} |`); } }
const bestShort = rows.filter((r) => r.shd.n >= 100).sort((a, b) => b.shd.t - a.shd.t)[0];
if (bestShort) md.push('', `שורט (לידיעה בלבד, לא נבחר): הגבוה בפיתוח ${bestShort.v.k} — פיתוח ${usd(bestShort.shd.exp)} PF ${f2(bestShort.shd.pf)}, אימות ${usd(bestShort.shv.exp)} PF ${f2(bestShort.shv.pf)}.`);
md.push('', `**מועמדות למבחן הסופי** (נטו חיובי ו-PF ≥ 1.1 בפיתוח ובאימות, גולמי ≥ 0.15% בשניהם, p אחרי Holm < 0.05): ${sel.length ? sel.map((r) => r.v.k).join(', ') : '**אין — המבחן לא נפתח.**'}`);
writeFileSync(join(OUT, V11 ? 'run1b.md' : 'run1.md'), md.join('\n') + '\n');
writeFileSync(join(OUT, V11 ? 'run1b.json' : 'run1.json'), JSON.stringify({ dq, obs: OBS, obs15: OBS15, partA: Object.fromEntries([...A].map(([k, r]) => [k, Object.fromEntries(SEG.map((x) => [x, summ(r[x])]))])), rows: rows.map((r) => ({ k: r.v.k, dev: r.sd, val: r.sv, dbl: r.s2, pAdj: r.pAdj, pass: pass(r) })), selected: sel.map((r) => r.v.k) }));
if (sel.length && !V11) writeFileSync(join(OUT, 'candidates.json'), JSON.stringify({ lockedAt: new Date().toISOString(), keys: sel.map((r) => r.v.k) }, null, 1));
log('done');
