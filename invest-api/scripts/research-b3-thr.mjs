#!/usr/bin/env node
// B — ירידת המניה לפני הפתיחה × מצב השוק (SPY) — בדיעבד, לידיעה בלבד (בקשת מאיר 3/12/2026). מחירי דקה 09:30 → 10:00, 15 מניות.
import { writeFileSync, mkdirSync } from 'node:fs';
import { build } from './research-vol-run.mjs';
import { tradeStats } from '../engine/volatile-stats.js';
const DATA = process.argv[process.argv.indexOf('--data') + 1], OUT = 'invest/docs/research/volatile/results';
const { ctx, trades } = await build(DATA);
const T = (trades['or_B|15'] || []).map((t) => ({ ...t, spy: ctx.spyPm.get(t.key) }));
const SB = [['SPY כמעט לא זז (מעל −0.3%)', -0.003, 9], ['SPY −0.3% עד −1%', -0.01, -0.003], ['SPY −1% ומטה', -9, -0.01]];
const PB = [['מניה −2% עד −5%', -0.05, -0.02], ['מניה −5% עד −8%', -0.08, -0.05], ['מניה −8% ומטה', -9, -0.08]];
const L = ['# ירידת המניה לפני הפתיחה × מצב השוק (בדיעבד, לידיעה)', '', 'קנייה בפתיחת נר 09:30, מכירה בפתיחת נר 10:00. נטו = 10 נ"ב לצד + עמלה. 15 המניות התנודתיות, 01/2020–11/2026.', '',
  '| שוק | מניה | תקופה | עסקאות | ימים | ברוטו % | נטו % | מרוויחות % |', '|---|---|---|---|---|---|---|---|'];
for (const [sl, sa, sb] of SB) for (const [pl, pa, pb] of PB) for (const [yl, lo, hi] of [['2020–2024', 0, 20241231], ['2025–26', 20250101, 99999999]]){
  const x = T.filter((t) => t.spy != null && t.spy > sa && t.spy <= sb && t.pm > pa && t.pm <= pb && t.key >= lo && t.key <= hi);
  const g = tradeStats(x, 0), n = tradeStats(x, 10);
  L.push(`| ${sl} | ${pl} | ${yl} | ${x.length} | ${new Set(x.map((t) => t.key)).size} | ${(g.grossBps / 100).toFixed(2)} | ${(n.avgBps / 100).toFixed(2)} | ${x.length ? (x.filter((t) => t.ret > 0).length / x.length * 100).toFixed(0) : '—'} |`);
}
mkdirSync(OUT, { recursive: true }); writeFileSync(`${OUT}/b-drop-by-market.md`, L.join('\n') + '\n'); console.log(L.join('\n'));
