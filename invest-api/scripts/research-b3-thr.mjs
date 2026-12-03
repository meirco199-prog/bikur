#!/usr/bin/env node
// B3 — רגישות לסף של SPY (בדיעבד, לידיעה בלבד; לא חלק מהפרוטוקול). אותם אותות של B (מניה ≤ −2% עד 09:25), מסוננים לפי SPY ≤ סף.
import { writeFileSync, mkdirSync } from 'node:fs';
import { build } from './research-vol-run.mjs';
import { capacity, SLOTS } from '../engine/volatile-families.js';
import { dailyPnl, seriesStats, tradeStats } from '../engine/volatile-stats.js';
const DATA = process.argv[process.argv.indexOf('--data') + 1], OUT = 'invest/docs/research/volatile/results';
const { ctx, trades, cal } = await build(DATA);
const L = ['# B3 — רגישות לסף SPY (בדיעבד, לידיעה בלבד)', '', 'מחירי דקה (פתיחת נר 09:30 → פתיחת נר 10:00), 10 נ"ב לצד + עמלה, 100,000$, עד 5 × 20,000$. 15 מניות. ימי אירוע = ימים עם אות.', '',
  '| סף SPY | תקופה | ימים | עסקאות | ברוטו נ"ב | נטו נ"ב | שנתי % | שארפ | ירידה מקס % | p |', '|---|---|---|---|---|---|---|---|---|---|'];
for (const thr of [-0.01, -0.008, -0.007, -0.005, -0.003]){
  for (const [lab, lo, hi] of [['2020–2024', 0, 20241231], ['2025–11/2026', 20250101, 99999999], ['הכל', 0, 99999999]]){
    const all = (trades['or_B|15'] || []).filter((t) => (ctx.spyPm.get(t.key) ?? 0) <= thr && t.key >= lo && t.key <= hi);
    const acct = capacity(all, SLOTS), c = cal.filter((k) => k >= lo && k <= hi);
    const st = seriesStats(dailyPnl(acct, 10, c), { boot: 2000 }), tr = tradeStats(all, 10), g = tradeStats(all, 0);
    L.push(`| ${(thr * 100).toFixed(1)}% | ${lab} | ${new Set(all.map((t) => t.key)).size} | ${all.length} | ${g.grossBps.toFixed(0)} | ${tr.avgBps.toFixed(0)} | ${st.annPct.toFixed(1)} | ${st.sharpe.toFixed(2)} | ${st.maxDDPct.toFixed(1)} | ${(st.p ?? 1).toFixed(3)} |`);
  }
}
// רצועות: ימים שבהם SPY בין הספים בלבד
L.push('', '## רק הימים שבין הספים', '', '| SPY בין | ימים | עסקאות | ברוטו נ"ב | נטו נ"ב |', '|---|---|---|---|---|');
for (const [a, b] of [[-0.01, -0.007], [-0.007, -0.005], [-0.005, -0.003]]){
  const all = (trades['or_B|15'] || []).filter((t) => { const p = ctx.spyPm.get(t.key) ?? 0; return p > a && p <= b; });
  const tr = tradeStats(all, 10), g = tradeStats(all, 0);
  L.push(`| ${(a * 100).toFixed(1)}% עד ${(b * 100).toFixed(1)}% | ${new Set(all.map((t) => t.key)).size} | ${all.length} | ${g.grossBps.toFixed(0)} | ${tr.avgBps.toFixed(0)} |`);
}
mkdirSync(OUT, { recursive: true }); writeFileSync(`${OUT}/b3-threshold.md`, L.join('\n') + '\n'); console.log(L.join('\n'));
