#!/usr/bin/env node
// בדיקה היסטורית של מודל A (PROTOCOL_v1.0.md): כל סוף חודש 2009-12..2024-11 — analyzeBundle As-Of לכל חבר S&P 500 של אותו חודש,
// תיקים לפי הסיגנל, החזקה עד הפתיחה שאחרי ההחלטה הבאה. שום נתון אחרי 31/12/2024 לא נקרא. לריפו: רק טבלאות מצטברות.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeBundle } from '../engine/pipeline.js';
import { classifyRegime } from '../engine/regime.js';
import * as O from '../engine/opening-reversal.js';
import { nwMean } from '../engine/opening-reversal2.js';

const DATA = process.argv[process.argv.indexOf('--data') + 1], OUT = 'invest/docs/research/model-history/results';
const LAST = '2024-12-31', COST = 0.0012;
const rd = (f) => { const p = join(DATA, f); if (!existsSync(p)) return null; const t = readFileSync(p, 'utf8'); return t === 'null' ? null : JSON.parse(t); };
const log = (...a) => console.error(new Date().toISOString().slice(11, 19), ...a);
const months = rd('members.json'), fred = rd('fred.json') || {};
const PX = {}, FACTS = {};
const px = (s) => (s in PX ? PX[s] : (PX[s] = rd(join('px', s.replace('^', '_') + '.json'))));
const facts = (s) => (s in FACTS ? FACTS[s] : (FACTS[s] = rd(join('facts2', s + '.json'))));
// מגזר (לבחירת QQQ כמדד ייחוס טכני) — מיפוי ה-GICS הקבוע של מחקר ההיפוך
const SECTOR_NAME = { XLK: 'Technology', XLC: 'Communication Services', XLY: 'Consumer Cyclical', XLF: 'Financial Services', XLV: 'Healthcare', XLI: 'Industrials', XLE: 'Energy', XLP: 'Consumer Defensive', XLB: 'Basic Materials', XLU: 'Utilities', XLRE: 'Real Estate' };
const sectorOf = (s) => SECTOR_NAME[O.sectorOf(s)] || null;

const SPY = px('SPY'), QQQ = px('QQQ');
const days = SPY.rows.map((r) => r[0]);
const idxOf = (p, d) => { let lo = 0, hi = p.rows.length - 1, ans = -1; while (lo <= hi){ const m = (lo + hi) >> 1; if (p.rows[m][0] <= d){ ans = m; lo = m + 1; } else hi = m - 1; } return ans; };
const nextDay = (d) => days.find((x) => x > d) || null;
// ימי ההחלטה: יום המסחר האחרון בכל חודש, 2009-12..2024-11
const decisions = [];
for (const ym of Object.keys(months).sort()){ if (ym > '2024-11') continue; const ds = days.filter((d) => d.startsWith(ym)); if (ds.length) decisions.push({ ym, d: ds[ds.length - 1] }); }
// מחיר "כמו שנסחר" ביום d: Yahoo מתואם לפיצולים שקרו עד היום → מכפילים בפיצולים שקרו אחרי d
const splitFactor = (p, d) => (p.splits || []).filter((x) => x[0] > d).reduce((a, x) => a * x[1], 1);
const asTradedRows = (p, d) => { const i = idxOf(p, d); if (i < 0) return []; const F = splitFactor(p, d), rows = p.rows.slice(Math.max(0, i - 1599), i + 1);
  return F === 1 ? rows : rows.map((r) => [r[0], r[1] * F, r[2] * F, r[3] * F, r[4] * F, r[5] / F]); };
// תשואה מתואמת לדיבידנד: מפתיחת יום a עד פתיחת יום b (או סגירת היום האחרון אם b חסר)
const adjOpen = (p, i) => p.rows[i][1] * (p.adj[i] / p.rows[i][4]);
function periodRet(p, a, b){
  const ia = idxOf(p, a); if (ia < 0 || p.rows[ia][0] !== a) return null;
  let ib, exit;
  if (b){ ib = idxOf(p, b); if (ib >= 0 && p.rows[ib][0] === b){ exit = adjOpen(p, ib); } else { if (ib < ia) return null; exit = p.adj[ib]; } }
  else { ib = idxOf(p, LAST); exit = p.adj[ib]; }
  const entry = adjOpen(p, ia); return entry > 0 && exit > 0 ? exit / entry - 1 : null;
}
const sma200Above = (p, d) => { const i = idxOf(p, d); if (i < 199) return null; let s = 0; for (let k = i - 199; k <= i; k++) s += p.rows[k][4]; return p.rows[i][4] > s / 200; };
const IX = { SPX: px('^GSPC'), NDQ: px('^IXIC'), NDX: px('^NDX'), RUT: px('^RUT'), DJI: px('^DJI') };
const ixRows = Object.fromEntries(Object.entries(IX).filter(([, v]) => v).map(([k, v]) => [k, v.rows]));
const GROUPS = { buy: ['STRONG BUY', 'BUY'], strong: ['STRONG BUY'], hold: ['HOLD', 'WATCH'], sell: ['SELL', 'REDUCE'] };

