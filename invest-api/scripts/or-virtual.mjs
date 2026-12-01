#!/usr/bin/env node
// מעקב וירטואלי יומי — היפוך בפתיחה (engine/or-virtual.js). רץ אחרי הסגירה מ-.github/workflows/pm-virtual.yml. קריאה בלבד: נתוני Alpaca, בלי פקודות.
// לכל יום מ-1/12/2026: כל מניה מ-60 הקפואות שירדה 2% ומעלה עד 09:25 → מכרז הפתיחה, מחיר הקונה ב-10:00, עלות ותוצאה בכל תרחיש. לא קורא נתונים מהתקופה הסגורה (2025-01-02..2026-10-13): נרות יומיים מ-16/11/2026 לכל המוקדם.
// יציאה: מחיר הקונה ב-10:00:00; אם אין ציטוט — העסקה הראשונה מ-10:00 פחות 8 נ"ב (PROTOCOL_B2-B4 §B2.4), מסומן exitHow='fallback' ומוצג ככזה.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { UNIVERSE } from '../engine/pm-virtual.js';
import { FROZEN, pmChange, adjPrev, auctionPrint, firstBid, simulate, summary } from '../engine/or-virtual.js';
import { nyOffsetSec } from '../engine/trader.js';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const LOG = arg('--log', 'or-virtual-log.json'), OUTMD = arg('--md', 'or-virtual-comment.md');
const H = { 'APCA-API-KEY-ID': process.env.ALPACA_KEY_ID, 'APCA-API-SECRET-KEY': process.env.ALPACA_SECRET_KEY }, B = 'https://data.alpaca.markets';
const nyNow = () => { const t = Date.now() / 1000; return new Date((t + nyOffsetSec(t)) * 1000).toISOString().slice(0, 10); };
const DATE = arg('--date', '') || nyNow();
if (DATE < FROZEN.start){ console.log('לפני תחילת המעקב:', DATE); process.exit(0); }
const alp = (s) => s.replace('-', '.'), back = (s) => s.replace('.', '-'), SYMS = [...UNIVERSE, 'SPY'];
async function get(url){ for (let k = 0; k < 5; k++){ try { const r = await fetch(url, { headers: H }); if (r.status === 429 || r.status >= 500){ await new Promise((x) => setTimeout(x, 3000 * (k + 1))); continue; } if (!r.ok){ console.error('HTTP', r.status); return null; } return await r.json(); } catch { await new Promise((x) => setTimeout(x, 2000)); } } return null; }
async function bars(tf, start, end, adj){
  const out = {}; let tok = null;
  do { const j = await get(`${B}/v2/stocks/bars?symbols=${SYMS.map(alp).join(',')}&timeframe=${tf}&start=${start}&end=${end}&limit=10000&adjustment=${adj}&feed=sip${tok ? '&page_token=' + tok : ''}`); if (!j) break; for (const [s, a] of Object.entries(j.bars || {})) (out[back(s)] ||= []).push(...a); tok = j.next_page_token; } while (tok);
  return out;
}
const iso = (min) => { const t0 = Date.parse(DATE + 'T00:00:00Z') / 1000 + min * 60; return new Date((t0 - nyOffsetSec(t0)) * 1000).toISOString(); };
const dayKey = (s) => { const t = Date.parse(s) / 1000; return new Date((t + nyOffsetSec(t)) * 1000).toISOString().slice(0, 10); };
const log = existsSync(LOG) ? JSON.parse(readFileSync(LOG, 'utf8')) : { started: FROZEN.start, frozen: FROZEN, days: [], records: [] };
if (log.days.includes(DATE)){ console.log('היום כבר נבדק:', DATE); process.exit(0); }
// סגירת אתמול: מהיום האחרון לפני DATE שאינו לפני תחילת המעקב — רק כדי לא לקרוא את התקופה הסגורה (2025-01-02..2026-10-13)
const d0 = new Date(Date.parse(DATE) - 10 * 864e5).toISOString().slice(0, 10), from = d0 < '2026-11-16' ? '2026-11-16' : d0;
const dS = await bars('1Day', from, DATE, 'split'), dR = await bars('1Day', from, DATE, 'raw');
const m5 = await bars('5Min', `${DATE}T08:00:00Z`, iso(605), 'split');
const div = {}; { const j = await get(`${B}/v1/corporate-actions?symbols=${SYMS.map(alp).join(',')}&types=cash_dividend&start=${DATE}&end=${DATE}&limit=1000`); for (const x of j?.corporate_actions?.cash_dividends || []) if (x.ex_date === DATE) div[back(x.symbol)] = x.rate; }
const day = {}; let any = 0;
for (const s of SYMS){
  const bs = (m5[s] || []).filter((b) => dayKey(b.t) === DATE); if (!bs.length) continue; if (s !== 'SPY') any++;
  const ps = (dS[s] || []).filter((b) => dayKey(b.t) < DATE).at(-1), pr = (dR[s] || []).filter((b) => dayKey(b.t) < DATE).at(-1);
  const d = { t: [], o: [], h: [], l: [], c: [], v: [] };
  for (const b of bs){ const t = Date.parse(b.t) / 1000, m = Math.round(((t + nyOffsetSec(t)) % 86400) / 60); d.t.push(m); d.o.push(b.o); d.h.push(b.h); d.l.push(b.l); d.c.push(b.c); d.v.push(b.v); }
  const prev = ps && pr ? adjPrev(ps.c, pr.c, div[s] || 0) : null, i10 = d.t.indexOf(FROZEN.exit);
  day[s] = { prev, pm: pmChange(d, prev), p10: i10 >= 0 ? d.o[i10] : null };
}
if (!any){ console.log('אין מסחר ביום', DATE, '(חג או סוף שבוע)'); process.exit(0); }
const spyPm = day.SPY?.pm ?? null, market = spyPm != null && spyPm <= FROZEN.spyThr;
async function auction(s){
  const j = await get(`https://paper-api.alpaca.markets/v2/assets/${encodeURIComponent(alp(s))}`), listing = j?.exchange || null; let tok = null, all = [];
  do { const t = await get(`${B}/v2/stocks/trades?symbols=${encodeURIComponent(alp(s))}&start=${iso(569 + 50 / 60)}&end=${iso(600)}&limit=10000&feed=sip${tok ? '&page_token=' + tok : ''}`); if (!t) break;
    all = all.concat((t.trades?.[alp(s)] || []).filter((z) => (z.c || []).includes('O')).map((z) => ({ t: z.t, x: z.x, p: z.p, s: z.s, c: z.c })));
    const a = auctionPrint(all, listing); if (a?.how === 'primary') return a; tok = t.next_page_token; } while (tok);
  return auctionPrint(all, listing);
}
async function bid10(s){ const j = await get(`${B}/v2/stocks/quotes?symbols=${encodeURIComponent(alp(s))}&start=${iso(600)}&end=${iso(600 + 1 / 6)}&limit=50&feed=sip`); return firstBid((j?.quotes?.[alp(s)] || []).map((z) => ({ bp: z.bp, ap: z.ap, bs: z.bs }))); }
const recs = [];
let spyRet = null;
// B5 (PROTOCOL_B5_v1.0.md): ביום ש-SPY ≤ −1% עד 09:25 — קנייה של SPY במכרז הפתיחה, מכירה במחיר הקונה ב-10:00
if (market){ const x = day.SPY, a = await auction('SPY'), b = await bid10('SPY'), exitHow = b?.bp > 0 ? 'bid' : 'fallback', exitBid = b?.bp > 0 ? b.bp : (x.p10 > 0 ? x.p10 * (1 - 8e-4) : null);
  const sim = a ? simulate(a.px, exitBid, x.p10) : null; if (a && x.p10 > 0) spyRet = x.p10 / a.px - 1;
  recs.push({ date: DATE, sym: 'SPY', rules: ['B5'], pm: x.pm, spyPm, prevAdj: x.prev, dividend: div.SPY || 0, auction: a, bid: b, p10: x.p10, exitHow, exitPx: exitBid, sim,
    participation: a && sim ? sim.shares / a.size : null, vsSpy: null, why: !a ? 'אין מכרז עד 10:00' : !sim ? 'אין מחיר יציאה' : 'אות' }); }
