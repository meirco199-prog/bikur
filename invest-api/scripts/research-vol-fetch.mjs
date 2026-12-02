#!/usr/bin/env node
// מניות תנודתיות (invest/docs/research/volatile/PROTOCOL_v1.0.md) — הורדה למטמון הפרטי של Actions (לא לריפו). עד 30/11/2026 (2025–2026 נפתחו באישור מאיר 2/12/2026, PROTOCOL_v1.1).
// 1) רשימת מניות נאסד"ק מ-Alpaca (פעילות + שנמחקו). 2) נרות יומיים מתואמים לכולן 2019→2024 → יקום חודשי: 15 התנודתיות ביותר
//    (סטיית תקן של 21 תשואות יומיות) מבין מניות במחיר ≥ 5$ ומחזור ממוצע ≥ 100 מיליון $ ביום. 3) למניות שנבחרו: נרות יומיים
//    (מתואמים + גולמיים), נרות דקה גולמיים 04:00–16:00 לחודשי הבחירה (+ 45 יום לפני), פיצולים. 4) SPY ו-QQQ. לריפו: רק data-audit.json.
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nyMinuteOfDay, nyDayKey } from '../engine/daytrading.js';
import { selectUniverse, UNIVERSE } from '../engine/volatile.js';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const DATA = arg('--data'), AUDIT = 'invest/docs/research/volatile/results';
const FIRST = '2019-01-01', LAST = '2026-11-30', LAST_KEY = 20261130;
const K = process.env.ALPACA_KEY_ID, S = process.env.ALPACA_SECRET_KEY;
if (!K || !S){ console.error('חסרים ALPACA_KEY_ID / ALPACA_SECRET_KEY'); process.exit(2); }
const H = { 'APCA-API-KEY-ID': K, 'APCA-API-SECRET-KEY': S }, B = 'https://data.alpaca.markets';
const log = (...a) => console.error(new Date().toISOString().slice(11, 19), ...a), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let nReq = 0, tLast = 0;
async function api(url, tries = 6){
  for (let k = 0; k < tries; k++){
    const w = 310 - (Date.now() - tLast); if (w > 0) await sleep(w); tLast = Date.now(); nReq++;
    try {
      const r = await fetch(url, { headers: H });
      if (r.status === 429 || r.status >= 500){ await sleep(3000 * (k + 1)); continue; }
      const j = await r.json().catch(() => null);
      if (!r.ok){ log('HTTP', r.status, url.slice(0, 140), JSON.stringify(j).slice(0, 160)); return null; }
      return j;
    } catch (e){ log('ERR', e.message); await sleep(2000 * (k + 1)); }
  }
  return null;
}
const alp = (s) => s.replace('-', '.');
async function bars(symbols, tf, start, end, adj){
  const out = {}; let tok = null;
  do {
    const u = `${B}/v2/stocks/bars?symbols=${symbols.map(alp).map(encodeURIComponent).join(',')}&timeframe=${tf}&start=${start}&end=${end}&limit=10000&adjustment=${adj}&feed=sip${tok ? '&page_token=' + tok : ''}`;
    const j = await api(u); if (!j) return null;
    for (const [s, arr] of Object.entries(j.bars || {})) (out[s.replace('.', '-')] ||= []).push(...arr);
    tok = j.next_page_token;
  } while (tok);
  return out;
}
const dkey = (b) => nyDayKey(Date.parse(b.t) / 1000 + 6 * 3600);
const compactDaily = (arr) => arr.map((b) => [dkey(b), b.o, b.h, b.l, b.c, b.v]).filter((r) => r[0] <= LAST_KEY);

async function assets(){
  for (const base of ['https://paper-api.alpaca.markets', 'https://api.alpaca.markets']){
    const all = [];
    for (const st of ['active', 'inactive']){
      const j = await api(`${base}/v2/assets?status=${st}&asset_class=us_equity`);
      if (!Array.isArray(j)){ all.length = 0; break; }
      all.push(...j.map((a) => ({ s: a.symbol.replace('.', '-'), name: a.name || '', ex: a.exchange, status: a.status })));
    }
    if (all.length) return { base, list: all };
  }
  throw new Error('רשימת הנכסים של Alpaca לא התקבלה');
}