// ---------------- הרצה חודשית ----------------
const M = [], cov = {};
let nErr = 0; const t0 = Date.now();
for (let k = 0; k < decisions.length; k++){
  const { ym, d } = decisions[k], entry = nextDay(d), exitDay = k + 1 < decisions.length ? nextDay(decisions[k + 1].d) : null;
  if (!entry || entry > LAST) break;
  const mem = months[ym] || [];
  const withPx = mem.filter((s) => { const p = px(s); return p && idxOf(p, d) >= 199; });
  const ab = withPx.map((s) => sma200Above(px(s), d)).filter((x) => x != null), breadth = ab.length ? ab.filter(Boolean).length / ab.length : null;
  const regime = classifyRegime({ indices: ixRows, macro: fred, breadth, date: d });
  const rows = [];
  for (const s of withPx){
    const p = px(s), f = facts(s), sector = sectorOf(s);
    const bundle = { asset: { symbol: s, name: s, type: 'stock', assetClass: 'equity', role: 'satellite', sector, country: 'US', currency: 'USD' },
      prices: { rows: asTradedRows(p, d), source: 'yahoo', asOf: d, quality: 0.7 }, quote: { missing: true }, profile: { missing: true }, facts: f || { missing: true, reason: 'אין EDGAR' },
      ratios: { missing: true }, est: { missing: true }, analyst: { missing: true }, news: { missing: true }, insider: { missing: true }, etf: { missing: true }, earn: { missing: true } };
    let a = null;
    try { a = analyzeBundle(bundle, { asOfDate: d, regime, benchRows: SPY.rows, techRows: sector === 'Technology' ? QQQ.rows : null, peers: [], dgs10Rows: fred.DGS10 || null }); } catch { nErr++; }
    const r = periodRet(p, entry, exitDay);
    rows.push({ s, score: a?.score?.total ?? null, sig: a?.signal?.label || 'NO SIGNAL', ret: r, facts: !!f });
  }
  const y = ym.slice(0, 4); const c = (cov[y] ||= { months: 0, members: 0, withPx: 0, withFacts: 0, withSignal: 0, buys: 0 });
  c.months++; c.members += mem.length; c.withPx += withPx.length; c.withFacts += rows.filter((x) => x.facts).length; c.withSignal += rows.filter((x) => x.sig !== 'NO SIGNAL').length; c.buys += rows.filter((x) => GROUPS.buy.includes(x.sig)).length;
  M.push({ ym, d, entry, exit: exitDay, regime: regime?.label || regime?.trend || null, rows, spy: periodRet(SPY, entry, exitDay) });
  if (k % 12 === 0) log(ym, `מניות ${withPx.length}/${mem.length}`, `קניות ${rows.filter((x) => GROUPS.buy.includes(x.sig)).length}`, `שניות ${((Date.now() - t0) / 1000).toFixed(0)}`);
}

// ---------------- תיקים ----------------
const mean = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
function portfolio(sel){
  let prev = new Map(); const out = [];
  for (const m of M){
    const pick = m.rows.filter((x) => x.ret != null && sel(x)), w = pick.length ? 1 / pick.length : 0, cur = new Map(pick.map((x) => [x.s, w]));
    let to = 0; for (const [s, v] of cur) to += Math.abs(v - (prev.get(s) || 0)); for (const [s, v] of prev) if (!cur.has(s)) to += v;
    const gross = pick.length ? mean(pick.map((x) => x.ret)) : 0;
    out.push({ ym: m.ym, gross, net: gross - COST * to, n: pick.length, to }); prev = cur;
  }
  return out;
}
const P = { buy: portfolio((x) => GROUPS.buy.includes(x.sig)), strong: portfolio((x) => GROUPS.strong.includes(x.sig)), hold: portfolio((x) => GROUPS.hold.includes(x.sig)),
  sell: portfolio((x) => GROUPS.sell.includes(x.sig)), all: portfolio(() => true), spy: M.map((m) => ({ ym: m.ym, gross: m.spy ?? 0, net: m.spy ?? 0, n: 1, to: 0 })) };
