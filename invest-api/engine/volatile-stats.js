// מניות תנודתיות — חשבון, עלויות וסטטיסטיקה (PROTOCOL_v1.0 סעיפים 4–5). פונקציות טהורות.
// עסקה: {key (יום כניסה), keyOut (יום יציאה), s, pxIn, pxOut (מחירים גולמיים כמו שנסחרו), ret (תשואה גולמית, מתואמת), slot (חלק מההון, 1/k),
//        pre (כניסה לפני הפתיחה), stopExit (יציאה בסטופ), short (0/1)}

export const COST = Object.freeze({ capital: 100000, perShare: 0.005, minOrder: 1, maxPct: 0.01, feeMult: 1.3, BPS: Object.freeze([0, 5, 10, 20]), DECIDE: 10, preMult: 2.5, stopAdd: 10 });
const com = (sh, px) => COST.feeMult * Math.min(Math.max(COST.minOrder, COST.perShare * sh), COST.maxPct * sh * px);

// רווח נטו בדולרים לעסקה לפי תרחיש עלות (נ"ב לצד). כניסה לפני הפתיחה = ×2.5; יציאה בסטופ = +10 נ"ב
export function netUsd(t, bps){
  const notional = COST.capital * t.slot, sh = Math.floor(notional / t.pxIn); if (sh < 1) return 0;
  const val = sh * t.pxIn, gross = val * t.ret;
  const bIn = bps * (t.pre ? COST.preMult : 1), bOut = bps + (t.stopExit && bps > 0 ? COST.stopAdd : 0);
  const fees = bps === 0 ? 0 : com(sh, t.pxIn) + com(sh, t.pxOut || t.pxIn);   // תרחיש 0 = גולמי (בלי עמלות)
  return gross - val * (bIn + bOut) / 1e4 - fees;
}

// רווח יומי: רווח העסקה נרשם ביום היציאה (עסקאות של כמה ימים: מחולק לפי תשואה יומית אם יש path — אחרת ביום היציאה)
export function dailyPnl(trades, bps, calendar){
  const m = new Map(calendar.map((k) => [k, 0]));
  for (const t of trades){
    const net = netUsd(t, bps);
    if (t.path && t.path.length){ // [[key, retDay]] — מחלקים את הגולמי לפי הימים, והעלויות ביום הכניסה והיציאה
      const gross = netUsd(t, 0), cost = gross - net, val = gross / (t.ret || 1e-12);
      let acc = 0;
      t.path.forEach(([k, r], i) => { const g = i === t.path.length - 1 ? gross - acc : val * r; acc += g; if (m.has(k)) m.set(k, m.get(k) + g); });
      if (m.has(t.key)) m.set(t.key, m.get(t.key) - cost / 2);
      if (m.has(t.keyOut)) m.set(t.keyOut, m.get(t.keyOut) - cost / 2);
    } else if (m.has(t.keyOut)) m.set(t.keyOut, m.get(t.keyOut) + net);
  }
  return calendar.map((k) => [k, m.get(k)]);
}

const mean = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
const sdv = (a) => { const m = mean(a); return a.length > 1 ? Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)) : 0; };

// סטטיסטיקה של סדרת רווח יומי בדולרים: תשואה שנתית (על הון 100,000$), שארפ, ירידה מקסימלית, לפי שנה, p בדגימה חוזרת בבלוקים של 5 ימים
export function seriesStats(daily, { boot = 2000, seed = 7, block = 5 } = {}){
  const v = daily.map((x) => x[1]), n = v.length, m = mean(v), s = sdv(v);
  let peak = 0, cum = 0, dd = 0; for (const x of v){ cum += x; peak = Math.max(peak, cum); dd = Math.min(dd, cum - peak); }
  const byYear = {}; for (const [k, x] of daily){ const y = Math.floor(k / 10000); byYear[y] = (byYear[y] || 0) + x; }
  const out = { days: n, annPct: m * 252 / COST.capital * 100, sharpe: s > 0 ? m / s * Math.sqrt(252) : 0, maxDDPct: dd / COST.capital * 100,
    years: Object.fromEntries(Object.entries(byYear).map(([y, x]) => [y, +(x / COST.capital * 100).toFixed(1)])), active: v.filter((x) => x !== 0).length };
  out.posYears = Object.values(out.years).filter((x) => x > 0).length;
  if (boot && n > 20){
    let r = seed; const rnd = () => (r = (r * 1103515245 + 12345) % 2147483648) / 2147483648;
    const c = v.map((x) => x - m), nb = Math.ceil(n / block); let ge = 0;
    for (let b = 0; b < boot; b++){ let acc = 0, cnt = 0; for (let j = 0; j < nb; j++){ const st = Math.floor(rnd() * (n - block)); for (let i = 0; i < block && cnt < n; i++, cnt++) acc += c[st + i]; } if (acc / n >= m) ge++; }
    out.p = (ge + 1) / (boot + 1);
  }
  return out;
}

export function tradeStats(trades, bps){
  const nets = trades.map((t) => netUsd(t, bps)), w = nets.filter((x) => x > 0), l = nets.filter((x) => x <= 0);
  const notional = trades.map((t) => COST.capital * t.slot);
  return { n: trades.length, avgUsd: mean(nets), avgBps: trades.length ? mean(nets.map((x, i) => x / notional[i] * 1e4)) : 0, grossBps: trades.length ? mean(trades.map((t) => t.ret * 1e4)) : 0,
    hit: trades.length ? w.length / trades.length : 0, pf: l.length && l.reduce((a, b) => a + b, 0) < 0 ? w.reduce((a, b) => a + b, 0) / -l.reduce((a, b) => a + b, 0) : Infinity };
}

export function holm(ps){ const idx = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]), out = new Array(ps.length); let run = 0; idx.forEach(([p, i], r) => { run = Math.max(run, Math.min(1, (ps.length - r) * p)); out[i] = run; }); return out; }