async function main(){
  for (const d of ['dall', 'draw', 'daily', 'raw', 'minute']) mkdirSync(join(DATA, d), { recursive: true });
  mkdirSync(AUDIT, { recursive: true });
  if (existsSync(join(DATA, 'complete.flag'))){ log('במטמון'); return; }
  const audit = { protocol: 'volatile v1.1', fetchedAt: new Date().toISOString(), last: LAST, source: 'Alpaca SIP' };
  // 1. רשימת מניות נאסד"ק
  let A = existsSync(join(DATA, 'assets.json')) ? JSON.parse(readFileSync(join(DATA, 'assets.json'), 'utf8')) : null;
  if (!A){ A = await assets(); writeFileSync(join(DATA, 'assets.json'), JSON.stringify(A)); }
  const cands = A.list.filter((a) => a.ex === 'NASDAQ' && UNIVERSE.symbolOk(a.s) && UNIVERSE.nameOk(a.name));
  const uniq = [...new Map(cands.map((a) => [a.s, a])).values()];
  audit.assets = { total: A.list.length, nasdaq: A.list.filter((a) => a.ex === 'NASDAQ').length, candidates: uniq.length, inactive: uniq.filter((a) => a.status === 'inactive').length };
  log('candidates', uniq.length);
  // 2. נרות יומיים מתואמים לכל המועמדים (קבוצות של 100)
  if (!existsSync(join(DATA, 'dall.done'))){
    for (let i = 0; i < uniq.length; i += 100){
      const part = uniq.slice(i, i + 100).map((a) => a.s).filter((s) => !existsSync(join(DATA, 'draw', s + '.json')));
      if (!part.length) continue;
      const got = await bars(part, '1Day', FIRST, LAST, 'all'), raw = await bars(part, '1Day', FIRST, LAST, 'raw');
      if (!got || !raw) throw new Error('הורדת נרות יומיים נכשלה');
      for (const s of part){ writeFileSync(join(DATA, 'dall', s + '.json'), JSON.stringify(compactDaily(got[s] || []))); writeFileSync(join(DATA, 'draw', s + '.json'), JSON.stringify(compactDaily(raw[s] || []))); }
      if (i % 1000 === 0) log('daily', i, '/', uniq.length, 'req', nReq);
    }
    writeFileSync(join(DATA, 'dall.done'), '1');
  }
  const daily = {}, rawd = {};
  for (const a of uniq){ const d = JSON.parse(readFileSync(join(DATA, 'dall', a.s + '.json'), 'utf8')); if (d.length >= 22){ daily[a.s] = d; rawd[a.s] = JSON.parse(readFileSync(join(DATA, 'draw', a.s + '.json'), 'utf8')); } }
  audit.withDaily = Object.keys(daily).length;
  // 3. יקום חודשי
  const { months, audit: ua } = selectUniverse(daily, rawd);
  writeFileSync(join(DATA, 'universe.json'), JSON.stringify(months));
  audit.universe = ua;
  const span = {};                                   // סימול → רשימת חודשים
  for (const [ym, list] of Object.entries(months)) for (const x of list) (span[x.s] ||= []).push(ym);
  audit.selectedSymbols = Object.keys(span).length;
  log('selected symbols', audit.selectedSymbols);
  // 4. יומי מתואם מ-2018-06 (ממוצע 200, מומנטום) + גולמי, לנבחרות ול-SPY/QQQ
  const sel = [...Object.keys(span), 'SPY', 'QQQ'];
  for (let i = 0; i < sel.length; i += 50){
    const part = sel.slice(i, i + 50).filter((s) => !existsSync(join(DATA, 'raw', s + '.json')));
    if (!part.length) continue;
    const ga = await bars(part, '1Day', '2018-06-01', LAST, 'all'), gr = await bars(part, '1Day', '2018-06-01', LAST, 'raw');
    for (const s of part){ writeFileSync(join(DATA, 'daily', s + '.json'), JSON.stringify(compactDaily(ga?.[s] || []))); writeFileSync(join(DATA, 'raw', s + '.json'), JSON.stringify(compactDaily(gr?.[s] || []))); }
  }
  // 5. פיצולים
  const splits = [];
  for (let i = 0; i < sel.length; i += 50){
    const j = await api(`${B}/v1/corporate-actions?symbols=${sel.slice(i, i + 50).map(alp).join(',')}&types=forward_split,reverse_split&start=2018-06-01&end=${LAST}&limit=1000`);
    for (const x of [...(j?.corporate_actions?.forward_splits || []), ...(j?.corporate_actions?.reverse_splits || [])]) splits.push({ s: x.symbol.replace('.', '-'), ex: x.ex_date, ratio: x.new_rate / x.old_rate });
  }
  writeFileSync(join(DATA, 'splits.json'), JSON.stringify(splits)); audit.splits = splits.length;
  // 6. נרות דקה גולמיים 04:00–16:00: לכל מניה — חודשי הבחירה, מ-45 יום לפני תחילת החודש; SPY ו-QQQ — כל התקופה
  const minuteSpan = (s) => {
    if (s === 'SPY' || s === 'QQQ') return [['2019-11-01', LAST]];
    const segs = span[s].sort().map((ym) => { const st = new Date(Date.parse(ym + '-01') - 45 * 864e5).toISOString().slice(0, 10); const y = +ym.slice(0, 4), m = +ym.slice(5, 7); return [st, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)]; });
    const out = []; for (const g of segs){ const p = out[out.length - 1]; if (p && g[0] <= p[1]) p[1] = g[1] > p[1] ? g[1] : p[1]; else out.push([...g]); }
    return out;
  };
  audit.minute = {};
  for (const s of sel){
    const f = join(DATA, 'minute', s + '.bin'); if (existsSync(f)) continue;
    const rows = [];
    for (const [st, en] of minuteSpan(s)){
      // חלוקה לחודשים כדי לא להחזיק JSON ענק
      let a = new Date(st + 'T00:00:00Z');
      const z = new Date(en + 'T23:59:59Z');
      while (a <= z){
        const b = new Date(Math.min(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + 1, 1) - 1000, z.getTime()));
        const r = await bars([s], '1Min', a.toISOString(), b.toISOString(), 'raw');
        for (const x of r?.[s] || []){ const ts = Date.parse(x.t) / 1000, mod = nyMinuteOfDay(ts); if (mod < 240 || mod >= 960 || nyDayKey(ts) > LAST_KEY) continue; rows.push([ts, x.o, x.h, x.l, x.c, x.v]); }
        a = new Date(b.getTime() + 1000);
      }
    }
    rows.sort((p, q) => p[0] - q[0]);
    const buf = Buffer.alloc(rows.length * 24);
    rows.forEach((x, i) => { const p = i * 24; buf.writeInt32LE(Math.round(x[0] / 60), p); buf.writeFloatLE(x[1], p + 4); buf.writeFloatLE(x[2], p + 8); buf.writeFloatLE(x[3], p + 12); buf.writeFloatLE(x[4], p + 16); buf.writeFloatLE(Math.min(x[5], 3e38), p + 20); });
    writeFileSync(f, buf);
    audit.minute[s] = { segs: minuteSpan(s).length, bars: rows.length };
    if (Object.keys(audit.minute).length % 25 === 0) log('minute', Object.keys(audit.minute).length, '/', sel.length, 'req', nReq);
  }
  audit.requests = nReq;
  writeFileSync(join(AUDIT, 'data-audit.json'), JSON.stringify(audit, null, 1));
  writeFileSync(join(DATA, 'complete.flag'), new Date().toISOString());
  log('done', nReq);
}
main().catch((e) => { console.error(e); process.exit(1); });
