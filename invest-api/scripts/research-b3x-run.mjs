#!/usr/bin/env node
// B3 — ניסיון הפרכה (PROTOCOL_B3X_v1.0.md): שלב 1 ביקורת מנוע, שלב 2 ביצוע אמיתי, שלב 3 יתרון, שלב 4 תיק. הרצה אחת; לריפו — דוח מצטבר בלבד.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { build } from './research-vol-run.mjs';
import { FAMILIES, capacity, SLOTS } from '../engine/volatile-families.js';
import { netUsd, COST } from '../engine/volatile-stats.js';
import { UNIVERSE } from '../engine/volatile.js';
import { EXEC, ENTRIES, trade, bootDays, portStats, betaPrior } from '../engine/b3x.js';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const VOL = arg('--vol'), DATA = arg('--data'), OUT = 'invest/docs/research/volatile/results-b3x';
const log = (...a) => console.error(new Date().toISOString().slice(11, 19), ...a);
const rd = (...p) => JSON.parse(readFileSync(join(...p), 'utf8'));
const f = (x, d = 1) => (x == null || !Number.isFinite(x) ? '—' : x.toFixed(d));
const pct = (x, d = 1) => f(x * 100, d) + '%';
const COVID = [20200220, 20200430];

// ---------------- שלב 1: ביקורת המנוע ----------------
function audit(ctx, trades, cal){
  const L = ['## שלב 1 — ביקורת המנוע', '', 'חשיפה = סכום הפוזיציות הפתוחות בכל רגע, כחלק מההון. "קבוע" = החישוב המקורי (כל עסקה בגודל קבוע מ-100,000$, בלי ריבית דריבית).',
    '"מצטבר" = כל עסקה בגודל חלק × ההון ביום הכניסה (בלי מינוף). 01/2020–11/2026, 10 נ"ב לצד.', '',
    '| משפחה | N | חשיפה מקסימלית | ירידה מקס — קבוע | ירידה מקס — מצטבר | תשואה שנתית — מצטבר | הון סופי מ-100,000$ |', '|---|---|---|---|---|---|---|'];
  const res = [];
  for (const F of FAMILIES) for (const N of UNIVERSE.SUBS){
    const all = trades[`${F.id}|${N}`] || [], acct = F.kind === 'intraday' ? capacity(all, F.slotN ? N : SLOTS) : all;
    // חשיפה מקסימלית
    const ev = []; for (const t of acct){ ev.push([t.tIn, t.slot], [t.tOut, -t.slot]); }
    ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]); let cur = 0, mx = 0; for (const [, d] of ev){ cur += d; mx = Math.max(mx, cur); }
    // קבוע
    const byKey = new Map(cal.map((k) => [k, 0])); for (const t of acct){ const net = netUsd(t, COST.DECIDE); if (byKey.has(t.keyOut)) byKey.set(t.keyOut, byKey.get(t.keyOut) + net); }
    let c = 0, pk = 0, ddF = 0; for (const k of cal){ c += byKey.get(k); pk = Math.max(pk, c); ddF = Math.min(ddF, c - pk); }
    // מצטבר: עסקאות לפי יום כניסה; רווח יומי לפי המסלול
    const enter = new Map(); for (const t of acct){ (enter.get(t.key) || enter.set(t.key, []).get(t.key)).push(t); }
    const active = new Map(); let E = 100000, peak = E, mdd = 0, prevE = E;
    for (const k of cal){
      for (const t of enter.get(k) || []){
        const notion = COST.capital * t.slot, cfrac = (netUsd(t, 0) - netUsd(t, COST.DECIDE)) / notion;   // עלות כחלק מהסכום
        const path = t.path && t.path.length ? t.path : [[t.keyOut, t.ret]];
        for (const [pk2, r] of path) (active.get(pk2) || active.set(pk2, []).get(pk2)).push({ N: t.slot * prevE, r, c: (pk2 === path[0][0] ? cfrac / 2 : 0) + (pk2 === path[path.length - 1][0] ? cfrac / 2 : 0) });
      }
      let pnl = 0; for (const a of active.get(k) || []) pnl += a.N * (a.r - a.c);
      active.delete(k); E = Math.max(0, E + pnl); peak = Math.max(peak, E); mdd = Math.min(mdd, E / peak - 1); prevE = E;
    }
    const yrs = cal.length / 252, cagr = E > 0 ? (E / 100000) ** (1 / yrs) - 1 : -1;
    res.push({ fam: F.id, N, mx, ddF: ddF / 1000, mdd, cagr, E });
    L.push(`| ${F.name} | ${N} | ${pct(mx, 0)} | ${f(ddF / 1000, 0)}% | ${pct(mdd, 0)} | ${pct(cagr)} | ${Math.round(E).toLocaleString('en-US')} |`);
  }
  const over = res.filter((r) => r.mx > 1.0001).length;
  L.splice(4, 0, `**חשיפה מעל 100%: ${over} מתוך ${res.length} שורות.** משיכה במצטבר מעל 100%: ${res.filter((r) => r.mdd < -1).length}.`, '');
  return { md: L.join('\n'), res };
}

