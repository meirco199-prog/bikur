#!/usr/bin/env node
// מחקר המסחר המוקדם (invest/docs/research/premarket/PROTOCOL_v1.0.md) — הורדה למטמון הפרטי של Actions (לא לריפו):
// המניות מהמחקר הקודם (universe.json במטמון dt-data), ועוד SPY ו-QQQ → נרות 5 דקות 04:00–16:00 שעון ניו יורק + נרות יומיים, Alpaca SIP מתואם לפיצול.
// לריפו: רק results/data-audit.json (מספרים מצרפיים).
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nyMinuteOfDay, nyDayKey } from '../engine/daytrading.js';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const DATA = arg('--data', join(process.env.HOME || '.', 'pmdata')), DT = arg('--dt', join(process.env.HOME || '.', 'dtdata'));
const AUDIT = 'invest/docs/research/premarket/results';
const LAST_DAY = '2026-10-13';
const K = process.env.ALPACA_KEY_ID, S = process.env.ALPACA_SECRET_KEY;
if (!K || !S){ console.error('חסרים מפתחות Alpaca'); process.exit(2); }
const H = { 'APCA-API-KEY-ID': K, 'APCA-API-SECRET-KEY': S };
const log = (...a) => console.error(new Date().toISOString().slice(11, 19), ...a), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let nReq = 0, tLast = 0;
async function api(url){
  for (let k = 0; k < 6; k++){
    const w = 320 - (Date.now() - tLast); if (w > 0) await sleep(w); tLast = Date.now(); nReq++;
    try { const r = await fetch(url, { headers: H }); if (r.status === 429 || r.status >= 500){ await sleep(3000 * (k + 1)); continue; } if (!r.ok){ log('HTTP', r.status, url.slice(0, 120)); return null; } return await r.json(); }
    catch (e){ log('ERR', e.message); await sleep(2000 * (k + 1)); }
  }
  return null;
}
const alp = (s) => s.replace('-', '.');
async function bars(sym, tf, start, end, onPage){
  let tok = null, n = 0;
  do {
    const j = await api(`https://data.alpaca.markets/v2/stocks/bars?symbols=${encodeURIComponent(alp(sym))}&timeframe=${tf}&start=${start}&end=${end}&limit=10000&adjustment=split&feed=sip${tok ? '&page_token=' + tok : ''}`);
    if (!j) return -1;
    const a = j.bars?.[alp(sym)] || []; n += a.length; onPage(a); tok = j.next_page_token;
  } while (tok);
  return n;
}

async function main(){
  mkdirSync(join(DATA, 'm5'), { recursive: true }); mkdirSync(join(DATA, 'daily'), { recursive: true }); mkdirSync(AUDIT, { recursive: true });
  if (existsSync(join(DATA, 'complete.flag'))){ log('במטמון'); return; }
  const uf = join(DT, 'universe.json');
  if (!existsSync(uf)) throw new Error('אין universe.json במטמון של מחקר המסחר היומי (dt-data-v1)');
  const universe = JSON.parse(readFileSync(uf, 'utf8'));
  writeFileSync(join(DATA, 'universe.json'), JSON.stringify(universe));
  const span = {};
  for (const [Y, list] of Object.entries(universe)) for (const s of list){ const y = Number(Y); span[s] ||= [y, y]; span[s][0] = Math.min(span[s][0], y); span[s][1] = Math.max(span[s][1], y); }
  span.SPY = [2018, 2026]; span.QQQ = [2018, 2026];
  const audit = { protocol: 'premarket v1.0', fetchedAt: new Date().toISOString(), source: 'Alpaca SIP 5Min 04:00–16:00 ET, adjustment=split', symbols: {} };
  for (const [s, [a, z]] of Object.entries(span)){
    const start = new Date(Date.parse(`${a}-01-01`) - 60 * 864e5).toISOString().slice(0, 10), end = z >= 2026 ? LAST_DAY : `${z}-12-31`;
    const df = join(DATA, 'daily', s + '.json');
    if (!existsSync(df)){ const out = []; await bars(s, '1Day', new Date(Date.parse(start) - 60 * 864e5).toISOString().slice(0, 10), end, (arr) => { for (const b of arr) out.push({ key: nyDayKey(Date.parse(b.t) / 1000 + 6 * 3600), c: b.c }); }); writeFileSync(df, JSON.stringify(out)); }
    const mf = join(DATA, 'm5', s + '.bin');
    if (existsSync(mf)) continue;
    const chunks = []; let kept = 0; const days = new Map();
    for (let y = Number(start.slice(0, 4)); y <= Number(end.slice(0, 4)); y++){
      const st = y === Number(start.slice(0, 4)) ? start : `${y}-01-01`, en = y === Number(end.slice(0, 4)) ? end : `${y}-12-31`;
      if (st > en) continue;
      const n = await bars(s, '5Min', `${st}T00:00:00Z`, `${en}T23:59:59Z`, (arr) => {
        const buf = Buffer.alloc(arr.length * 24); let k = 0;
        for (const b of arr){ const ts = Date.parse(b.t) / 1000, m = nyMinuteOfDay(ts); if (m < 240 || m >= 960) continue;
          const p = k * 24; buf.writeInt32LE(Math.round(ts / 60), p); buf.writeFloatLE(b.o, p + 4); buf.writeFloatLE(b.h, p + 8); buf.writeFloatLE(b.l, p + 12); buf.writeFloatLE(b.c, p + 16); buf.writeFloatLE(b.v, p + 20); k++;
          const dk = nyDayKey(ts), r = days.get(dk) || { pre: 0, rth: 0 }; if (m < 570) r.pre++; else r.rth++; days.set(dk, r); }
        chunks.push(buf.subarray(0, k * 24)); kept += k;
      });
      if (n < 0) log('נכשל', s, y);
    }
    writeFileSync(mf, Buffer.concat(chunks));
    const dv = [...days.values()];
    audit.symbols[s] = { years: span[s], bars: kept, days: dv.length, daysNoPre: dv.filter((r) => r.pre === 0).length, medianPreBars: dv.map((r) => r.pre).sort((a, b) => a - b)[Math.floor(dv.length / 2)] || 0 };
    log(s, span[s].join('-'), kept, 'bars', dv.length, 'days', 'req', nReq);
  }
  audit.requests = nReq;
  writeFileSync(join(AUDIT, 'data-audit.json'), JSON.stringify(audit, null, 1));
  writeFileSync(join(DATA, 'complete.flag'), new Date().toISOString());
}
main().catch((e) => { console.error(e); process.exit(1); });
