// מעקב וירטואלי — היפוך בפתיחה (engine/or-virtual.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FROZEN, pmChange, adjPrev, auctionPrint, firstBid, simulate, summary } from '../engine/or-virtual.js';

test('כללים קפואים; שינוי מוקדם רק מנרות שנסגרו עד 09:25; סגירה מתואמת לדיבידנד', () => {
  assert.equal(FROZEN.thr, -0.02); assert.equal(FROZEN.spyThr, -0.01); assert.equal(FROZEN.start, '2026-12-01'); assert.ok(Object.isFrozen(FROZEN));
  const d = { t: [555, 560, 565], o: [98, 97.5, 90], h: [98, 98, 90], l: [97, 97, 90], c: [97.5, 97.9, 90] };
  assert.ok(Math.abs(pmChange(d, 100) - (-0.021)) < 1e-12);        // נר 09:25 (סוגר ב-09:30) לא נכנס
  assert.ok(Math.abs(adjPrev(100, 100, 1) - 99) < 1e-12); assert.equal(adjPrev(100, 100, 0), 100);
});

test('מכרז בבורסה הראשית, יציאה במחיר קונה, השפעת מחיר וסיכום לפי כלל', () => {
  const tr = [{ x: 'T', p: 50, s: 40, c: ['O'] }, { x: 'N', p: 50.1, s: 90000, c: [' ', 'O'] }];
  assert.equal(auctionPrint(tr, 'NYSE').x, 'N'); assert.equal(auctionPrint(tr, 'ARCA').how, 'fallback'); assert.equal(auctionPrint([], 'NYSE'), null);
  const b = firstBid([{ bp: 100, ap: 100.02, bs: 2 }]); assert.equal(b.bsShares, 200);
  const s = simulate(100, 101, 101.2); assert.equal(s.shares, 200); assert.ok(s.net[0] > s.net[2] && s.net[2] > s.net[10]); assert.ok(Math.abs(s.grossPct - 0.012) < 1e-12);
  const S = summary([{ date: 'a', rules: ['B', 'B3'], sim: s }, { date: 'a', rules: ['B'], sim: simulate(100, 99, 99) }], 'B');
  assert.equal(S.n, 2); assert.equal(S.days, 1); assert.equal(summary([], 'B3').n, 0);
  const S5 = summary([{ date: 'a', sym: 'SPY', rules: ['B5'], sim: s }, { date: 'a', rules: ['B', 'B3'], sim: s }], 'B5'); assert.equal(S5.n, 1);   // B5 נספר רק לשורת SPY
});
