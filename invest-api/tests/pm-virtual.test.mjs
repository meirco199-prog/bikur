// מעקב וירטואלי (engine/pm-virtual.js): הגרסה הקפואה up4%_build_all_E4_X1 — אות, סינון, כניסה מעל פתיחה ו-VWAP, עלויות
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, summary, FROZEN, UNIVERSE } from '../engine/pm-virtual.js';

function day(fn){ const d = { t: [], o: [], h: [], l: [], c: [], v: [] }; for (let m = 240; m < 960; m += 5){ const p = fn(m); d.t.push(m); d.o.push(p); d.h.push(p); d.l.push(p); d.c.push(p); d.v.push(1000); } return d; }

test('פרמטרים קפואים ו-60 מניות', () => {
  assert.equal(FROZEN.variant, 'up4%_build_all_E4_X1'); assert.equal(FROZEN.thr, 0.04); assert.equal(UNIVERSE.length, 60);
});
test('אות מלא: ‎+5% שנבנה, ב-10:00 מעל הפתיחה וה-VWAP → כניסה ויציאה ב-15:55 עם עלויות', () => {
  const d = day((m) => m < 480 ? 103 : m < 570 ? 105 : m < 600 ? 105 + (m - 570) / 30 : m < 955 ? 107 : 108);
  const r = evaluate(d, 100);
  assert.equal(r.signal, true); assert.equal(r.path, 'build'); assert.equal(r.entry, 107); assert.equal(r.exit, 108);
  assert.ok(r.net < r.gross && r.gross === r.shares * 1);
  assert.equal(summary([r]).n, 1);
});
test('בלי אות: מתחת ל-4%, מסלול נמוג, או ב-10:00 מתחת לפתיחה', () => {
  assert.equal(evaluate(day(() => 103), 100).why, 'שינוי מוקדם מתחת ל-4%');
  assert.equal(evaluate(day((m) => m < 480 ? 107 : 105), 100).why, 'המסלול נמוג');
  assert.equal(evaluate(day((m) => m < 570 ? 105 : m < 600 ? 106 : 104), 100).why, 'ב-10:00 לא מעל הפתיחה וה-VWAP');
});