for (const s of UNIVERSE){
  const x = day[s]; if (!x || x.pm == null || !(x.pm <= FROZEN.thr)) continue;
  const a = await auction(s), b = await bid10(s), exitHow = b?.bp > 0 ? 'bid' : 'fallback', exitBid = b?.bp > 0 ? b.bp : (x.p10 > 0 ? x.p10 * (1 - 8e-4) : null);
  const sim = a ? simulate(a.px, exitBid, x.p10) : null;
  recs.push({ date: DATE, sym: s, rules: market ? ['B', 'B3'] : ['B'], pm: x.pm, spyPm, prevAdj: x.prev, dividend: div[s] || 0, auction: a, bid: b, p10: x.p10, exitHow, exitPx: exitBid, sim,
    participation: a && sim ? sim.shares / a.size : null, vsSpy: sim && spyRet != null ? sim.grossPct - spyRet : null, why: !a ? 'אין מכרז עד 10:00' : !sim ? 'אין מחיר יציאה' : 'אות' });
}
log.days.push(DATE); log.records.push(...recs); writeFileSync(LOG, JSON.stringify(log));
const p = (v) => v == null ? '—' : (v >= 0 ? '+' : '‎−') + Math.abs(v * 100).toFixed(2) + '%', u = (v) => v == null ? '—' : (v >= 0 ? '+' : '‎−') + Math.abs(Math.round(v)) + '$';
const SB = summary(log.records, 'B'), S3 = summary(log.records, 'B3'), S5 = summary(log.records, 'B5');
console.log(`${DATE}: SPY עד 09:25 ${p(spyPm)}${market ? ' (שוק יורד)' : ''}; ${recs.length} אותות. מצטבר B: ${SB.n} (${u(SB.net)}), B3: ${S3.n} (${u(S3.net)}), B5: ${S5.n} (${u(S5.net)})`);
for (const r of recs) console.log(`  ${r.sym}: ${p(r.pm)} · מכרז ${r.auction?.px ?? '—'} (${r.auction?.how ?? '—'}) · יציאה ${r.exitPx?.toFixed(2) ?? '—'}${r.exitHow === 'fallback' ? ' (אין ציטוט: עסקה ראשונה − 8 נ"ב)' : ' (קונה)'} · נטו 2 נ"ב ${u(r.sim?.net?.[2])}`);
const sigRecs = recs.filter((r) => r.sim);   // תגובה רק ביום עם אות בפועל (כניסה ויציאה מדומות)
if (sigRecs.length){
  const md = [`### 🧪 מעקב וירטואלי — היפוך בפתיחה — ${DATE}`, '', `מחקר בלבד, אין כסף ואין פקודות. SPY עד 09:25: ${p(spyPm)}${market ? ' — **שוק יורד: גם כללי B3 ו-B5 (SPY)**' : ''}.`, '',
    '| מניה | עד 09:25 | מכרז הפתיחה | נפח מכרז | יציאה ב-10:00 | גולמי | נטו 0 נ"ב | נטו 2 נ"ב | נטו 5 נ"ב | נטו 10 נ"ב | כללים |', '|---|---|---|---|---|---|---|---|---|---|---|',
    ...sigRecs.map((r) => `| ${r.sym} | ${p(r.pm)} | ${r.auction.px}${r.auction.how === 'fallback' ? ' (לא בבורסה הראשית)' : ''} | ${r.auction.size?.toLocaleString('en-US') ?? '—'} | ${r.exitPx.toFixed(2)}${r.exitHow === 'fallback' ? ' (אין ציטוט: עסקה ראשונה − 8 נ"ב)' : ' (קונה)'} | ${p(r.sim?.grossPct)} | ${u(r.sim?.net?.[0])} | **${u(r.sim?.net?.[2])}** | ${u(r.sim?.net?.[5])} | ${u(r.sim?.net?.[10])} | ${r.rules.join(', ')} |`),
    '', `**מצטבר מאז ${log.started} (2 נ"ב):** B — ${SB.n} עסקאות ב-${SB.days} ימים, נטו ${u(SB.net)}; B3 — ${S3.n} עסקאות ב-${S3.days} ימים, נטו ${u(S3.net)}; B5 (SPY) — ${S5.n} ימים, נטו ${u(S5.net)}.`, '', '---', '_Generated by [Claude Code](https://claude.ai/code)_'];
  writeFileSync(OUTMD, md.join('\n') + '\n');
}
