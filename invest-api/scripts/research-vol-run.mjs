#!/usr/bin/env node
// מניות תנודתיות (invest/docs/research/volatile/PROTOCOL_v1.0.md) — הרצה אחת על נתוני המטמון. תקופה ראשית 2020–2024 (קריטריון נעול), מבחן 2025-01..2026-11 (PROTOCOL_v1.1).
// לכל משפחה × יקום (15/10/5): עסקאות → חשבון של 100,000$ (עד 5 פוזיציות של 20,000$) + סטטיסטיקה לכל עסקה → דוח מצטבר לריפו.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { nyDayKey, nyMinuteOfDay } from '../engine/daytrading.js';
import { FAMILIES, prepSymbolDay, capacity, SLOTS, prepSelections } from '../engine/volatile-families.js';
import { COST, dailyPnl, seriesStats, tradeStats, holm } from '../engine/volatile-stats.js';
import { UNIVERSE } from '../engine/volatile.js';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
let DATA = arg('--data'); const OUT = 'invest/docs/research/volatile/results', LAST_KEY = 20261130, P1_END = 20241231;
const log = (...a) => console.error(new Date().toISOString().slice(11, 19), ...a);
const rd = (...p) => JSON.parse(readFileSync(join(DATA, ...p), 'utf8'));

function loadMinute(s){
  const f = join(DATA, 'minute', s + '.bin'); if (!existsSync(f)) return null;
  const buf = readFileSync(f), n = buf.length / 24, byDay = new Map();
  for (let i = 0; i < n; i++){
    const p = i * 24, ts = buf.readInt32LE(p) * 60, k = nyDayKey(ts); if (k > LAST_KEY) continue;
    let d = byDay.get(k); if (!d){ d = { t: [], o: [], h: [], l: [], c: [], v: [] }; byDay.set(k, d); }
    d.t.push(nyMinuteOfDay(ts)); d.o.push(buf.readFloatLE(p + 4)); d.h.push(buf.readFloatLE(p + 8)); d.l.push(buf.readFloatLE(p + 12)); d.c.push(buf.readFloatLE(p + 16)); d.v.push(buf.readFloatLE(p + 20));
  }
  return byDay;
}

