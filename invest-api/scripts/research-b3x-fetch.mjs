#!/usr/bin/env node
// B3 — ניסיון הפרכה (PROTOCOL_B3X_v1.0.md) — הורדה למטמון הפרטי של Actions (לא לריפו). ימי אירוע: SPY או QQQ ≤ −1% עד 09:25, 01/2020–11/2026.
// לכל יום אירוע: 15 מניות היקום התנודתי + SPY + QQQ — הדפסת מכרז הפתיחה (תנאי O) וציטוטים ב-09:30:05/09:30:30/09:31/09:32/10:00. ו-FRED: VIX, ריבית 3 חודשים.
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nyDayKey, nyMinuteOfDay, nyOffsetSec } from '../engine/daytrading.js';
import { auctionPrint } from '../engine/opening-reversal2.js';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const VOL = arg('--vol'), DATA = arg('--data'), AUDIT = 'invest/docs/research/volatile/results-b3x';
const FIRST = 20200101, LAST = 20261130;
const H = { 'APCA-API-KEY-ID': process.env.ALPACA_KEY_ID, 'APCA-API-SECRET-KEY': process.env.ALPACA_SECRET_KEY }, B = 'https://data.alpaca.markets';
const log = (...a) => console.error(new Date().toISOString().slice(11, 19), ...a), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let nReq = 0, tLast = 0;
async function getJson(url){
  for (let k = 0; k < 6; k++){
    const w = 310 - (Date.now() - tLast); if (w > 0) await sleep(w); tLast = Date.now(); nReq++;
    try { const r = await fetch(url, { headers: H }); if (r.status === 429 || r.status >= 500){ await sleep(3000 * (k + 1)); continue; } if (!r.ok){ log('HTTP', r.status, url.slice(0, 120)); return null; } return await r.json(); }
    catch (e){ log('ERR', e.message); await sleep(2000 * (k + 1)); }
  }
  return null;
}
const alp = (s) => s.replace('-', '.'), un = (s) => s.replace('.', '-');
// זמן ניו יורק → ISO (UTC). sec = שניות מחצות בניו יורק
const iso = (key, sec) => { const d = String(key), t0 = Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)) / 1000 + sec; return new Date((t0 - nyOffsetSec(t0)) * 1000).toISOString(); };
const S = (h, m, s = 0) => h * 3600 + m * 60 + s;
const rd = (...p) => JSON.parse(readFileSync(join(...p), 'utf8'));
const LISTING = { SPY: 'ARCA', QQQ: 'NASDAQ' };

// נרות דקה של מניה לימים מבוקשים: {pm (סגירה אחרונה שנגמרת עד 09:25), o0930, o1000}
function minuteFacts(s, keys){
  const f = join(VOL, 'minute', s + '.bin'), out = new Map(); if (!existsSync(f)) return out;
  const buf = readFileSync(f), n = buf.length / 24;
  for (let i = 0; i < n; i++){
    const p = i * 24, ts = buf.readInt32LE(p) * 60, k = nyDayKey(ts); if (!keys.has(k)) continue;
    const m = nyMinuteOfDay(ts); let x = out.get(k); if (!x){ x = { pm: null, o0930: null, o1000: null }; out.set(k, x); }
    if (m + 1 <= 565) x.pm = buf.readFloatLE(p + 16);
    if (m >= 570 && x.o0930 == null) x.o0930 = buf.readFloatLE(p + 4);
    if (m >= 600 && x.o1000 == null) x.o1000 = buf.readFloatLE(p + 4);
  }
  return out;
}
async function trades(syms, key, a, b, pages = 10){
  const out = {}; let tok = null, pg = 0;
  do { const j = await getJson(`${B}/v2/stocks/trades?symbols=${syms.map(alp).map(encodeURIComponent).join(',')}&start=${iso(key, a)}&end=${iso(key, b)}&limit=10000&feed=sip${tok ? '&page_token=' + tok : ''}`); if (!j) break;
    for (const [s, arr] of Object.entries(j.trades || {})) (out[un(s)] ||= []).push(...arr.map((z) => ({ t: Date.parse(z.t), x: z.x, p: z.p, s: z.s, c: z.c })));
    tok = j.next_page_token; pg++; } while (tok && pg < pages);
  return out;
}
const validQ = (z) => z.bp > 0 && z.ap > z.bp && (z.ap - z.bp) / z.bp < 0.2;
async function firstQuotes(syms, key, a, b, pages = 8){
  const got = {}; let tok = null, pg = 0;
  do { const j = await getJson(`${B}/v2/stocks/quotes?symbols=${syms.map(alp).map(encodeURIComponent).join(',')}&start=${iso(key, a)}&end=${iso(key, b)}&limit=10000&feed=sip${tok ? '&page_token=' + tok : ''}`); if (!j) break;
    for (const [s, arr] of Object.entries(j.quotes || {})){ const k = un(s); if (got[k]) continue; const z = arr.find(validQ); if (z) got[k] = { bp: z.bp, ap: z.ap, bs: (z.bs || 0) * 100, as: (z.as || 0) * 100, t: z.t }; }
    tok = j.next_page_token; pg++; } while (tok && pg < pages && syms.some((s) => !got[s]));
  return got;
}

