// מניות תנודתיות (invest/docs/research/volatile/PROTOCOL_v1.0.md). מחקר בלבד: פונקציות טהורות, בלי רשת, בלי פקודות.
// יקום חודשי: בכל יום מסחר אחרון בחודש, 15 המניות התנודתיות ביותר בנאסד"ק לפי מה שהיה ידוע באותה סגירה.

export const UNIVERSE = Object.freeze({
  N: 15, SUBS: Object.freeze([15, 10, 5]),
  volDays: 21,            // סטיית תקן של 21 תשואות יומיות (לוג, סגירה לסגירה, מתואם לפיצול ולדיבידנד)
  minPrice: 5,            // מחיר גולמי (כמו שנסחר) ביום ההחלטה
  minDollarVol: 100e6,    // ממוצע מחזור דולרי ב-21 הימים האחרונים
  firstMonth: '2020-01', lastMonth: '2026-11',   // 2025–2026: מבחן נפרד (אישור מאיר 2/12/2026, PROTOCOL_v1.1)
  // סימול: 1–5 אותיות; סימול בן 5 אותיות שמסתיים ב-W/R/U/Z (אופציה, זכות, יחידה, מיוחד) — לא מניה רגילה
  symbolOk: (s) => /^[A-Z]{1,5}$/.test(s) && !(s.length === 5 && /[WRUZ]$/.test(s)),
  // קרנות, תעודות, מינוף ומוצרים מובנים — לא חברות
  nameOk: (n) => !/\b(ETF|ETN|ETP|Fund|Trust|Index|Shares|ProShares|Direxion|GraniteShares|Leverage|Leveraged|Inverse|Bull|Bear|2X|3X|1\.5X|Daily|Notes?|Warrants?|Rights?|Units?|Preferred|Depositary Shares? Representing)\b/i.test(n),
});

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)); };
const ymOf = (k) => `${Math.floor(k / 10000)}-${String(Math.floor(k / 100) % 100).padStart(2, '0')}`;
export const nextYm = (ym) => { const y = +ym.slice(0, 4), m = +ym.slice(5, 7); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };

// daily[s] = [[key,o,h,l,c,v]] מתואם; raw[s] = אותו דבר גולמי. מחזיר months[ym] = [{s, vol, dv, px}] ממוין מהתנודתית ביותר (עד N)
export function selectUniverse(daily, raw, U = UNIVERSE){
  // לוח ימי מסחר: ימים שבהם לפחות 300 מניות נסחרו
  const cnt = new Map();
  for (const d of Object.values(daily)) for (const r of d) cnt.set(r[0], (cnt.get(r[0]) || 0) + 1);
  const cal = [...cnt].filter(([, n]) => n >= 300).map(([k]) => k).sort((a, b) => a - b);
  const lastOfMonth = cal.filter((k, i) => i + 1 === cal.length || ymOf(cal[i + 1]) !== ymOf(k));
  const idx = {}; for (const [s, d] of Object.entries(daily)) idx[s] = new Map(d.map((r, i) => [r[0], i]));
  const ridx = {}; for (const [s, d] of Object.entries(raw)) ridx[s] = new Map(d.map((r, i) => [r[0], i]));
  const months = {}, audit = {};
  for (const k of lastOfMonth){
    const ym = nextYm(ymOf(k)); if (ym < U.firstMonth || ym > U.lastMonth) continue;
    const ci = cal.indexOf(k), win = cal.slice(ci - U.volDays, ci + 1);  // 22 ימי מסחר → 21 תשואות
    const pool = [];
    for (const [s, d] of Object.entries(daily)){
      const j = idx[s].get(k); if (j == null || j < U.volDays) continue;
      const rows = d.slice(j - U.volDays, j + 1);
      if (rows[0][0] !== win[0]) continue;                               // חסרים ימים בחלון → לא נכנסת (מניה חדשה / הפסקת מסחר)
      const rj = ridx[s]?.get(k); if (rj == null) continue;
      const px = raw[s][rj][4]; if (!(px >= U.minPrice)) continue;
      const dv = mean(rows.slice(1).map((r) => r[4] * r[5])); if (!(dv >= U.minDollarVol)) continue;
      const rets = []; for (let i = 1; i < rows.length; i++) rets.push(Math.log(rows[i][4] / rows[i - 1][4]));
      if (rets.some((x) => !Number.isFinite(x))) continue;
      pool.push({ s, vol: sd(rets), dv, px, sig: rows.slice(-5).map((r) => r[4].toFixed(4) + ':' + r[5]).join('|') });
    }
    pool.sort((a, b) => b.vol - a.vol);
    // כפילויות (אותה חברה בשני סימולים): אותה סדרה ב-5 הימים האחרונים → נשארת הראשונה
    const seen = new Set(), list = [];
    for (const x of pool){ if (seen.has(x.sig)) continue; seen.add(x.sig); list.push({ s: x.s, vol: +x.vol.toFixed(5), dv: Math.round(x.dv), px: +x.px.toFixed(2) }); if (list.length === U.N) break; }
    months[ym] = list;
    audit[ym] = { asOf: k, pool: pool.length, top: list.map((x) => `${x.s}:${(x.vol * 100).toFixed(1)}%`).join(' ') };
  }
  return { months, audit };
}
