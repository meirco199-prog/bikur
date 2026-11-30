// מחקר "היפוך בפתיחה" (invest/docs/research/opening-reversal/PROTOCOL_v1.0.md). פונקציות טהורות: עסקה עם עלויות נמדדות, דגימה חוזרת בבלוקים,
// ירידה מקסימלית, רגרסיה עם Newey-West, חמישונים מצטברים, מיפוי סקטורים קבוע. בלי רשת, בלי פקודות.

export const THR = -0.02;                       // אות: שינוי עד 09:25 ≤ −2%
export const NOTIONAL = 20000;
export const VAL = [20160201, 20171229], EXPOSED = [20180101, 20241231];
export const periodOf = (k) => k >= VAL[0] && k <= VAL[1] ? 'val' : k >= EXPOSED[0] && k <= EXPOSED[1] ? 'exposed' : null;

// מיפוי GICS קבוע (נכתב לפני ההרצה). סימול שלא ברשימה → 'unknown' ומדווח
const S = {
  XLK: 'AAPL MSFT NVDA AVGO ORCL CRM ADBE AMD INTC CSCO QCOM TXN MU AMAT LRCX KLAC IBM NOW INTU ACN ADI MRVL PANW SNPS CDNS ANET SMCI DELL HPQ HPE WDC STX NXPI MCHP ON FTNT PLTR CRWD APH TEL GLW SWKS QRVO ENPH FSLR MPWR TER ADSK ANSS IT CTSH ZBRA KEYS GDDY',
  XLC: 'GOOGL GOOG META FB NFLX DIS CMCSA T VZ TMUS CHTR EA TTWO WBD ATVI DISH LYV OMC IPG FOXA PARA VIAC TWTR MTCH',
  XLY: 'AMZN TSLA HD LOW MCD SBUX NKE TGT BKNG ABNB UBER TJX ROST CMG ORLY AZO GM F LULU MAR HLT EBAY ETSY DPZ YUM CCL RCL NCLH LVS WYNN MGM DG DLTR BBY KMX APTV DRI',
  XLF: 'JPM BAC WFC C GS MS BRK-B BRK.B V MA PYPL AXP SCHW BLK SPGI CME ICE COF USB PNC TFC AIG MET PRU CB PGR MMC AON KKR BX FIS FISV FI SQ COIN HOOD',
  XLV: 'UNH JNJ PFE MRK ABBV LLY AMGN GILD BMY CVS TMO ABT DHR MDT ISRG SYK BSX VRTX REGN BIIB MRNA ZTS CI ELV ANTM HUM HCA BDX EW IDXX DXCM ILMN ALGN',
  XLI: 'BA CAT GE HON LMT RTX UPS FDX DE MMM UNP CSX NSC GD NOC ITW EMR ETN PH WM ADP UAL DAL AAL LUV JCI CARR OTIS GEV',
  XLE: 'XOM CVX COP OXY SLB EOG PSX MPC VLO HAL DVN FANG APA HES KMI WMB OKE BKR MRO',
  XLP: 'WMT COST KO PEP PG PM MO MDLZ CL KHC KR WBA GIS STZ EL KMB MNST',
  XLB: 'LIN APD SHW ECL FCX NEM DOW DD CTVA NUE ALB MOS CF',
  XLU: 'NEE DUK SO D AEP EXC SRE XEL PCG CEG VST',
  XLRE: 'AMT PLD CCI EQIX SPG O PSA WELL DLR',
};
export const SECTOR = Object.freeze(Object.fromEntries(Object.entries(S).flatMap(([etf, list]) => list.split(/\s+/).map((s) => [s.replace('.', '-'), etf]))));
export const sectorOf = (sym) => SECTOR[sym] || 'unknown';

// עסקה: כניסה במחיר הפתיחה, יציאה ב-10:00; חצאי מרווח נמדדים (נ"ב) לכל צד. scenario: 'base' (מרווח + 2) או 'stress' (מרווח × 2 + 10)
const com = (sh) => 1.3 * Math.max(1, 0.005 * sh);
export function trade(open, exit, hsIn, hsOut, scenario = 'base'){
  if (!(open > 0) || !(exit > 0)) return null;
  const sh = Math.floor(NOTIONAL / open); if (sh < 1) return null;
  const side = (hs) => scenario === 'stress' ? 2 * hs + 10 : hs + 2;
  const gross = sh * (exit - open), slip = (side(hsIn) * open + side(hsOut) * exit) / 1e4 * sh;
  return { gross, net: gross - slip - com(sh) - com(sh), grossPct: exit / open - 1 };
}
// חצי מרווח בנ"ב מרשימת ציטוטים [{bp, ap}] — חציון, רק ציטוטים תקינים
export function halfSpreadBps(quotes){
  const v = quotes.filter((q) => q.bp > 0 && q.ap > q.bp).map((q) => (q.ap - q.bp) / ((q.ap + q.bp) / 2) / 2 * 1e4).sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length / 2)] : null;
}

// דגימה חוזרת בבלוקים על סדרה יומית (ממוינת לפי תאריך): רווח סמך 95% לממוצע, ו-p חד-צדדי ל-H0: ממוצע ≤ 0
export function blockBoot(x, { block = 5, B = 2000, seed = 17 } = {}){
  const n = x.length; if (n < 2 * block) return null;
  let s = seed; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const m = x.reduce((a, b) => a + b, 0) / n, c = x.map((v) => v - m), means = []; let ge = 0;
  for (let b = 0; b < B; b++){
    let acc = 0, accC = 0, k = 0;
    while (k < n){ const st = Math.floor(rnd() * (n - block + 1)); for (let j = 0; j < block && k < n; j++, k++){ acc += x[st + j]; accC += c[st + j]; } }
    means.push(acc / n); if (accC / n >= m) ge++;
  }
  means.sort((a, b) => a - b);
  return { mean: m, lo: means[Math.floor(0.025 * B)], hi: means[Math.floor(0.975 * B)], p: (ge + 1) / (B + 1) };
}
export function maxDrawdown(x){ let cum = 0, peak = 0, dd = 0; for (const v of x){ cum += v; peak = Math.max(peak, cum); dd = Math.min(dd, cum - peak); } return dd; }

// OLS y = a + b x עם שגיאת תקן Newey-West (L פיגורים) ל-b
export function olsNW(x, y, L = 5){
  const n = x.length, mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n;
  let sxx = 0, sxy = 0; for (let i = 0; i < n; i++){ sxx += (x[i] - mx) ** 2; sxy += (x[i] - mx) * (y[i] - my); }
  const b = sxy / sxx, a = my - b * mx, u = x.map((xi, i) => (xi - mx) * (y[i] - a - b * xi));
  let S0 = u.reduce((s, v) => s + v * v, 0);
  for (let l = 1; l <= L; l++){ let g = 0; for (let i = l; i < n; i++) g += u[i] * u[i - l]; S0 += 2 * (1 - l / (L + 1)) * g; }
  const se = Math.sqrt(S0) / sxx;
  return { a, b, se, t: b / se, n };
}
// חמישון לפי נקודות חיתוך מצטברות (רק עבר, לפחות minHist תצפיות קודמות): מחזיר מערך 1..5 או null
export function expandingQuintiles(x, minHist = 250){
  const out = [], hist = [];
  for (const v of x){
    if (hist.length >= minHist){ const s = [...hist].sort((a, b) => a - b), q = (p) => s[Math.floor(p * (s.length - 1))];
      const cut = [q(0.2), q(0.4), q(0.6), q(0.8)]; out.push(1 + cut.filter((c) => v > c).length); }
    else out.push(null);
    hist.push(v);
  }
  return out;
}
