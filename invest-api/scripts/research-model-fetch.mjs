#!/usr/bin/env node
// בדיקה היסטורית של מודל A (invest/docs/research/model-history/PROTOCOL_v1.0.md) — הורדה למטמון הפרטי של Actions (לא לריפו). עד 31/12/2024 בלבד.
// 1) הרכב S&P 500 היסטורי (fja05680). 2) מחירים יומיים מ-Yahoo 2003→2024 (מתואם לפיצול + adjclose). 3) מדדים ל-classifyRegime.
// 4) FRED (סדרות המאקרו של universe.js). 5) EDGAR companyfacts → normalizeCompanyFacts (נשמר מנורמל). לריפו: רק results/data-audit.json.
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeCompanyFacts } from '../providers/edgar.js';
import { MACRO_SERIES } from '../engine/universe.js';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const DATA = arg('--data'), AUDIT = 'invest/docs/research/model-history/results';
const FIRST = '2009-12-01', LAST = '2024-12-31', P1 = Date.UTC(2003, 0, 1) / 1000, P2 = Date.UTC(2025, 0, 1) / 1000;
// אותו User-Agent שהניתוח הלילי משתמש בו (invest-api/config.json → EDGAR_UA); SEC חוסמת UA בלי פרטי קשר
const CFG = JSON.parse(readFileSync('invest-api/config.json', 'utf8')), UA_SEC = { 'User-Agent': process.env.EDGAR_UA || CFG.EDGAR_UA || 'bikur-invest research' };
const UA_Y = { 'User-Agent': 'Mozilla/5.0 (compatible; bikur-research/1.0)', Accept: 'application/json' };
const log = (...a) => console.error(new Date().toISOString().slice(11, 19), ...a), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let nReq = 0;
async function get(url, headers, asText = false, tries = 5){
  for (let k = 0; k < tries; k++){
    nReq++;
    try { const r = await fetch(url, { headers }); if (r.status === 429 || r.status >= 500){ await sleep(2500 * (k + 1)); continue; } if (!r.ok) return null; return asText ? await r.text() : await r.json(); }
    catch { await sleep(1500 * (k + 1)); }
  }
  return null;
}
const split = (line) => { const o = []; let c = '', q = false; for (const ch of line){ if (ch === '"'){ q = !q; continue; } if (ch === ',' && !q){ o.push(c); c = ''; continue; } c += ch; } o.push(c); return o; };
const normSym = (s) => s.trim().toUpperCase().replace(/\s.*$/, '').replace('.', '-');
async function membership(){
  const list = await (await fetch('https://api.github.com/repos/fja05680/sp500/contents/', { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'research', ...(process.env.GITHUB_TOKEN ? { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN } : {}) } })).json();
  const names = list.map((x) => x.name).filter((n) => /S&P 500 Historical Components (?:&|&amp;) Changes[^/]*\.csv/.test(n));
  const f = list.find((x) => x.name === (names.find((n) => /Updated/i.test(n)) || names[0]));
  const csv = await (await fetch(f.download_url)).text();
  return csv.split(/\r?\n/).filter((l) => l.trim()).slice(1).map((l) => { const c = split(l); const day = c.find((v) => /^\d{4}-\d{2}-\d{2}/.test(v))?.slice(0, 10); const lst = c.filter((v) => v !== day).sort((a, b) => b.length - a.length)[0] || '';
    return { day, symbols: lst.split(',').map(normSym).filter((s) => /^[A-Z][A-Z0-9-]{0,6}$/.test(s)) }; }).filter((r) => r.day && r.symbols.length > 300).sort((a, b) => (a.day < b.day ? -1 : 1));
}
async function yahoo(sym){
  const j = await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=${P1}&period2=${P2}&interval=1d&events=div%2Csplits&includeAdjustedClose=true`, UA_Y);
  const r = j?.chart?.result?.[0]; if (!r?.timestamp?.length) return null;
  const q = r.indicators?.quote?.[0] || {}, adj = r.indicators?.adjclose?.[0]?.adjclose || [], rows = [], ac = [];
  for (let i = 0; i < r.timestamp.length; i++){ const c = q.close?.[i]; if (c == null) continue; const d = new Date(r.timestamp[i] * 1000).toISOString().slice(0, 10); if (d > LAST) continue;
    rows.push([d, q.open?.[i] ?? c, q.high?.[i] ?? c, q.low?.[i] ?? c, c, q.volume?.[i] ?? 0]); ac.push(adj[i] ?? c); }
  // פיצולים: [תאריך, יחס] — כדי להחזיר מחירים "כמו שנסחרו אז" ביום ההחלטה (המחירים של Yahoo מתואמים לפיצולים שקרו אחר כך)
  const splits = Object.values(r.events?.splits || {}).map((x) => [new Date(x.date * 1000).toISOString().slice(0, 10), x.numerator / x.denominator]).filter((x) => x[1] > 0 && x[0] <= LAST).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return rows.length ? { rows, adj: ac, splits } : null;
}

async function main(){
  for (const d of ['px', 'facts2']) mkdirSync(join(DATA, d), { recursive: true }); mkdirSync(AUDIT, { recursive: true });
  if (existsSync(join(DATA, 'complete2.flag'))){ log('במטמון'); return; }   // v2: הריצה הראשונה נכשלה ב-CIK (403 מ-SEC) — הדוחות מורדים מחדש ל-facts2
  const audit = { protocol: 'model-history v1.0', fetchedAt: new Date().toISOString(), last: LAST };
  // 1. הרכב לפי חודש: ההרכב שבתוקף ביום האחרון של כל חודש 2009-12..2024-12
  let months = existsSync(join(DATA, 'members.json')) ? JSON.parse(readFileSync(join(DATA, 'members.json'), 'utf8')) : null;
  if (!months){
    const mem = await membership(); months = {};
    for (let y = 2009; y <= 2024; y++) for (let m = 1; m <= 12; m++){ const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); if (end < FIRST || end > LAST) continue;
      const row = [...mem].reverse().find((r) => r.day <= end); if (row) months[end.slice(0, 7)] = row.symbols; }
    writeFileSync(join(DATA, 'members.json'), JSON.stringify(months));
  }
  const syms = [...new Set(Object.values(months).flat())].sort();
  audit.members = syms.length;
  // 2–3. מחירים ומדדים
  const IDX = ['^GSPC', '^IXIC', '^NDX', '^RUT', '^DJI', 'SPY', 'QQQ', 'IWM', 'DIA'];
  const pxMissing = [];
  for (const s of [...IDX, ...syms]){
    const f = join(DATA, 'px', s.replace('^', '_') + '.json'); if (existsSync(f)) continue;
    const y = await yahoo(s); await sleep(250);
    if (y) writeFileSync(f, JSON.stringify(y)); else { pxMissing.push(s); writeFileSync(f, 'null'); }
  }
  // 4. FRED
  const fredF = join(DATA, 'fred.json');
  if (!existsSync(fredF)){
    const fred = {};
    for (const s of MACRO_SERIES){ const t = await get(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${s.id}&cosd=2003-01-01&coed=${LAST}`, { 'User-Agent': 'Mozilla/5.0' }, true);
      if (t) fred[s.id] = t.split(/\r?\n/).slice(1).map((l) => l.split(',')).filter((c) => c.length === 2 && c[1] !== '.' && c[1] !== '' && !isNaN(+c[1]) && c[0] <= LAST).map((c) => [c[0], +c[1]]); await sleep(300); }
    writeFileSync(fredF, JSON.stringify(fred)); audit.fred = Object.fromEntries(Object.entries(fred).map(([k, v]) => [k, v.length]));
  }
  // 5. EDGAR
  const tick = await get('https://www.sec.gov/files/company_tickers.json', UA_SEC); const CIK = {};
  for (const v of Object.values(tick || {})) CIK[String(v.ticker).toUpperCase().replace('.', '-')] = String(v.cik_str).padStart(10, '0');
  if (Object.keys(CIK).length < 5000) throw new Error(`רשימת ה-CIK של SEC לא נטענה (${Object.keys(CIK).length} רשומות) — עוצרים במקום להמשיך בלי דוחות`);
  const noCik = [], noFacts = [];
  for (const s of syms){
    const f = join(DATA, 'facts2', s + '.json'); if (existsSync(f)) continue;
    const c = CIK[s]; if (!c){ noCik.push(s); writeFileSync(f, 'null'); continue; }
    const j = await get(`https://data.sec.gov/api/xbrl/companyfacts/CIK${c}.json`, UA_SEC); await sleep(130);
    const n = j ? normalizeCompanyFacts(j) : null;
    if (n && Object.keys(n.series).length){ const last = Object.values(n.series).flat().reduce((m, x) => (x.filed > m ? x.filed : m), ''); writeFileSync(f, JSON.stringify({ ...n, asOf: last })); }
    else { noFacts.push(s); writeFileSync(f, 'null'); }
  }
  Object.assign(audit, { pricesMissing: pxMissing.length, pricesMissingList: pxMissing.slice(0, 400), noCik: noCik.length, noFacts: noFacts.length, requests: nReq });
  writeFileSync(join(AUDIT, 'data-audit.json'), JSON.stringify(audit, null, 1));
  writeFileSync(join(DATA, 'complete2.flag'), new Date().toISOString());
  if (noFacts.length + noCik.length > 0.6 * syms.length) throw new Error(`רוב החברות בלי דוחות (${noCik.length} בלי CIK, ${noFacts.length} בלי עובדות) — עוצרים`);
  log('סיום', JSON.stringify({ members: syms.length, pxMissing: pxMissing.length, noCik: noCik.length, noFacts: noFacts.length }));
}
main().catch((e) => { console.error(e); process.exit(1); });