const PER = { A: ['2010-01', '2017-12'], B: ['2018-01', '2021-12'], C: ['2022-01', '2024-12'], ALL: ['2010-01', '2024-12'] };
// החודש של ההחזקה = החודש שאחרי ההחלטה
const heldYm = (ym) => { const [y, m] = ym.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
const inPer = (ym, per) => { const h = heldYm(ym); return h >= PER[per][0] && h <= PER[per][1]; };
function st(ser, f = 'net'){
  const v = ser.map((x) => x[f]); if (!v.length) return null;
  let eq = 1, peak = 1, dd = 0; for (const r of v){ eq *= 1 + r; peak = Math.max(peak, eq); dd = Math.min(dd, eq / peak - 1); }
  const m = mean(v), sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, v.length - 1));
  return { months: v.length, cagr: eq ** (12 / v.length) - 1, vol: sd * Math.sqrt(12), sharpe: sd > 0 ? (m / sd) * Math.sqrt(12) : null, mdd: dd, avgN: mean(ser.map((x) => x.n)), turnover: mean(ser.map((x) => x.to)) };
}
const excess = (a, b) => a.map((x, i) => x.net - b[i].net);
const res = { coverage: cov, errors: nErr, decisions: M.length, periods: {} };
const pct = (x, dgt = 1) => (x == null || !isFinite(x) ? '—' : (x >= 0 ? '+' : '‎−') + Math.abs(x * 100).toFixed(dgt) + '%');
const f2 = (x) => (x == null || !isFinite(x) ? '—' : x.toFixed(2));
const md = ['# בדיקה היסטורית של המלצות האפליקציה (מודל A) — הרצה 1', '', 'פרוטוקול: `PROTOCOL_v1.0.md`. החלטה בסוף כל חודש (As-Of), כניסה בפתיחה שאחריה, משקל שווה, 12 נ"ב לצד על המחזור. 2025–2026 לא נקרא.', '',
  '## כיסוי נתונים', '', '| שנה | חברי מדד (ממוצע) | עם מחירים | עם דוחות EDGAR | עם סיגנל | קניות בחודש (ממוצע) |', '|---|---|---|---|---|---|',
  ...Object.entries(cov).map(([y, c]) => `| ${y} | ${Math.round(c.members / c.months)} | ${Math.round(c.withPx / c.months)} | ${Math.round(c.withFacts / c.months)} | ${Math.round(c.withSignal / c.months)} | ${Math.round(c.buys / c.months)} |`), '', `שגיאות בניתוח: ${nErr}.`, ''];
