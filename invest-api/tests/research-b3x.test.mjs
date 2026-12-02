import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enter, exit, trade, bootDays, portStats } from '../engine/b3x.js';

test('מכרז: עד 10% מגודל המכרז; בלי מכרז — אין עסקה', () => {
  assert.equal(enter({ auc: { px: 10, size: 1000 } }, 'auc', 5000).sh, 100);   // רוצה 500, מותר 100
  assert.ok(enter({ auc: null }, 'auc', 5000).miss);
});
test('ציטוט: מעבר לכמות המוצגת — מחיר גרוע יותר; יציאה בלי ציטוט — קנס 0.5%', () => {
  const e = enter({ q0931: { bp: 9.99, ap: 10, bs: 100, as: 100 } }, 'q0931', 5000);
  assert.equal(e.sh, 500); assert.ok(e.avg > 10);
  const x = exit({ q1000: null }, 100, 10); assert.equal(x.flag, 'בלי ציטוט'); assert.ok(Math.abs(x.avg - 9.95) < 1e-9);
});
test('עסקה: עמלות ועמלת מכירה מורידות מהרווח', () => {
  const d = { auc: { px: 10, size: 1e6 }, q1000: { bp: 10.1, ap: 10.11, bs: 1e6, as: 1e6 } };
  const t = trade(d, 'auc', 5000, 10.1); assert.ok(t.net < 500 * 0.1); assert.ok(t.net > 0);
});
test('Bootstrap לפי ימים ומדדי תיק', () => {
  const b = bootDays([1, 2, 3, 4], 2000); assert.ok(b.lo <= b.mean && b.mean <= b.hi);
  const s = portStats([0.01, -0.02, 0.01]); assert.ok(s.mdd < 0);
});