// בונה את ההקשר ואת כל העסקאות (גם לביקורת המנוע ולמחקר ההמשך של B3)
export async function build(dataDir = DATA){
  DATA = dataDir;
  const months = rd('universe.json'), splits = rd('splits.json');
  const splitDays = new Set(splits.map((x) => `${x.s}:${x.ex.replace(/-/g, '')}`));
  const ymOf = (k) => `${Math.floor(k / 10000)}-${String(Math.floor(k / 100) % 100).padStart(2, '0')}`;
  // לוח ימי מסחר מ-SPY
  const spyD = rd('daily', 'SPY.json'), qqqD = rd('daily', 'QQQ.json');
  const cal = spyD.map((r) => r[0]).filter((k) => k >= 20200101 && k <= LAST_KEY);
  const mkt = { SPY: { daily: spyD, raw: rd('raw', 'SPY.json'), minute: loadMinute('SPY') }, QQQ: { daily: qqqD, raw: rd('raw', 'QQQ.json'), minute: loadMinute('QQQ') } };
  for (const x of Object.values(mkt)) x.idx = new Map(x.daily.map((r, i) => [r[0], i]));
  // לכל מניה: הימים שבהם היא ביקום ובאיזה מקום
  const rankOn = new Map();   // key → [{s, rank}]
  for (const k of cal){ const list = months[ymOf(k)] || []; rankOn.set(k, list.map((x, r) => ({ s: x.s, rank: r }))); }
  const syms = [...new Set(Object.values(months).flat().map((x) => x.s))];
  const stock = {};
  for (const s of syms){
    if (!existsSync(join(DATA, 'daily', s + '.json'))) continue;
    const daily = rd('daily', s + '.json'), raw = rd('raw', s + '.json');
    stock[s] = { daily, raw, idx: new Map(daily.map((r, i) => [r[0], i])), ridx: new Map(raw.map((r, i) => [r[0], i])) };
    // פיצול שלא ברשימה: יחס גולמי/מתואם שקופץ ביותר מ-20% בין יומיים → יום פיצול
    const R = stock[s].ridx; let prev = null;
    for (const r of daily){ const q = R.get(r[0]); if (q == null) continue; const f = raw[q][4] / r[4]; if (prev != null && Math.abs(f / prev - 1) > 0.2) splitDays.add(`${s}:${r[0]}`); prev = f; }
  }
  log('symbols', Object.keys(stock).length, 'days', cal.length);
  // עסקאות לפי משפחה — כל המשפחות רצות על יקום 15; המשפחות שבוחרות "מתוך היקום" רצות לכל גודל בנפרד
  const trades = {};   // `${fam}|${N}` → [trade]
  const ctx = { cal, rankOn, stock, mkt, splitDays, months, ymOf, ci: new Map(cal.map((k, i) => [k, i])) };
  // SPY: שינוי עד 09:25 מול סגירת אתמול (ל-B3)
  ctx.spyPm = new Map();
  for (const k of cal){ const d = mkt.SPY.minute?.get(k), rj = mkt.SPY.raw.findIndex((r) => r[0] === k); if (!d || rj < 1) continue; let p = null; for (let i = 0; i < d.t.length && d.t[i] + 1 <= 565; i++) p = d.c[i]; if (p != null) ctx.spyPm.set(k, p / mkt.SPY.raw[rj - 1][4] - 1); }
  ctx.sel = prepSelections(ctx);
  const kN = (base, N) => Math.min(base, Math.max(1, Math.floor(N / 3)));
  const okN = (F, t, N) => { if (!t.needRank) return true; const l = t.needRank.list.filter((r) => r < N); const pos = l.indexOf(t.needRank.rank); return pos >= 0 && pos < kN(3, N); };
  // משפחות יומיות (על נרות יומיים בלבד)
  for (const F of FAMILIES.filter((f) => f.kind === 'daily')){
    for (const N of UNIVERSE.SUBS){ trades[`${F.id}|${N}`] = F.run(ctx, N); }
    log(F.id, UNIVERSE.SUBS.map((N) => trades[`${F.id}|${N}`].length).join('/'));
  }
  // משפחות תוך-יומיות: מניה אחרי מניה (נרות דקה בזיכרון למניה אחת בכל פעם)
  const intra = FAMILIES.filter((f) => f.kind === 'intraday');
  for (const F of intra) for (const N of UNIVERSE.SUBS) trades[`${F.id}|${N}`] = [];
  let done = 0;
  for (const s of Object.keys(stock)){
    const minute = loadMinute(s); if (!minute) continue;
    // כל ימי הדקה של המניה (גם מחוץ ליקום — לעדכון מצב: ממוצעים, מחזור ממוצע); מסחר רק בימים שבהם היא ביקום
    for (const k of [...minute.keys()].sort((a, b) => a - b)){
      if (k > LAST_KEY) continue;
      if (splitDays.has(`${s}:${k}`)) continue;                 // יום פיצול: מחיר אתמול בבסיס אחר — בלי מסחר תוך-יומי
      const r = k >= 20200101 ? (rankOn.get(k) || []).find((x) => x.s === s) : null;
      const day = prepSymbolDay(ctx, s, k, minute); if (!day) continue;
      day.trade = !!r;
      for (const F of intra){
        const out = F.run(ctx, day); if (!out || !r) continue;
        for (const t of [].concat(out)) for (const N of UNIVERSE.SUBS) if (r.rank < N && okN(F, t, N)) trades[`${F.id}|${N}`].push({ ...t, s, key: k, keyOut: k, rank: r.rank, ...(F.slotN ? { slot: 1 / N } : {}) });
      }
    }
    if (++done % 25 === 0) log('intraday', done, '/', Object.keys(stock).length);
  }
  return { ctx, trades, cal };
}

