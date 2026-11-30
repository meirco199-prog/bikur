#!/usr/bin/env node
// היפוך בפתיחה שלב 2 (PROTOCOL_B2-B4_v1.0.md) — הורדה למטמון הפרטי של Actions (לא לריפו). עד 31/12/2024 בלבד.
// לכל אירוע של שלב 1 (≤ −2% עד 09:25): הדפסת מכרז הפתיחה (עסקאות 09:29:50–10:00, עד שנמצאת הדפסת O של הבורסה הראשית) והציטוט הראשון מ-10:00:00.
// בנוסף: הדפסת המכרז של SPY בימים שבהם SPY ≤ −1% עד 09:25. רישום הבורסה הראשית מ-Alpaca.
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nyMinuteOfDay, nyDayKey, nyOffsetSec } from '../engine/daytrading.js';
import { features } from '../engine/premarket.js';
import { THR } from '../engine/opening-reversal.js';
import { auctionPrint, firstBid } from '../engine/opening-reversal2.js';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const DATA = arg('--data'), D2 = arg('--data2');
const H = { 'APCA-API-KEY-ID': process.env.ALPACA_KEY_ID, 'APCA-API-SECRET-KEY': process.env.ALPACA_SECRET_KEY }, B = 'https://data.alpaca.markets';
const log = (...a) => console.error(new Date().toISOString().slice(11, 19), ...a), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let nReq = 0, tLast = 0;
async function getJson(url, gap = 320){
  for (let k = 0; k < 6; k++){
    const w = gap - (Date.now() - tLast); if (w > 0) await sleep(w); tLast = Date.now(); nReq++;
    try { const r = await fetch(url, { headers: H }); if (r.status === 429 || r.status >= 500){ await sleep(3000 * (k + 1)); continue; } if (!r.ok){ log('HTTP', r.status, url.slice(0, 110)); return null; } return await r.json(); }
    catch (e){ log('ERR', e.message); await sleep(2000 * (k + 1)); }
  }
  return null;
}
const alp = (s) => s.replace('-', '.');
const iso = (key, min) => { const d = String(key), t0 = Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)) / 1000 + min * 60; return new Date((t0 - nyOffsetSec(t0)) * 1000).toISOString(); };
const rd = (f) => JSON.parse(readFileSync(join(DATA, f), 'utf8'));
function m5(s){
  const buf = readFileSync(join(DATA, 'm5', s + '.bin')), byDay = new Map();
  for (let i = 0; i < buf.length / 24; i++){ const p = i * 24, ts = buf.readInt32LE(p) * 60, k = nyDayKey(ts); if (k > 20241231) continue; let d = byDay.get(k); if (!d){ d = { t: [], o: [], h: [], l: [], c: [], v: [] }; byDay.set(k, d); }
    d.t.push(nyMinuteOfDay(ts)); d.o.push(buf.readFloatLE(p + 4)); d.h.push(buf.readFloatLE(p + 8)); d.l.push(buf.readFloatLE(p + 12)); d.c.push(buf.readFloatLE(p + 16)); d.v.push(buf.readFloatLE(p + 20)); }
  return byDay;
}

async function auction(sym, key, listing){
  const s = alp(sym); let tok = null, all = [];
  do { const j = await getJson(`${B}/v2/stocks/trades?symbols=${encodeURIComponent(s)}&start=${iso(key, 569 + 50 / 60)}&end=${iso(key, 600)}&limit=10000&feed=sip${tok ? '&page_token=' + tok : ''}`);
    if (!j) return { err: true };
    const tr = (j.trades?.[s] || []).map((z) => ({ t: Date.parse(z.t), x: z.x, p: z.p, s: z.s, c: z.c }));
    all = all.concat(tr.filter((z) => (z.c || []).includes('O')));
    const a = auctionPrint(all, listing); if (a && a.how === 'primary') return a;
    tok = j.next_page_token; } while (tok);
  return auctionPrint(all, listing) || { none: true };
}
async function bid10(sym, key){
  const s = alp(sym), j = await getJson(`${B}/v2/stocks/quotes?symbols=${encodeURIComponent(s)}&start=${iso(key, 600)}&end=${iso(key, 600 + 1 / 6)}&limit=50&feed=sip`);
  return j ? firstBid((j.quotes?.[s] || []).map((z) => ({ bp: z.bp, ap: z.ap, bs: z.bs }))) : null;
}

