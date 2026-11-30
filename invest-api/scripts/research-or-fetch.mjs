#!/usr/bin/env node
// מחקר היפוך בפתיחה (invest/docs/research/opening-reversal/PROTOCOL_v1.0.md) — הורדה למטמון הפרטי של Actions (לא לריפו). עד 31/12/2024 בלבד.
// 1) מניות: 2016 ו-2017 מחושבות כאן (הרכב היסטורי + מחזור), 2018–2024 מ-universe.json של מחקר המסחר היומי. 2) נרות יומיים (פתיחה רשמית, סגירה),
// נרות 5 דקות 04:00–10:30, דיבידנדים — למניות, SPY, QQQ ו-11 קרנות הסקטורים. 3) אירועים (≤ −2% עד 09:25) → ציטוטים 09:30:00–09:30:10 ו-10:00:00–10:00:10.
// 4) לוח הדוחות של נאסד"ק לימי האירועים ולימים שלפניהם. לריפו: רק results/data-audit.json.
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nyMinuteOfDay, nyDayKey, nyOffsetSec } from '../engine/daytrading.js';
import { features } from '../engine/premarket.js';
import { THR, halfSpreadBps } from '../engine/opening-reversal.js';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const DATA = arg('--data', join(process.env.HOME || '.', 'ordata')), DT = arg('--dt', join(process.env.HOME || '.', 'dtdata'));
const AUDIT = 'invest/docs/research/opening-reversal/results', END = '2024-12-31';
const ETFS = ['SPY', 'QQQ', 'XLK', 'XLC', 'XLY', 'XLF', 'XLV', 'XLI', 'XLE', 'XLP', 'XLB', 'XLU', 'XLRE'];
const H = { 'APCA-API-KEY-ID': process.env.ALPACA_KEY_ID, 'APCA-API-SECRET-KEY': process.env.ALPACA_SECRET_KEY };
const log = (...a) => console.error(new Date().toISOString().slice(11, 19), ...a), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let nReq = 0, tLast = 0;
async function getJson(url, headers = H, gap = 320){
  for (let k = 0; k < 6; k++){
    const w = gap - (Date.now() - tLast); if (w > 0) await sleep(w); tLast = Date.now(); nReq++;
    try { const r = await fetch(url, { headers }); if (r.status === 429 || r.status >= 500){ await sleep(3000 * (k + 1)); continue; } if (!r.ok){ log('HTTP', r.status, url.slice(0, 110)); return null; } return await r.json(); }
    catch (e){ log('ERR', e.message); await sleep(2000 * (k + 1)); }
  }
  return null;
}
const alp = (s) => s.replace('-', '.'), B = 'https://data.alpaca.markets';
async function bars(syms, tf, start, end, onBar){
  let tok = null;
  do { const j = await getJson(`${B}/v2/stocks/bars?symbols=${syms.map(alp).map(encodeURIComponent).join(',')}&timeframe=${tf}&start=${start}&end=${end}&limit=10000&adjustment=split&feed=sip${tok ? '&page_token=' + tok : ''}`);
    if (!j) return false; for (const [s, a] of Object.entries(j.bars || {})) for (const b of a) onBar(s.replace('.', '-'), b); tok = j.next_page_token; } while (tok);
  return true;
}
const split = (line) => { const o = []; let c = '', q = false; for (const ch of line){ if (ch === '"'){ q = !q; continue; } if (ch === ',' && !q){ o.push(c); c = ''; continue; } c += ch; } o.push(c); return o; };
const normSym = (s) => s.trim().toUpperCase().replace(/\s.*$/, '').replace('.', '-');
async function membership(){
  const list = await (await fetch('https://api.github.com/repos/fja05680/sp500/contents/', { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'research', ...(process.env.GITHUB_TOKEN ? { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN } : {}) } })).json();
  const names = list.map((x) => x.name).filter((n) => /S&P 500 Historical Components (?:&|&amp;) Changes[^/]*\.csv/.test(n));
  const f = list.find((x) => x.name === (names.find((n) => /Updated/i.test(n)) || names[0]));
  const csv = await (await fetch(f.download_url)).text();
  return csv.split(/\r?\n/).filter((l) => l.trim()).slice(1).map((l) => { const c = split(l); const day = c.find((v) => /^\d{4}-\d{2}-\d{2}/.test(v))?.slice(0, 10); const lst = c.filter((v) => v !== day).sort((a, b) => b.length - a.length)[0] || ''; return { day, symbols: lst.split(',').map(normSym).filter((s) => /^[A-Z][A-Z0-9-]{0,6}$/.test(s)) }; }).filter((r) => r.day && r.symbols.length > 300).sort((a, b) => a.day < b.day ? -1 : 1);
}
const iso = (key, min) => { const d = String(key), t0 = Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)) / 1000 + min * 60; return new Date((t0 - nyOffsetSec(t0)) * 1000).toISOString(); };