async function main(){
  mkdirSync(DATA, { recursive: true }); mkdirSync(AUDIT, { recursive: true });
  if (existsSync(join(DATA, 'complete.flag'))){ log('במטמון'); return; }
  const months = rd(VOL, 'universe.json'), spyR = rd(VOL, 'raw', 'SPY.json'), qqqR = rd(VOL, 'raw', 'QQQ.json');
  const cal = spyR.map((r) => r[0]).filter((k) => k >= FIRST && k <= LAST);
  const prevOf = (rows) => { const m = new Map(); for (let i = 1; i < rows.length; i++) m.set(rows[i][0], rows[i - 1][4]); return m; };
  const spyPrev = prevOf(spyR), qqqPrev = prevOf(qqqR), all = new Set(cal);
  const spyM = minuteFacts('SPY', all), qqqM = minuteFacts('QQQ', all);
  const ymOf = (k) => `${Math.floor(k / 10000)}-${String(Math.floor(k / 100) % 100).padStart(2, '0')}`;
  const days = [];
  for (const k of cal){
    const sp = spyM.get(k)?.pm, qp = qqqM.get(k)?.pm; if (sp == null || qp == null) continue;
    const spyPm = sp / spyPrev.get(k) - 1, qqqPm = qp / qqqPrev.get(k) - 1;
    if (spyPm <= -0.01 || qqqPm <= -0.01) days.push({ k, spyPm, qqqPm, list: (months[ymOf(k)] || []).map((x, r) => ({ s: x.s, rank: r })) });
  }
  log('event days', days.length);
  // עובדות מנרות הדקה למניות (לפי מניה, קריאה אחת של הקובץ)
  const bySym = new Map(); for (const d of days) for (const x of d.list) (bySym.get(x.s) || bySym.set(x.s, new Set()).get(x.s)).add(d.k);
  const facts = new Map(); for (const [s, ks] of bySym) facts.set(s, minuteFacts(s, ks));
  const rawPrev = new Map(); for (const s of bySym.keys()){ const f = join(VOL, 'raw', s + '.json'); if (existsSync(f)) rawPrev.set(s, prevOf(rd(f))); }
  const out = [], audit = { protocol: 'B3X v1.0', days: days.length, stockDays: 0, auctionMissing: 0, auctionFallback: 0, quoteMissing: {}, exitMissing: 0 };
  const TIMES = [['q0930_05', S(9, 30, 5)], ['q0930_30', S(9, 30, 30)], ['q0931', S(9, 31)], ['q0932', S(9, 32)], ['q1000', S(10, 0)]];
  for (const [di, d] of days.entries()){
    const syms = [...d.list.map((x) => x.s), 'SPY', 'QQQ'];
    const tr = await trades(syms, d.k, S(9, 29, 50), S(9, 30, 20));
    const auc = {}; for (const s of syms){ const a = auctionPrint(tr[s] || [], LISTING[s] || 'NASDAQ'); if (a) auc[s] = a; }
    for (const s of syms.filter((x) => !auc[x])){ const t2 = await trades([s], d.k, S(9, 30, 20), S(9, 45), 5); const a = auctionPrint(t2[s] || [], LISTING[s] || 'NASDAQ'); if (a) auc[s] = { ...a, late: true }; }
    const q = {};
    for (const [name, sec] of TIMES){
      const got = await firstQuotes(syms, d.k, sec, sec + 3);
      for (const s of syms.filter((x) => !got[x])){ const g = await firstQuotes([s], d.k, sec + 3, name === 'q1000' ? S(10, 5) : sec + 120, 3); if (g[s]) got[s] = { ...g[s], late: true }; }
      q[name] = got;
    }
    const pack = (s, extra = {}) => ({ s, ...extra, auc: auc[s] ? { px: auc[s].px, size: auc[s].size, how: auc[s].how, late: !!auc[s].late } : null, ...Object.fromEntries(TIMES.map(([n]) => [n, q[n][s] || null])) });
    const stocks = d.list.map((x) => { const f = facts.get(x.s)?.get(d.k) || {}, pc = rawPrev.get(x.s)?.get(d.k); return pack(x.s, { rank: x.rank, pm: f.pm != null && pc > 0 ? f.pm / pc - 1 : null, prevClose: pc ?? null, o0930: f.o0930 ?? null, o1000: f.o1000 ?? null }); });
    for (const x of stocks){ audit.stockDays++; if (!x.auc) audit.auctionMissing++; else if (x.auc.how !== 'primary') audit.auctionFallback++; for (const [n] of TIMES) if (!x[n]) audit.quoteMissing[n] = (audit.quoteMissing[n] || 0) + 1; }
    out.push({ k: d.k, spyPm: d.spyPm, qqqPm: d.qqqPm, stocks, SPY: pack('SPY', { o0930: spyM.get(d.k)?.o0930, o1000: spyM.get(d.k)?.o1000 }), QQQ: pack('QQQ', { o0930: qqqM.get(d.k)?.o0930, o1000: qqqM.get(d.k)?.o1000 }) });
    if (di % 10 === 0) log('day', di, '/', days.length, d.k, 'req', nReq);
  }
  writeFileSync(join(DATA, 'events.json'), JSON.stringify(out));
  // FRED: VIX וריבית 3 חודשים
  for (const id of ['VIXCLS', 'DTB3']){
    const r = await fetch(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=2019-06-01&coed=2026-11-30`, { headers: { 'User-Agent': 'Mozilla/5.0' } }).then((x) => x.text()).catch(() => '');
    const rows = r.split(/\r?\n/).slice(1).map((l) => l.split(',')).filter((c) => c.length === 2 && c[1] && c[1] !== '.' && !isNaN(+c[1])).map((c) => [+c[0].replace(/-/g, ''), +c[1]]);
    writeFileSync(join(DATA, id + '.json'), JSON.stringify(rows)); audit['fred_' + id] = rows.length;
  }
  audit.requests = nReq;
  writeFileSync(join(AUDIT, 'data-audit.json'), JSON.stringify(audit, null, 1));
  writeFileSync(join(DATA, 'complete.flag'), new Date().toISOString());
  log('done', JSON.stringify(audit));
}
main().catch((e) => { console.error(e); process.exit(1); });
