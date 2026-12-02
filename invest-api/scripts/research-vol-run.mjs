#!/usr/bin/env node
// מניות תנודתיות (invest/docs/research/volatile/PROTOCOL_v1.0.md) — הרצה אחת על נתוני המטמון. עד 31/12/2024 בלבד.
// לכל משפחה × יקום (15/10/5): עסקאות → חשבון של 100,000$ (עד 5 פוזיציות של 20,000$) + סטטיסטיקה לכל עסקה → דוח מצטבר לריפו.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { nyDayKey, nyMinuteOfDay } from '../engine/daytrading.js';
import { FAMILIES, prepSymbolDay, capacity, SLOTS, prepSelections } from '../engine/volatile-families.js';
import { COST, dailyPnl, seriesStats, tradeStats, holm } from '../engine/volatile-stats.js';
import { UNIVERSE } from '../engine/volatile.js';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const DATA = arg('--data'), OUT = 'invest/docs/research/volatile/results', LAST_KEY = 20241231;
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

async function main(){
  mkdirSync(OUT, { recursive: true });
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
  // ---- סיכום ----
  const rows = [];
  for (const F of FAMILIES) for (const N of UNIVERSE.SUBS){
    const all = trades[`${F.id}|${N}`] || [];
    const acct = F.kind === 'intraday' ? capacity(all, F.slotN ? N : SLOTS) : all;   // יומיות: הגודל נקבע במשפחה (מנות), בלי תקרת 5
    const ser = Object.fromEntries(COST.BPS.map((b) => [b, dailyPnl(acct, b, cal)]));
    const st = Object.fromEntries(COST.BPS.map((b) => [b, seriesStats(ser[b], { boot: b === COST.DECIDE ? 2000 : 0 })]));
    const tr = Object.fromEntries(COST.BPS.map((b) => [b, tradeStats(all, b)]));
    rows.push({ fam: F.id, name: F.name, N, nAll: all.length, nAcct: acct.length, st, tr });
  }
  // בנצ'מרקים: החזקת היקום במשקל שווה (איזון חודשי) ו-QQQ
  const bench = benchmarks(ctx);
  const ps = holm(rows.map((r) => r.st[COST.DECIDE].p ?? 1)); rows.forEach((r, i) => { r.pHolm = ps[i]; });
  const qqqSharpe = bench.QQQ.sharpe;
  for (const r of rows){
    const d = r.st[COST.DECIDE], hi = r.st[20];
    r.crit = { A: d.annPct > 0 && r.pHolm < 0.05, B: d.posYears >= 4, C: hi.annPct > 0, D: d.sharpe > qqqSharpe };
    r.pass = Object.values(r.crit).every(Boolean);
  }
  writeFileSync(join(OUT, 'run1.json'), JSON.stringify({ protocol: 'volatile v1.0', rows, bench }, null, 1));
  writeFileSync(join(OUT, 'run1.md'), report(rows, bench));
  console.log(report(rows, bench).slice(0, 6000));
}

function benchmarks({ cal, months, stock, mkt, ymOf }){
  const out = {};
  const ser = (rets) => seriesStats(cal.map((k, i) => [k, (rets[i] || 0) * COST.capital]), { boot: 0 });
  const r = (D, k) => { const j = D.idx.get(k); return j > 0 ? D.daily[j][4] / D.daily[j - 1][4] - 1 : 0; };
  out.QQQ = ser(cal.map((k) => r(mkt.QQQ, k)));
  out.SPY = ser(cal.map((k) => r(mkt.SPY, k)));
  for (const N of UNIVERSE.SUBS){
    // משקל שווה, נקנה בסגירת יום ההחלטה; עלות 10 נ"ב לצד על המחזור החודשי
    const rets = cal.map((k, i) => {
      const list = (months[ymOf(k)] || []).slice(0, N); if (!list.length) return 0;
      let acc = 0, n = 0; for (const x of list){ const S = stock[x.s]; if (!S) continue; acc += r(S, k); n++; }
      let ret = n ? acc / n : 0;
      if (i === 0 || ymOf(cal[i - 1]) !== ymOf(k)){ const prev = i ? new Set((months[ymOf(cal[i - 1])] || []).slice(0, N).map((x) => x.s)) : new Set(); const turn = list.filter((x) => !prev.has(x.s)).length / N; ret -= 2 * turn * COST.DECIDE / 1e4; }
      return ret;
    });
    out['hold' + N] = ser(rets);
  }
  return out;
}

function report(rows, bench){
  const f = (x, d = 1) => (x == null || !Number.isFinite(x) ? '—' : x.toFixed(d));
  const L = [];
  L.push('# מניות תנודתיות — הרצה 1 (PROTOCOL_v1.0)', '', `עלות להחלטה: ${COST.DECIDE} נ"ב לצד + עמלה. חשבון 100,000$, עד ${SLOTS} פוזיציות של 20,000$. 2020–2024.`, '');
  L.push('## השוואה', '', '| | שנתי % | שארפ | ירידה מקס % |', '|---|---|---|---|');
  for (const [k, v] of Object.entries(bench)) L.push(`| ${k} | ${f(v.annPct)} | ${f(v.sharpe, 2)} | ${f(v.maxDDPct)} |`);
  L.push('', '## משפחות', '', '| משפחה | N | עסקאות (כולן / בחשבון) | גולמי נ"ב לעסקה | נטו נ"ב לעסקה | PF | שנתי % (0/5/10/20 נ"ב) | שארפ | ירידה % | שנים חיוביות | p | p אחרי Holm | עובר |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows){
    const d = r.st[COST.DECIDE], t = r.tr[COST.DECIDE];
    L.push(`| ${r.name} | ${r.N} | ${r.nAll} / ${r.nAcct} | ${f(r.tr[0].grossBps)} | ${f(t.avgBps)} | ${f(t.pf, 2)} | ${COST.BPS.map((b) => f(r.st[b].annPct)).join(' / ')} | ${f(d.sharpe, 2)} | ${f(d.maxDDPct)} | ${d.posYears}/5 | ${f(d.p, 3)} | ${f(r.pHolm, 3)} | ${r.pass ? '✅' : '❌ ' + Object.entries(r.crit).filter(([, v]) => !v).map(([k]) => k).join('')} |`);
  }
  L.push('', '## לפי שנה (נטו, 10 נ"ב, % מההון)', '', '| משפחה | N | ' + [2020, 2021, 2022, 2023, 2024].join(' | ') + ' |', '|---|---|---|---|---|---|---|');
  for (const r of rows) L.push(`| ${r.name} | ${r.N} | ${[2020, 2021, 2022, 2023, 2024].map((y) => f(r.st[COST.DECIDE].years[y])).join(' | ')} |`);
  return L.join('\n') + '\n';
}

main().catch((e) => { console.error(e); process.exit(1); });