// ---------------- שלבים 2–4 ----------------
function stages(events, volDaily, qqqDaily, vix, tb3, cal){
  const L = [];
  const vixPrev = (k) => { let v = null; for (const [d, x] of vix){ if (d >= k) break; v = x; } return v; };
  const qIdx = new Map(qqqDaily.map((r, i) => [r[0], i]));
  const qqqAbove200 = (k) => { const j = qIdx.get(k); if (j == null || j < 201) return null; let s = 0; for (let i = j - 200; i < j; i++) s += qqqDaily[i][4]; return qqqDaily[j - 1][4] > s / 200; };
  const summary = {};
  for (const V of ['SPY', 'QQQ']) for (const N of [15, 10]){
    const tag = `${V}|${N}`, days = events.filter((d) => (V === 'SPY' ? d.spyPm : d.qqqPm) <= -0.01);
    const per = [];   // לכל יום: עסקאות
    let nSig = 0, nExec = 0; const miss = {};
    const entryStats = Object.fromEntries(ENTRIES.flatMap((e) => EXEC.sizes.map((sz) => [`${e}|${sz}`, { n: 0, net: 0, inv: 0, gross: 0, partial: 0, miss: 0 }])));
    let theo = { n: 0, g: 0 };
    for (const d of days){
      const sig = d.stocks.filter((x) => x.rank < N && x.pm != null && x.pm <= -0.02).sort((a, b) => a.rank - b.rank).slice(0, EXEC.maxPos);
      const ctrl = d.stocks.filter((x) => x.rank < N && x.pm != null && x.pm > -0.02);
      if (!sig.length) continue;
      const qq = trade(d.QQQ, 'auc', 1e5, d.QQQ.o1000), sp = trade(d.SPY, 'auc', 1e5, d.SPY.o1000);
      const day = { k: d.k, pnl: 0, inv: 0, ex: 0, n: 0, sigRet: [], ctrlRet: [], qqq: qq.miss ? null : qq.gross, spy: sp.miss ? null : sp.gross, vix: vixPrev(d.k), up200: qqqAbove200(d.k), qqqNet5k: 0 };
      for (const x of sig){
        nSig++;
        if (x.o0930 > 0 && x.o1000 > 0){ theo.n++; theo.g += x.o1000 / x.o0930 - 1; }
        for (const e of ENTRIES) for (const sz of EXEC.sizes){ const t = trade(x, e, sz, x.o1000), st = entryStats[`${e}|${sz}`]; if (t.miss){ st.miss++; continue; } st.n++; st.net += t.net; st.inv += t.inv; st.gross += t.gross; if (t.partial) st.partial++; }
        const t = trade(x, 'auc', EXEC.DECIDE_SIZE, x.o1000);
        if (t.miss){ miss[t.miss] = (miss[t.miss] || 0) + 1; continue; }
        nExec++; day.n++; day.pnl += t.net; day.inv += t.inv; day.sigRet.push(t.ret);
        const S = volDaily(x.s), beta = S ? betaPrior(S, qqqDaily, d.k) : null, b = beta ?? 1.5;
        day.ex += t.net - (day.qqq != null ? b * day.qqq * t.inv : 0) - b * EXEC.hedgeBps / 1e4 * t.inv;
        if (!qq.miss) day.qqqNet5k += qq.ret * t.inv;
      }
      for (const x of ctrl){ const t = trade(x, 'auc', EXEC.DECIDE_SIZE, x.o1000); if (!t.miss) day.ctrlRet.push(t.ret); }
      per.push(day);
    }
    const mean = (a) => a.length ? a.reduce((p, q) => p + q, 0) / a.length : null;
    const pnl = per.map((d) => d.pnl), ex = per.map((d) => d.ex);
    const cd = per.filter((d) => d.sigRet.length && d.ctrlRet.length).map((d) => mean(d.sigRet) - mean(d.ctrlRet));
    const bP = bootDays(pnl), bE = bootDays(ex), bC = bootDays(cd);
    const tot = pnl.reduce((a, b) => a + b, 0), sorted = [...pnl].sort((a, b) => b - a);
    const without = (k) => tot - sorted.slice(0, k).reduce((a, b) => a + b, 0);
    const sub = (fn) => per.filter(fn).reduce((a, d) => a + d.pnl, 0);
    const exCovid = sub((d) => d.k < COVID[0] || d.k > COVID[1]), p2 = sub((d) => d.k >= 20250101), p1 = sub((d) => d.k < 20250101);
    const K = { K1: nSig ? nExec / nSig >= 0.8 : false, K2: bP.lo > 0, K3: bE.lo > 0, K4: bC.lo > 0, K5: without(5) > 0, K6: exCovid > 0 && p2 > 0 };
    const survive = Object.values(K).every(Boolean);
    const years = cal.length / 252;
    summary[tag] = { V, N, days: per.length, nSig, nExec, tot, K, survive, bP, bE, bC };
    L.push(`### גרסת ${V} ${V === 'QQQ' ? '(הוגדרה בדיעבד — וירטואלי בלבד)' : '(הוגדרה מראש)'} · ${N} מניות`, '',
      `ימי אירוע עם אות: ${per.length} · אותות: ${nSig} · בוצעו (מכרז, 5,000$): ${nExec} (${pct(nSig ? nExec / nSig : 0, 0)}) · לא בוצעו: ${Object.entries(miss).map(([k, v]) => `${k} ${v}`).join(', ') || '—'}`, '',
      '**שלב 2 — ביצוע** (ממוצע לעסקה, על הסכום שהושקע בפועל):', '', '| כניסה | גודל | עסקאות | ברוטו | נטו | מילוי חלקי | לא בוצע |', '|---|---|---|---|---|---|---|');
    L.push(`| תיאורטי (פתיחת נר הדקה → פתיחת נר 10:00) | — | ${theo.n} | ${pct(theo.n ? theo.g / theo.n : NaN, 2)} | — | — | — |`);
    for (const e of ENTRIES) for (const sz of EXEC.sizes){ const st = entryStats[`${e}|${sz}`]; L.push(`| ${({ auc: 'מכרז הפתיחה', q0930_05: 'מוכר 09:30:05', q0930_30: 'מוכר 09:30:30', q0931: 'מוכר 09:31', q0932: 'מוכר 09:32' })[e]} | ${sz.toLocaleString('en-US')}$ | ${st.n} | ${pct(st.n ? st.gross / st.n : NaN, 2)} | ${pct(st.inv ? st.net / st.inv : NaN, 2)} | ${st.partial} | ${st.miss} |`); }
    L.push('', '**שלב 3 — יתרון** (תרחיש ההחלטה: מכרז → קונה ב-10:00, 5,000$, עד 5 ביום):', '',
      `- רווח ליום אירוע: ${f(bP.mean, 0)}$ [${f(bP.lo, 0)}, ${f(bP.hi, 0)}] (Bootstrap לפי ימים). סה"כ ${f(tot, 0)}$ · 2020–2024: ${f(p1, 0)}$ · 2025–11/2026: ${f(p2, 0)}$.`,
      `- באותם ימים, אותו חלון ואותו ביצוע: QQQ ${pct(mean(per.map((d) => d.qqq).filter((x) => x != null)) ?? NaN, 2)}, SPY ${pct(mean(per.map((d) => d.spy).filter((x) => x != null)) ?? NaN, 2)}; המניות ${pct(mean(per.flatMap((d) => d.sigRet)) ?? NaN, 2)} נטו לעסקה.`,
      `- QQQ במקום המניות (אותו סכום, אותם ימים): ${f(per.reduce((a, d) => a + d.qqqNet5k, 0), 0)}$ סה"כ.`,
      `- עודף מותאם β מול QQQ ליום: ${f(bE.mean, 0)}$ [${f(bE.lo, 0)}, ${f(bE.hi, 0)}].`,
      `- מניות האות פחות מניות הביקורת (תנודתיות, אותו יום, לא ירדו 2%): ${pct(bC.mean ?? NaN, 2)} [${pct(bC.lo ?? NaN, 2)}, ${pct(bC.hi ?? NaN, 2)}] ב-${bC.n} ימים.`,
      `- בלי היום הטוב: ${f(without(1), 0)}$ · בלי 3: ${f(without(3), 0)}$ · בלי 5: ${f(without(5), 0)}$.`,
      `- בלי הקורונה (20/2–30/4/2020): ${f(exCovid, 0)}$ · VIX ≥ 25: ${f(sub((d) => d.vix >= 25), 0)}$ (${per.filter((d) => d.vix >= 25).length} ימים) · VIX < 25: ${f(sub((d) => d.vix != null && d.vix < 25), 0)}$ (${per.filter((d) => d.vix != null && d.vix < 25).length} ימים) · QQQ מעל ממוצע 200: ${f(sub((d) => d.up200 === true), 0)}$ · מתחת: ${f(sub((d) => d.up200 === false), 0)}$.`,
      `- לפי שנה: ${[2020, 2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}: ${f(sub((d) => Math.floor(d.k / 1e4) === y), 0)}$`).join(' · ')}.`,
      `- על כל ההון (חשבון של 25,000$ = 5 × 5,000$): ${pct(tot / years / 25000)} בשנה.`, '',
      `**קריטריון:** ${Object.entries(K).map(([k, v]) => `${k} ${v ? '✅' : '❌'}`).join(' · ')} → **${survive ? 'שורד' : 'הופרך'}**`, '');
    summary[tag].perDay = per;
  }
  // ---- שלב 4: תיק ----
  const tbDay = (k) => { let v = 0; for (const [d, x] of tb3){ if (d > k) break; v = x; } return v / 100 / 252; };
  const qi = new Map(qqqDaily.map((r, i) => [r[0], i]));
  const days = cal.filter((k) => qi.get(k) > 0);
  const qret = days.map((k) => { const j = qi.get(k); return qqqDaily[j][4] / qqqDaily[j - 1][4] - 1; }), rf = days.map(tbDay);
  L.push('## שלב 4 — שילוב בתיק (בלי מינוף, ריבית דריבית יומית)', '', '| תיק | תקופה | תשואה שנתית | שארפ | Sortino | ירידה מקס | Calmar |', '|---|---|---|---|---|---|---|');
  const ports = { 'A: 100% QQQ': qret, 'B: 80% QQQ + 20% מזומן': qret.map((r, i) => 0.8 * r + 0.2 * rf[i]) };
  for (const tag of ['SPY|15', 'SPY|10', 'QQQ|15']){
    const m = new Map(summary[tag].perDay.map((d) => [d.k, d]));
    ports[`C: 80% QQQ + 20% שרוול B3 (${tag.replace('|', ', ')})`] = qret.map((r, i) => { const d = m.get(days[i]); let s = rf[i]; if (d && d.inv > 0){ const w = Math.min(0.2, d.n * 0.04); s = (w / 0.2) * (d.pnl / d.inv) + (1 - w / 0.2) * rf[i]; } return 0.8 * r + 0.2 * s; /* כל עסקה 4% מההון; השאר במזומן */ });
  }
  for (const [name, r] of Object.entries(ports)) for (const [lab, fn] of [['2020–11/2026', () => true], ['2020–2024', (k) => k < 20250101], ['2025–11/2026', (k) => k >= 20250101]]){
    const idx = days.map((k, i) => (fn(k) ? i : -1)).filter((i) => i >= 0), s = portStats(idx.map((i) => r[i]), idx.map((i) => rf[i]));
    L.push(`| ${name} | ${lab} | ${pct(s.cagr)} | ${f(s.sharpe, 2)} | ${f(s.sortino, 2)} | ${pct(s.mdd)} | ${f(s.calmar, 2)} |`);
  }
  return { md: L.join('\n'), summary };
}

async function main(){
  mkdirSync(OUT, { recursive: true });
  const { ctx, trades, cal } = await build(VOL);
  log('built');
  const a = audit(ctx, trades, cal);
  const events = rd(DATA, 'events.json'), vix = rd(DATA, 'VIXCLS.json'), tb3 = rd(DATA, 'DTB3.json');
  const volDaily = (s) => ctx.stock[s]?.daily || null, qqqDaily = ctx.mkt.QQQ.daily;
  const s = stages(events, volDaily, qqqDaily, vix, tb3, cal);
  const head = ['# B3 על המניות התנודתיות — ניסיון הפרכה (PROTOCOL_B3X_v1.0)', '', '**כל האירועים כבר נבדקו במחקר הקודם — זה לא מבחן מחוץ למדגם.** מבחן אמיתי = רק המעקב הקדימה.', '',
    '## תמצית', '', '| גרסה | N | ימים | אותות | בוצעו | סה"כ נטו | K1 | K2 | K3 | K4 | K5 | K6 | תוצאה |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...Object.values(s.summary).map((x) => `| ${x.V} | ${x.N} | ${x.days} | ${x.nSig} | ${x.nExec} | ${f(x.tot, 0)}$ | ${Object.values(x.K).map((v) => (v ? '✅' : '❌')).join(' | ')} | **${x.survive ? 'שורד' : 'הופרך'}** |`), ''];
  writeFileSync(join(OUT, 'run1.md'), [...head, '## שלבים 2–3', '', s.md.split('## שלב 4')[0], '## שלב 4' + (s.md.split('## שלב 4')[1] || ''), '', a.md].join('\n') + '\n');
  writeFileSync(join(OUT, 'run1.json'), JSON.stringify({ summary: Object.fromEntries(Object.entries(s.summary).map(([k, v]) => [k, { ...v, perDay: v.perDay.map((d) => ({ k: d.k, n: d.n, pnl: Math.round(d.pnl), ex: Math.round(d.ex), qqq: d.qqq, vix: d.vix })) }])), audit: a.res }, null, 1));
  console.log(head.join('\n'));
}
main().catch((e) => { console.error(e); process.exit(1); });
