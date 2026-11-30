// מחקר היפוך בפתיחה (engine/opening-reversal.js): עלויות נמדדות, חצי מרווח, דגימה בבלוקים, ירידה מקסימלית, Newey-West, חמישונים בלי עתיד
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as O from '../engine/opening-reversal.js';

test('תקופות: אימות 2016-02..2017-12, חשופה 2018..2024, 2025 סגור', () => {
  assert.equal(O.periodOf(20160129), null); assert.equal(O.periodOf(20160201), 'val'); assert.equal(O.periodOf(20171229), 'val');
  assert.equal(O.periodOf(20180102), 'exposed'); assert.equal(O.periodOf(20241231), 'exposed'); assert.equal(O.periodOf(20250102), null);
});

test('עסקה: מרווח + 2 נ"ב בבסיס, ×2 + 10 במחמיר; חצי מרווח מציטוטים', () => {
  const b = O.trade(100, 101, 3, 3), s = O.trade(100, 101, 3, 3, 'stress');
  assert.equal(b.gross, 200); assert.ok(Math.abs(b.grossPct - 0.01) < 1e-12);
  assert.ok(Math.abs((b.gross - b.net) - (5 / 1e4 * 200 * 100 + 5 / 1e4 * 200 * 101 + 2 * 1.3)) < 1e-9);
  assert.ok(s.net < b.net);
  assert.ok(Math.abs(O.halfSpreadBps([{ bp: 99.99, ap: 100.01 }, { bp: 0, ap: 1 }, { bp: 100, ap: 99 }]) - 1) < 1e-9);
  assert.equal(O.halfSpreadBps([]), null);
});

test('דגימה בבלוקים: סדרה חיובית → p קטן ורווח סמך מעל 0; ירידה מקסימלית', () => {
  const x = Array.from({ length: 400 }, (_, i) => 10 + (i % 7) - 3);
  const r = O.blockBoot(x, { B: 500 });
  assert.ok(r.p < 0.01 && r.lo > 0);
  assert.equal(O.maxDrawdown([5, -3, -4, 2, -10, 20]), -15);
});

test('Newey-West: שיפוע ידוע; חמישונים משתמשים רק בעבר', () => {
  const x = Array.from({ length: 300 }, (_, i) => Math.sin(i)), y = x.map((v, i) => -0.5 * v + 0.01 * Math.cos(3 * i));
  const r = O.olsNW(x, y);
  assert.ok(Math.abs(r.b + 0.5) < 0.01 && r.t < -10);
  const q = O.expandingQuintiles([...Array(10).keys()].map(Number).concat([100, -100]), 10);
  assert.equal(q[9], null); assert.equal(q[10], 5); assert.equal(q[11], 1);
  assert.equal(O.sectorOf('AAPL'), 'XLK'); assert.equal(O.sectorOf('BRK-B'), 'XLF'); assert.equal(O.sectorOf('ZZZZ'), 'unknown');
});