const NAMES = { buy: 'רשימת הקנייה (קנייה חזקה + קנייה)', strong: 'קנייה חזקה בלבד', hold: 'החזקה/מעקב', sell: 'מכירה/הקטנה', all: 'כל היקום (משקל שווה)', spy: 'SPY' };
for (const per of ['ALL', 'A', 'B', 'C']){
  const sel = (ser) => ser.filter((x) => inPer(x.ym, per)), r = {};
  md.push(`## ${per === 'ALL' ? '2010–2024 (הכול)' : per === 'A' ? 'תקופה א׳ 2010–2017' : per === 'B' ? 'תקופה ב׳ 2018–2021' : 'תקופה ג׳ 2022–2024'}`, '', '| תיק | תשואה שנתית נטו | תנודתיות | שארפ | ירידה מקסימלית | מניות בממוצע | מחזור חודשי |', '|---|---|---|---|---|---|---|');
  for (const k of Object.keys(P)){ const s = st(sel(P[k])); r[k] = s; md.push(`| ${NAMES[k]} | ${pct(s?.cagr)} | ${pct(s?.vol)} | ${f2(s?.sharpe)} | ${pct(s?.mdd)} | ${Math.round(s?.avgN || 0)} | ${pct(s?.turnover, 0)} |`); }
  const exAll = excess(sel(P.buy), sel(P.all)), exSpy = excess(sel(P.buy), sel(P.spy)), bbA = O.blockBoot(exAll, { block: 3 }), bbS = O.blockBoot(exSpy, { block: 3 });
  r.excessAll = bbA; r.excessSpy = bbS;
  md.push('', `עודף חודשי נטו של רשימת הקנייה: מול כל היקום ${pct(bbA?.mean, 2)} [${pct(bbA?.lo, 2)}, ${pct(bbA?.hi, 2)}], p=${bbA ? bbA.p.toFixed(3) : '—'}; מול SPY ${pct(bbS?.mean, 2)} [${pct(bbS?.lo, 2)}, ${pct(bbS?.hi, 2)}], p=${bbS ? bbS.p.toFixed(3) : '—'}.`, '');
  // IC
  const ics = M.filter((m) => inPer(m.ym, per)).map((m) => { const v = m.rows.filter((x) => x.score != null && x.ret != null); if (v.length < 30) return null;
    const rk = (arr) => { const o = arr.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]), out = new Array(arr.length); o.forEach(([, i], j) => (out[i] = j)); return out; };
    const a = rk(v.map((x) => x.score)), b = rk(v.map((x) => x.ret)), ma = mean(a), mb = mean(b); let c = 0, va = 0, vb = 0; for (let i = 0; i < a.length; i++){ c += (a[i] - ma) * (b[i] - mb); va += (a[i] - ma) ** 2; vb += (b[i] - mb) ** 2; } return c / Math.sqrt(va * vb); }).filter((x) => x != null);
  const ic = nwMean(ics, 3); r.ic = ic;
  md.push(`IC (מתאם ספירמן חודשי בין הציון לתשואת החודש הבא): ממוצע ${f2(ic.mean)}, t=${f2(ic.t)}, ${ic.n} חודשים.`, '');
  // מונוטוניות לפי ציון (ברוטו)
  const B = [['מתחת ל-40', -1, 40], ['40–50', 40, 50], ['50–60', 50, 60], ['60–70', 60, 70], ['70+', 70, 1e9]];
  const bk = B.map(([n, lo, hi]) => { const v = M.filter((m) => inPer(m.ym, per)).map((m) => { const x = m.rows.filter((z) => z.score != null && z.ret != null && z.score >= lo && z.score < hi); return x.length >= 3 ? mean(x.map((z) => z.ret)) : null; }).filter((x) => x != null); return { n, months: v.length, mean: mean(v) }; });
  r.buckets = bk;
  md.push('| קבוצת ציון | חודשים | תשואה חודשית ממוצעת (ברוטו) |', '|---|---|---|', ...bk.map((b) => `| ${b.n} | ${b.months} | ${pct(b.mean, 2)} |`), '');
  res.periods[per] = r;
}
// לפי שנה
md.push('## לפי שנה (נטו)', '', '| שנה | רשימת הקנייה | קנייה חזקה | כל היקום | SPY | מכירה |', '|---|---|---|---|---|---|');
res.years = {};
for (let y = 2010; y <= 2024; y++){ const sel = (ser) => ser.filter((x) => heldYm(x.ym).startsWith(String(y))), cum = (ser) => sel(ser).reduce((a, x) => a * (1 + x.net), 1) - 1;
  res.years[y] = { buy: cum(P.buy), strong: cum(P.strong), all: cum(P.all), spy: cum(P.spy), sell: cum(P.sell) };
  md.push(`| ${y} | ${pct(res.years[y].buy)} | ${pct(res.years[y].strong)} | ${pct(res.years[y].all)} | ${pct(res.years[y].spy)} | ${pct(res.years[y].sell)} |`); }
// קריטריון
const pp = res.periods;
const cond = [
  ['רשימת הקנייה מכה את כל היקום בכל שלוש התקופות (נטו)', ['A', 'B', 'C'].every((k) => pp[k].buy && pp[k].all && pp[k].buy.cagr > pp[k].all.cagr)],
  ['עודף חודשי מול כל היקום > 0 עם p < 0.05 (2010–2024)', pp.ALL.excessAll && pp.ALL.excessAll.mean > 0 && pp.ALL.excessAll.p < 0.05],
  ['רשימת הקנייה מכה את SPY (2010–2024, שנתי)', pp.ALL.buy && pp.ALL.spy && pp.ALL.buy.cagr > pp.ALL.spy.cagr],
  ['IC ממוצע > 0 עם t > 2', pp.ALL.ic && pp.ALL.ic.mean > 0 && pp.ALL.ic.t > 2],
  ['מונוטוניות: קנייה > החזקה > מכירה (ברוטו)', (() => { const g = (k) => mean(P[k].map((x) => x.gross)); return g('buy') > g('hold') && g('hold') > g('sell'); })()],
];
res.conditions = cond; res.works = cond.every((c) => c[1]);
md.push('', '## קריטריון (נקבע מראש)', '', ...cond.map(([n, ok]) => `- ${ok ? '✔' : '✘'} ${n}`), '', `**מסקנה לפי הפרוטוקול:** ${res.works ? 'ההמלצות עובדות — כל התנאים מתקיימים.' : 'לא הוכח — לא כל התנאים מתקיימים.'}`, '');
writeFileSync(join(OUT, 'run1.md'), md.join('\n') + '\n'); writeFileSync(join(OUT, 'run1.json'), JSON.stringify(res));
log('done', M.length, 'חודשים', nErr, 'שגיאות');
