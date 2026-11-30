// מחקר המסחר המוקדם (engine/premarket.js): מדדים עד 09:25 בלבד, מחירים בזמנים, יציאה שמרנית (סטופ קודם), עלויות, רשת, סטטיסטיקה
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../engine/premarket.js';

// יום סינתטי: נר כל 5 דקות 04:00–16:00, מחיר קבוע 100 אלא אם נקבע
function day(fn){ const d = { t: [], o: [], h: [], l: [], c: [], v: [] }; for (let m = 240; m < 960; m += 5){ const [o, h, l, c] = fn(m); d.t.push(m); d.o.push(o); d.h.push(h); d.l.push(l); d.c.push(c); d.v.push(m < 570 ? 100 : 1000); } return d; }

test('מדדים: PM לפי נר שנסגר עד 09:25 בלבד; מסלול נבנה/נמוג מול 08:00', () => {
  // עולה ל-103 עד 08:00, יורד ל-101 עד 09:25, ואחרי 09:25 קופץ ל-110 (אסור שישפיע)
  const d = day((m) => { const p = m < 480 ? 103 : m < 565 ? 101 : 110; return [p, p, p, p]; });
  const f = P.features(d, 100, 2000);
  assert.ok(Math.abs(f.pm - 0.01) < 1e-12); assert.ok(Math.abs(f.pm8 - 0.03) < 1e-12);
  assert.equal(f.path, 'fade'); assert.equal(f.pmVol, 6500); assert.equal(f.relVol, 3.25);
  const g = P.features(day((m) => { const p = m < 480 ? 100.5 : 102; return [p, p, p, p]; }), 100);
  assert.equal(g.path, 'build');
});

test('מחירים בזמנים ותיאור: 09:15, פתיחה, 10:00, 15:55; VWAP מהפתיחה', () => {
  const d = day((m) => { const p = m < 555 ? 102 : m < 570 ? 102 : m < 600 ? 99 : m < 955 ? 98 : 97; return [p, p + 0.5, p - 0.5, p]; });
  const p = P.prices(d);
  assert.equal(p.e1, 102); assert.equal(p.open, 99); assert.equal(p.p10, 98); assert.equal(p.exit, 97); assert.equal(p.vwap10, 99);
  const s = P.segments(P.features(d, 100), p, 100);
  assert.ok(Math.abs(s.e1ToOpen - (99 / 102 - 1)) < 1e-12); assert.ok(Math.abs(s.openToClose - (97 / 99 - 1)) < 1e-12);
  assert.equal(P.bucketOf(0.02), '≥+2%'); assert.equal(P.bucketOf(-0.03), '≤−2%'); assert.equal(P.bucketOf(0), '±0.5%');
});

test('עסקה: סינון לפי אירוע/מסלול/מגמה; E4 רק מעל פתיחה ו-VWAP; ±2% עם סטופ קודם באותו נר; עלויות מוקדם מול רגיל', () => {
  const base = (m) => { const p = m < 570 ? 102 : 100; return [p, p, p, p]; };
  const d = day(base), f = P.features(d, 100), p = P.prices(d), ctx = { aboveMa20: true };
  const v = { dir: 'up', thr: 0.01, path: 'all', trend: 'all', entry: 'E2', exit: 'X1' };
  const t = P.trade(d, f, p, ctx, v);
  assert.equal(t.gross, 0); // 100 → 100
  assert.ok(t.net < 0);
  assert.equal(P.trade(d, f, p, ctx, { ...v, dir: 'down' }), null);
  assert.equal(P.trade(d, f, p, { aboveMa20: false }, { ...v, trend: 'ma20' }), null);
  assert.equal(P.trade(d, f, p, ctx, { ...v, entry: 'E4' }), null, 'ב-10:00 לא מעל הפתיחה');
  // E1 במוקדם יקר יותר מ-E2 (8 נ"ב מול 2)
  const t1 = P.trade(d, f, p, ctx, { ...v, entry: 'E1' });
  assert.ok(t1.gross < 0 && t1.net - t1.gross < t.net - t.gross);
  // נר אחד שנוגע גם ב-+2% וגם ב-−2% → סטופ, ועלות סטופ נוספת
  const w = day((m) => m < 570 ? [102, 102, 102, 102] : m === 600 ? [100, 103, 97, 100] : [100, 100, 100, 100]);
  const tw = P.trade(w, P.features(w, 100), P.prices(w), ctx, { ...v, exit: 'X2' });
  assert.equal(tw.how, 'stop'); assert.ok(Math.abs(tw.grossPct + 0.02) < 1e-12);
  // פער מתחת לסטופ → ביצוע במחיר הפתיחה של הנר (גרוע מהסטופ)
  const g = day((m) => m < 570 ? [102, 102, 102, 102] : m < 600 ? [100, 100, 100, 100] : [95, 95, 95, 95]);
  const tg = P.trade(g, P.features(g, 100), P.prices(g), ctx, { ...v, exit: 'X2' });
  assert.ok(Math.abs(tg.grossPct + 0.05) < 1e-12);
});

test('רשת: 288 גרסאות ייחודיות; Holm; סטטיסטיקה לפי ימים', () => {
  assert.equal(P.GRID.length, 288); assert.equal(new Set(P.GRID.map((v) => v.k)).size, 288);
  assert.deepEqual(P.holm([0.01, 0.04, 0.03]).map((x) => +x.toFixed(2)), [0.03, 0.06, 0.06]);
  const tr = Array.from({ length: 200 }, (_, i) => ({ key: 20200101 + (i % 100), net: i % 2 ? 30 : -10, gross: 0, grossPct: 0.001 }));
  const s = P.stats(tr, { boot: 200 });
  assert.equal(s.n, 200); assert.equal(s.exp, 10); assert.equal(s.days, 100); assert.ok(s.pf === 3); assert.ok(s.p > 0 && s.p <= 1);
  assert.equal(P.period(20221231), 'dev'); assert.equal(P.period(20230102), 'val'); assert.equal(P.period(20250102), 'test');
});

test('תיקון v1.1: מדדים "עד 09:15" לא רואים את 09:15–09:25', () => {
  // עד 09:15 מחיר 100.5 (‎+0.5%), ואז קפיצה ל-103 עד 09:25
  const d = day((m) => { const p = m < 555 ? 100.5 : 103; return [p, p, p, p]; });
  assert.ok(Math.abs(P.features(d, 100, null, 555).pm - 0.005) < 1e-12);
  assert.ok(Math.abs(P.features(d, 100).pm - 0.03) < 1e-12);
});