async function main(){
  mkdirSync(OUT, { recursive: true });
  const { ctx, trades, cal } = await build();
  // ---- סיכום: תקופה ראשית 2020–2024 (קריטריון נעול, v1.0) ומבחן 2025-01..2026-11 (v1.1) ----
  const P1 = (x) => x.filter(([k]) => k <= P1_END), P2 = (x) => x.filter(([k]) => k > P1_END);
  const rows = [];
  for (const F of FAMILIES) for (const N of UNIVERSE.SUBS){
    const all = trades[`${F.id}|${N}`] || [];
    const acct = F.kind === 'intraday' ? capacity(all, F.slotN ? N : SLOTS) : all;   // יומיות: הגודל נקבע במשפחה (מנות), בלי תקרת 5
    const ser = Object.fromEntries(COST.BPS.map((b) => [b, dailyPnl(acct, b, cal)]));
    const boot = (b) => ({ boot: b === COST.DECIDE ? 2000 : 0 });
    const st = Object.fromEntries(COST.BPS.map((b) => [b, seriesStats(P1(ser[b]), boot(b))]));
    const st2 = Object.fromEntries(COST.BPS.map((b) => [b, seriesStats(P2(ser[b]), boot(b))]));
    const tr = Object.fromEntries(COST.BPS.map((b) => [b, tradeStats(all.filter((t) => t.key <= P1_END), b)]));
    const tr2 = Object.fromEntries(COST.BPS.map((b) => [b, tradeStats(all.filter((t) => t.key > P1_END), b)]));
    const years = seriesStats(ser[COST.DECIDE], { boot: 0 }).years;
    rows.push({ fam: F.id, name: F.name, N, nAll: all.filter((t) => t.key <= P1_END).length, nAll2: all.filter((t) => t.key > P1_END).length, nAcct: acct.length, st, st2, tr, tr2, years });
  }
  const bench = benchmarks(ctx, P1, P2);
  const ps = holm(rows.map((r) => r.st[COST.DECIDE].p ?? 1)); rows.forEach((r, i) => { r.pHolm = ps[i]; });
  for (const r of rows){
    const d = r.st[COST.DECIDE], hi = r.st[20];
    r.crit = { A: d.annPct > 0 && r.pHolm < 0.05, B: d.posYears >= 4, C: hi.annPct > 0, D: d.sharpe > bench.p1.QQQ.sharpe };
    r.pass = Object.values(r.crit).every(Boolean);
    const e = r.st2[COST.DECIDE];
    r.test = e.annPct > 0 && r.st2[20].annPct > 0 && e.sharpe > bench.p2.QQQ.sharpe;   // v1.1: מחזיקה במבחן
  }
  writeFileSync(join(OUT, 'diag-b3.md'), diagB3(ctx, trades));
  writeFileSync(join(OUT, 'run1.json'), JSON.stringify({ protocol: 'volatile v1.1', rows, bench }, null, 1));
  writeFileSync(join(OUT, 'run1.md'), report(rows, bench));
  console.log(report(rows, bench).slice(0, 6000));
}