async function main(){
  for (const d of ['daily', 'm5']) mkdirSync(join(DATA, d), { recursive: true }); mkdirSync(AUDIT, { recursive: true });
  if (existsSync(join(DATA, 'complete.flag'))){ log('במטמון'); return; }
  const audit = { protocol: 'opening-reversal v1.0', fetchedAt: new Date().toISOString(), end: END };
  // 1. מניות
  let universe = existsSync(join(DATA, 'universe.json')) ? JSON.parse(readFileSync(join(DATA, 'universe.json'), 'utf8')) : null;
  if (!universe){
    const dt = JSON.parse(readFileSync(join(DT, 'universe.json'), 'utf8')); universe = {};
    for (const y of ['2018', '2019', '2020', '2021', '2022', '2023', '2024']) universe[y] = dt[y];
    const mem = await membership();
    for (const [Y, asOf, from, to] of [[2016, '2015-12-31', '2016-01-04', '2016-01-29'], [2017, '2016-12-31', '2016-09-01', '2016-12-31']]){
      const cands = [...mem].reverse().find((r) => r.day <= asOf).symbols, dv = new Map();
      for (let i = 0; i < cands.length; i += 100){ const acc = {}; await bars(cands.slice(i, i + 100), '1Day', from, to, (s, b) => (acc[s] ||= []).push(b.c * b.v));
        for (const [s, a] of Object.entries(acc)){ const x = a.slice(-60).sort((p, q) => p - q); if (x.length >= 15) dv.set(s, x[Math.floor(x.length / 2)]); } }
      universe[Y] = [...dv].sort((a, b) => b[1] - a[1]).slice(0, 60).map((x) => x[0]);
      audit['universe' + Y] = { members: cands.length, withData: dv.size, top: universe[Y].slice(0, 10) };
    }
    writeFileSync(join(DATA, 'universe.json'), JSON.stringify(universe));
  }
  const span = {}; for (const [Y, list] of Object.entries(universe)) for (const s of list){ const y = +Y; span[s] ||= [y, y]; span[s][0] = Math.min(span[s][0], y); span[s][1] = Math.max(span[s][1], y); }
  for (const e of ETFS) span[e] = [2016, 2024];
  // 2. יומי + 5 דקות + דיבידנדים
  for (const [s, [a, z]] of Object.entries(span)){
    const st = `${a === 2016 ? 2016 : a - 1}-${a === 2016 ? '01-01' : '12-01'}`, en = z >= 2024 ? END : `${z}-12-31`;
    const df = join(DATA, 'daily', s + '.json');
    if (!existsSync(df)){
      // מתואם לפיצול (לחישובים) + גולמי (cr) — הדיבידנד ב-Alpaca בדולרים של אותו יום, ולכן התשואה שלו = דיבידנד / סגירה גולמית
      const out = [], raw = new Map(); await bars([s], '1Day', st, en, (_, b) => out.push({ key: nyDayKey(Date.parse(b.t) / 1000 + 6 * 3600), o: b.o, c: b.c, v: b.v }));
      let tok = null; do { const j = await getJson(`${B}/v2/stocks/bars?symbols=${encodeURIComponent(alp(s))}&timeframe=1Day&start=${st}&end=${en}&limit=10000&adjustment=raw&feed=sip${tok ? '&page_token=' + tok : ''}`); for (const x of j?.bars?.[alp(s)] || []) raw.set(nyDayKey(Date.parse(x.t) / 1000 + 6 * 3600), x.c); tok = j?.next_page_token; } while (tok);
      for (const x of out) x.cr = raw.get(x.key) ?? null; writeFileSync(df, JSON.stringify(out)); }
    const mf = join(DATA, 'm5', s + '.bin');
    if (!existsSync(mf)){
      const chunks = [];
      for (let y = +st.slice(0, 4); y <= +en.slice(0, 4); y++){
        const a1 = y === +st.slice(0, 4) ? st : `${y}-01-01`, z1 = y === +en.slice(0, 4) ? en : `${y}-12-31`; const rows = [];
        await bars([s], '5Min', `${a1}T00:00:00Z`, `${z1}T23:59:59Z`, (_, b) => { const ts = Date.parse(b.t) / 1000, m = nyMinuteOfDay(ts); if (m >= 240 && m < 630) rows.push([Math.round(ts / 60), b.o, b.h, b.l, b.c, b.v]); });
        const buf = Buffer.alloc(rows.length * 24); rows.forEach((r, i) => { const p = i * 24; buf.writeInt32LE(r[0], p); for (let j = 1; j < 6; j++) buf.writeFloatLE(r[j], p + 4 * j); }); chunks.push(buf);
      }
      writeFileSync(mf, Buffer.concat(chunks)); log(s, span[s].join('-'), 'req', nReq);
    }
  }
  const divf = join(DATA, 'dividends.json');
  if (!existsSync(divf)){
    const div = {}, syms = Object.keys(span);
    for (let i = 0; i < syms.length; i += 25) for (const [a, z] of [['2016-01-01', '2018-12-31'], ['2019-01-01', '2021-12-31'], ['2022-01-01', END]]){
      let tok = null; do { const j = await getJson(`${B}/v1/corporate-actions?symbols=${syms.slice(i, i + 25).map(alp).join(',')}&types=cash_dividend&start=${a}&end=${z}&limit=1000${tok ? '&page_token=' + tok : ''}`);
        for (const x of j?.corporate_actions?.cash_dividends || []) (div[x.symbol.replace('.', '-')] ||= {})[Number(x.ex_date.replace(/-/g, ''))] = x.rate; tok = j?.next_page_token; } while (tok);
    }
    writeFileSync(divf, JSON.stringify(div)); audit.dividendSymbols = Object.keys(div).length; audit.dividendEvents = Object.values(div).reduce((a, d) => a + Object.keys(d).length, 0);
  }
  const div = JSON.parse(readFileSync(divf, 'utf8'));
  // 3. אירועים
  const events = [];
  for (const [s, [a, z]] of Object.entries(span)){
    if (ETFS.includes(s)) continue;
    const daily = JSON.parse(readFileSync(join(DATA, 'daily', s + '.json'), 'utf8')), buf = readFileSync(join(DATA, 'm5', s + '.bin')), byDay = new Map();
    for (let i = 0; i < buf.length / 24; i++){ const p = i * 24, ts = buf.readInt32LE(p) * 60, k = nyDayKey(ts); let d = byDay.get(k); if (!d){ d = { t: [], o: [], h: [], l: [], c: [], v: [] }; byDay.set(k, d); } d.t.push(nyMinuteOfDay(ts)); d.o.push(buf.readFloatLE(p + 4)); d.h.push(buf.readFloatLE(p + 8)); d.l.push(buf.readFloatLE(p + 12)); d.c.push(buf.readFloatLE(p + 16)); d.v.push(buf.readFloatLE(p + 20)); }
    for (let j = 1; j < daily.length; j++){
      const key = daily[j].key; if (!(universe[String(Math.floor(key / 10000))] || []).includes(s) || key < 20160201) continue;
      const d = byDay.get(key); if (!d) continue;
      const dv = div[s]?.[key] || 0, pc = daily[j - 1].c * (dv && daily[j - 1].cr > 0 ? 1 - dv / daily[j - 1].cr : 1), f = features(d, pc);
      if (f && f.pm <= THR) events.push({ s, key, pm: f.pm });
    }
  }
  audit.events = events.length;
  // ציטוטים
  const qf = join(DATA, 'quotes.json'), Q = existsSync(qf) ? JSON.parse(readFileSync(qf, 'utf8')) : {};
  let qi = 0;
  for (const e of events){
    const id = `${e.s}|${e.key}`; if (Q[id]) continue;
    const q = async (min) => { const j = await getJson(`${B}/v2/stocks/quotes?symbols=${encodeURIComponent(alp(e.s))}&start=${iso(e.key, min)}&end=${iso(e.key, min + 1 / 6)}&limit=1000&feed=sip`); return j ? halfSpreadBps((j.quotes?.[alp(e.s)] || []).map((x) => ({ bp: x.bp, ap: x.ap }))) : null; };
    Q[id] = { in: await q(570), out: await q(600) };
    if (++qi % 200 === 0){ writeFileSync(qf, JSON.stringify(Q)); log('quotes', qi, '/', events.length); }
  }
  writeFileSync(qf, JSON.stringify(Q));
  audit.quotesMissingIn = events.filter((e) => Q[`${e.s}|${e.key}`]?.in == null).length; audit.quotesMissingOut = events.filter((e) => Q[`${e.s}|${e.key}`]?.out == null).length;
  // 4. דוחות: לכל יום אירוע ויום המסחר שלפניו
  const ef = join(DATA, 'earnings.json'), EARN = existsSync(ef) ? JSON.parse(readFileSync(ef, 'utf8')) : {};
  const spy = JSON.parse(readFileSync(join(DATA, 'daily', 'SPY.json'), 'utf8')).map((x) => x.key), prevDay = (k) => { const i = spy.indexOf(k); return i > 0 ? spy[i - 1] : null; };
  const days = [...new Set(events.flatMap((e) => [e.key, prevDay(e.key)]).filter(Boolean))].sort();
  const UA = { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json, text/plain, */*' };
  for (const k of days){ if (EARN[k]) continue; const ds = String(k).replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3');
    const j = await getJson(`https://api.nasdaq.com/api/calendar/earnings?date=${ds}`, UA, 450); EARN[k] = j ? (j.data?.rows || []).map((r) => normSym(r.symbol || '')) : null; }
  writeFileSync(ef, JSON.stringify(EARN)); audit.earningsDays = days.length; audit.earningsDaysFailed = days.filter((k) => EARN[k] == null).length;
  audit.requests = nReq;
  writeFileSync(join(AUDIT, 'data-audit.json'), JSON.stringify(audit, null, 1));
  writeFileSync(join(DATA, 'complete.flag'), new Date().toISOString());
}
main().catch((e) => { console.error(e); process.exit(1); });
