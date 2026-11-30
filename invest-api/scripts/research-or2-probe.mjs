#!/usr/bin/env node
// בדיקת פורמט בלבד (לפני נעילת פרוטוקול B2–B4): איך נראות עסקאות מכרז הפתיחה ב-SIP של Alpaca (בורסה, קודי תנאי, גודל) וציטוטים ב-10:00 (יחידות גודל).
// לא מחשב תשואות ולא קורא אירועים. 6 ניירות × 3 ימים. פלט: results/probe-format.json
import { writeFileSync, mkdirSync } from 'node:fs';
import { nyOffsetSec } from '../engine/daytrading.js';
const H = { 'APCA-API-KEY-ID': process.env.ALPACA_KEY_ID, 'APCA-API-SECRET-KEY': process.env.ALPACA_SECRET_KEY }, B = 'https://data.alpaca.markets';
const OUT = 'invest/docs/research/opening-reversal/results';
const iso = (key, min) => { const d = String(key), t0 = Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)) / 1000 + min * 60; return new Date((t0 - nyOffsetSec(t0)) * 1000).toISOString(); };
const get = async (u) => { const r = await fetch(u, { headers: H }); return r.ok ? r.json() : { error: r.status }; };
const SYMS = ['AAPL', 'AMZN', 'JPM', 'XOM', 'BRK.B', 'SPY'], DAYS = [20160315, 20200316, 20240610];
const out = { assets: {}, samples: [] };
for (const s of SYMS){ const a = await get(`https://paper-api.alpaca.markets/v2/assets/${s}`); out.assets[s] = a.exchange || a.error || null; }
for (const k of DAYS) for (const s of SYMS){
  const t = await get(`${B}/v2/stocks/trades?symbols=${s}&start=${iso(k, 569.5)}&end=${iso(k, 572)}&limit=10000&feed=sip`);
  const tr = t.trades?.[s] || [];
  const cond = {}; for (const x of tr) for (const c of x.c || []) { const id = `${x.x}:${c}`; cond[id] = (cond[id] || 0) + 1; }
  const special = tr.filter((x) => (x.c || []).some((c) => c !== '@' && c !== 'I' && c !== 'F' && c !== 'T')).slice(0, 25).map((x) => ({ t: x.t, x: x.x, p: x.p, s: x.s, c: x.c }));
  const d = await get(`${B}/v2/stocks/bars?symbols=${s}&timeframe=1Day&start=${iso(k, 0)}&end=${iso(k, 1439)}&adjustment=raw&feed=sip`);
  const q = await get(`${B}/v2/stocks/quotes?symbols=${s}&start=${iso(k, 600)}&end=${iso(k, 600 + 1 / 6)}&limit=5&feed=sip`);
  out.samples.push({ day: k, sym: s, nTrades: tr.length, firstTrades: tr.slice(0, 8).map((x) => ({ t: x.t, x: x.x, p: x.p, s: x.s, c: x.c })), cond, special,
    dailyOpenRaw: d.bars?.[s]?.[0]?.o ?? null, quotes1000: (q.quotes?.[s] || []).map((x) => ({ t: x.t, bx: x.bx, bp: x.bp, bs: x.bs, ax: x.ax, ap: x.ap, as: x.as, c: x.c })) });
}
mkdirSync(OUT, { recursive: true }); writeFileSync(`${OUT}/probe-format.json`, JSON.stringify(out, null, 1)); console.error('probe done');