async function main(){
  mkdirSync(D2, { recursive: true });
  if (existsSync(join(D2, 'complete.flag'))){ log('במטמון'); return; }
  const universe = rd('universe.json'), div = rd('dividends.json');
  const syms = [...new Set(Object.values(universe).flat())];
  // רישום בורסה ראשית
  const lf = join(D2, 'listing.json'), LST = existsSync(lf) ? JSON.parse(readFileSync(lf, 'utf8')) : {};
  for (const s of [...syms, 'SPY']){ if (s in LST) continue; const r = await fetch(`https://paper-api.alpaca.markets/v2/assets/${encodeURIComponent(alp(s))}`, { headers: H }).catch(() => null); nReq++;
    LST[s] = r && r.ok ? ((await r.json()).exchange || null) : null; await sleep(320); }
  writeFileSync(lf, JSON.stringify(LST));
  // אירועים (זהה לשלב 1)
  const adjPrev = (s, daily, j) => { const dv = div[s]?.[daily[j].key] || 0; return daily[j - 1].c * (dv && daily[j - 1].cr > 0 ? 1 - dv / daily[j - 1].cr : 1); };
  const events = [];
  for (const s of syms){
    const daily = rd(join('daily', s + '.json')).filter((x) => x.key <= 20241231), byDay = m5(s);
    for (let j = 1; j < daily.length; j++){ const key = daily[j].key; if (key < 20160201 || !(universe[String(Math.floor(key / 10000))] || []).includes(s)) continue;
      const d = byDay.get(key); if (!d) continue; const f = features(d, adjPrev(s, daily, j)); if (f && f.pm <= THR) events.push({ s, key }); }
  }
  const spyD = rd('daily/SPY.json').filter((x) => x.key <= 20241231), spyM = m5('SPY'), spyDays = [];
  for (let j = 1; j < spyD.length; j++){ const k = spyD[j].key; if (k < 20160201) continue; const d = spyM.get(k); const f = d ? features(d, adjPrev('SPY', spyD, j)) : null; if (f && f.pm <= -0.01) spyDays.push(k); }
  log('אירועים', events.length, 'ימי SPY ≤ −1%', spyDays.length);
  const af = join(D2, 'auction.json'), qf = join(D2, 'bid10.json'), A = existsSync(af) ? JSON.parse(readFileSync(af, 'utf8')) : {}, Q = existsSync(qf) ? JSON.parse(readFileSync(qf, 'utf8')) : {};
  let n = 0;
  const todo = [...events, ...spyDays.map((key) => ({ s: 'SPY', key, spy: true }))];
  for (const e of todo){
    const id = `${e.s}|${e.key}`;
    if (!(id in A) || A[id]?.err){ A[id] = await auction(e.s, e.key, LST[e.s]); }
    if (!e.spy && !(id in Q)) Q[id] = await bid10(e.s, e.key);
    if (++n % 200 === 0){ writeFileSync(af, JSON.stringify(A)); writeFileSync(qf, JSON.stringify(Q)); log(n, '/', todo.length, 'req', nReq); }
  }
  writeFileSync(af, JSON.stringify(A)); writeFileSync(qf, JSON.stringify(Q));
  writeFileSync(join(D2, 'meta.json'), JSON.stringify({ events: events.length, spyDays: spyDays.length, requests: nReq }));
  if (!Object.values(A).some((v) => v?.err)) writeFileSync(join(D2, 'complete.flag'), new Date().toISOString());
}
main().catch((e) => { console.error(e); process.exit(1); });
