// היפוך בפתיחה שלב 2 (engine/opening-reversal2.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../engine/opening-reversal2.js';

test('מכרז: הדפסת O של הבורסה הראשית, לא של בורסה אחרת; חלופה = הגדולה ביותר', () => {
  const tr = [{ t: 1, x: 'T', p: 81.57, s: 45, c: [' ', 'O', 'I'] }, { t: 2, x: 'P', p: 81.6, s: 1000, c: [' ', 'O'] }, { t: 3, x: 'N', p: 81.62, s: 250000, c: [' ', 'O'] }, { t: 4, x: 'D', p: 81.7, s: 100, c: [' '] }];
  assert.deepEqual(R.auctionPrint(tr, 'NYSE'), { px: 81.62, size: 250000, x: 'N', t: 3, how: 'primary' });
  assert.equal(R.auctionPrint(tr, 'NASDAQ').x, 'T');           // T = נאסד"ק בנתונים ישנים
  assert.equal(R.auctionPrint(tr.slice(0, 2), 'NYSE').how, 'fallback'); assert.equal(R.auctionPrint(tr.slice(0, 2), 'NYSE').x, 'P');
  assert.equal(R.auctionPrint([tr[3]], 'NYSE'), null);
});

test('יציאה במחיר קונה; עסקה עם השפעת מחיר ועמלות', () => {
  const b = R.firstBid([{ bp: 0, ap: 1 }, { bp: 99.99, ap: 100.01, bs: 3 }]);
  assert.equal(b.bp, 99.99); assert.equal(b.bsShares, 300); assert.ok(Math.abs(b.hsBps - 1) < 1e-9);
  const t0 = R.tradeMOO(100, 101, 0), t2 = R.tradeMOO(100, 101, 2);
  assert.equal(t0.sh, 200); assert.ok(Math.abs(t0.net - (200 - 2 * 1.3)) < 1e-9);
  assert.ok(Math.abs((t0.net - t2.net) - 200 * (100 * 2e-4 + 101 * 2e-4)) < 1e-9);
  assert.equal(R.tradeMOO(100, 101, 0, 20000, 101.5).grossPct.toFixed(4), '0.0150');
  assert.equal(R.tradeMOO(0, 101, 0), null);
});

test('β מהעבר בלבד; ממוצע עם Newey-West; שיפועי חתך', () => {
  const m = Array.from({ length: 300 }, (_, i) => Math.sin(i)), x = m.map((v) => 2 * v);
  const b = R.rollingBeta(x, m);
  assert.equal(b[119], null); assert.ok(Math.abs(b[200] - 2) < 1e-9);
  x[250] = 999; assert.ok(Math.abs(R.rollingBeta(x, m)[250] - 2) < 1e-9);   // התצפית של היום לא נכנסת
  const r = R.nwMean(Array.from({ length: 200 }, (_, i) => 1 + (i % 2 ? 0.1 : -0.1)));
  assert.ok(Math.abs(r.mean - 1) < 1e-12 && r.t > 50);
  const xs = [-2, -1, 1, 2, 3], ys = xs.map((v) => (v > 0 ? -0.5 * v : -2 * v));
  const p = R.csPiecewise(xs, ys); assert.ok(Math.abs(p.up + 0.5) < 1e-9 && Math.abs(p.down + 2) < 1e-9);
  assert.ok(Math.abs(R.csSlope([1, 2, 3], [2, 4, 6]) - 2) < 1e-12);
});

test('ריכוז רווחים וחלוקת הון', () => {
  const c = R.concentration([[1, 10], [2, -5], [3, 100], [4, 1]], 1);
  assert.equal(c.topSum, 100); assert.equal(c.without, 6); assert.deepEqual(c.topDays, [3]);
  assert.equal(R.perTradeNotional(100000, 3), 20000); assert.equal(R.perTradeNotional(15000, 3), 5000); assert.equal(R.perTradeNotional(15000, 0), 0);
});