// אבחון (לא חלק מהקריטריון, נוסף אחרי ההרצה הראשונה — הסבר בלבד): האם הרווח של B ו-B3 הוא תנועת השוק באותו חלון (09:30→10:00)?
function diagB3(ctx, trades){
  const win = (sym, k) => { const d = ctx.mkt[sym].minute?.get(k); if (!d) return null; let o = null, x = null; for (let i = 0; i < d.t.length; i++){ if (o == null && d.t[i] >= 570) o = d.o[i]; if (x == null && d.t[i] >= 600){ x = d.o[i]; break; } } return o > 0 && x > 0 ? x / o - 1 : null; };
  const f = (x, d = 1) => (x == null || !Number.isFinite(x) ? '—' : x.toFixed(d));
  const L = ['# אבחון B ו-B3 — האם זו תנועת השוק? (לא חלק מהקריטריון; הסבר בלבד)', '', 'לכל עסקה: תשואת המניה 09:30→10:00 מול QQQ ו-SPY באותו חלון ובאותו יום. β = שיפוע רגרסיה על העסקאות. עודף = ממוצע המניה − β × ממוצע QQQ.', '',
    '| כלל | N | תקופה | עסקאות | ימים | מניה נ"ב | QQQ נ"ב | SPY נ"ב | β מול QQQ | עודף נ"ב | t של העודף | 5 הימים הטובים — חלק מהרווח | QQQ לבד בימים האלה, נ"ב ליום |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|'];
  for (const fam of ['or_B', 'or_B3']) for (const N of UNIVERSE.SUBS) for (const [lab, lo, hi] of [['2020–2024', 0, 20241231], ['2025–26', 20250101, 99999999]]){
    const T = (trades[`${fam}|${N}`] || []).filter((t) => t.key >= lo && t.key <= hi).map((t) => ({ k: t.key, r: t.ret, q: win('QQQ', t.key), s: win('SPY', t.key) })).filter((t) => t.q != null && t.s != null);
    const n = T.length; if (n < 5){ L.push(`| ${fam} | ${N} | ${lab} | ${n} | | | | | | | | | |`); continue; }
    const m = (a) => a.reduce((x, y) => x + y, 0) / a.length, mr = m(T.map((t) => t.r)), mq = m(T.map((t) => t.q)), ms = m(T.map((t) => t.s));
    let cov = 0, vq = 0; for (const t of T){ cov += (t.r - mr) * (t.q - mq); vq += (t.q - mq) ** 2; } const beta = vq > 0 ? cov / vq : 0;
    const ex = T.map((t) => t.r - beta * t.q), me = m(ex), sde = Math.sqrt(ex.reduce((a, x) => a + (x - me) ** 2, 0) / (n - 1));
    // t לפי ימים (עסקאות באותו יום תלויות)
    const byDay = new Map(); for (let i = 0; i < n; i++) byDay.set(T[i].k, [...(byDay.get(T[i].k) || []), ex[i]]);
    const dm = [...byDay.values()].map(m), mdm = m(dm), sdd = Math.sqrt(dm.reduce((a, x) => a + (x - mdm) ** 2, 0) / Math.max(1, dm.length - 1)), tD = sdd > 0 ? mdm / (sdd / Math.sqrt(dm.length)) : 0;
    const dayPnl = new Map(); for (const t of T) dayPnl.set(t.k, (dayPnl.get(t.k) || 0) + t.r);
    const pos = [...dayPnl.values()].sort((a, b) => b - a), tot = pos.reduce((a, b) => a + b, 0), top5 = pos.slice(0, 5).reduce((a, b) => a + b, 0);
    const qDays = m([...dayPnl.keys()].map((k) => win('QQQ', k)));
    L.push(`| ${fam} | ${N} | ${lab} | ${n} | ${dayPnl.size} | ${f(mr * 1e4)} | ${f(mq * 1e4)} | ${f(ms * 1e4)} | ${f(beta, 2)} | ${f(me * 1e4)} | ${f(tD, 2)} | ${f(tot > 0 ? top5 / tot * 100 : NaN, 0)}% | ${f(qDays * 1e4)} |`);
  }
  return L.join('\n') + '\n';
}

function benchmarks({ cal, months, stock, mkt, ymOf }, P1, P2){
  const series = {};
  const r = (D, k) => { const j = D.idx.get(k); return j > 0 ? D.daily[j][4] / D.daily[j - 1][4] - 1 : 0; };
  const toSer = (rets) => cal.map((k, i) => [k, (rets[i] || 0) * COST.capital]);
  series.QQQ = toSer(cal.map((k) => r(mkt.QQQ, k)));
  series.SPY = toSer(cal.map((k) => r(mkt.SPY, k)));
  for (const N of UNIVERSE.SUBS){
    // משקל שווה, נקנה בסגירת יום ההחלטה; עלות 10 נ"ב לצד על המחזור החודשי
    const rets = cal.map((k, i) => {
      const list = (months[ymOf(k)] || []).slice(0, N); if (!list.length) return 0;
      let acc = 0, n = 0; for (const x of list){ const S = stock[x.s]; if (!S) continue; acc += r(S, k); n++; }
      let ret = n ? acc / n : 0;
      if (i === 0 || ymOf(cal[i - 1]) !== ymOf(k)){ const prev = i ? new Set((months[ymOf(cal[i - 1])] || []).slice(0, N).map((x) => x.s)) : new Set(); const turn = list.filter((x) => !prev.has(x.s)).length / N; ret -= 2 * turn * COST.DECIDE / 1e4; }
      return ret;
    });
    series['החזקת ' + N] = toSer(rets);
  }
  const st = (f) => Object.fromEntries(Object.entries(series).map(([k, v]) => [k, seriesStats(f(v), { boot: 0 })]));
  return { p1: st(P1), p2: st(P2), years: Object.fromEntries(Object.entries(series).map(([k, v]) => [k, seriesStats(v, { boot: 0 }).years])) };
}

function report(rows, bench){
  const f = (x, d = 1) => (x == null || !Number.isFinite(x) ? '—' : x.toFixed(d));
  const YRS = [2020, 2021, 2022, 2023, 2024, 2025, 2026];
  const L = [];
  L.push('# מניות תנודתיות — הרצה 1 (PROTOCOL v1.0 + v1.1)', '', `עלות להחלטה: ${COST.DECIDE} נ"ב לצד + עמלה. חשבון 100,000$; תוך-יומיות: עד ${SLOTS} פוזיציות של 20,000$.`,
    'תקופה ראשית 01/2020–12/2024 (קריטריון A–D נעול). מבחן 01/2025–11/2026 (נפתח באישור מאיר 2/12/2026).', '');
  L.push('## השוואה', '', '| | 2020–2024 שנתי % | שארפ | ירידה מקס % | 2025–26 שנתי % | שארפ | ירידה מקס % |', '|---|---|---|---|---|---|---|');
  for (const k of Object.keys(bench.p1)){ const a = bench.p1[k], b = bench.p2[k]; L.push(`| ${k} | ${f(a.annPct)} | ${f(a.sharpe, 2)} | ${f(a.maxDDPct)} | ${f(b.annPct)} | ${f(b.sharpe, 2)} | ${f(b.maxDDPct)} |`); }
  L.push('', '## תקופה ראשית 2020–2024', '', '| משפחה | N | עסקאות (כולן / בחשבון, כל התקופות) | גולמי נ"ב לעסקה | נטו נ"ב לעסקה | PF | שנתי % (0/5/10/20 נ"ב) | שארפ | ירידה % | שנים חיוביות | p | p אחרי Holm | עובר |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows){
    const d = r.st[COST.DECIDE], t = r.tr[COST.DECIDE];
    L.push(`| ${r.name} | ${r.N} | ${r.nAll} / ${r.nAcct} | ${f(r.tr[0].grossBps)} | ${f(t.avgBps)} | ${f(t.pf, 2)} | ${COST.BPS.map((b) => f(r.st[b].annPct)).join(' / ')} | ${f(d.sharpe, 2)} | ${f(d.maxDDPct)} | ${d.posYears}/5 | ${f(d.p, 3)} | ${f(r.pHolm, 3)} | ${r.pass ? '✅' : '❌ ' + Object.entries(r.crit).filter(([, v]) => !v).map(([k]) => k).join('')} |`);
  }
  L.push('', '## מבחן 2025-01..2026-11', '', '| משפחה | N | עסקאות | גולמי נ"ב לעסקה | נטו נ"ב לעסקה | PF | שנתי % (0/5/10/20 נ"ב) | שארפ | ירידה % | p (בלי תיקון) | מחזיקה במבחן | עברה בראשית |', '|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows){
    const d = r.st2[COST.DECIDE], t = r.tr2[COST.DECIDE];
    L.push(`| ${r.name} | ${r.N} | ${r.nAll2} | ${f(r.tr2[0].grossBps)} | ${f(t.avgBps)} | ${f(t.pf, 2)} | ${COST.BPS.map((b) => f(r.st2[b].annPct)).join(' / ')} | ${f(d.sharpe, 2)} | ${f(d.maxDDPct)} | ${f(d.p, 3)} | ${r.test ? '✅' : '❌'} | ${r.pass ? '✅' : '❌'} |`);
  }
  L.push('', '## לפי שנה (נטו, 10 נ"ב, % מההון; 2026 = ינואר–נובמבר)', '', '| | N | ' + YRS.join(' | ') + ' |', '|---|---|' + YRS.map(() => '---').join('|') + '|');
  for (const [k, y] of Object.entries(bench.years)) L.push(`| ${k} | | ${YRS.map((x) => f(y[x])).join(' | ')} |`);
  for (const r of rows) L.push(`| ${r.name} | ${r.N} | ${YRS.map((y) => f(r.years[y])).join(' | ')} |`);
  return L.join('\n') + '\n';
}

if (process.argv[1] && process.argv[1].endsWith('research-vol-run.mjs')) main().catch((e) => { console.error(e); process.exit(1); });
