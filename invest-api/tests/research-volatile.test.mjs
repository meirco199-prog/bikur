import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectUniverse, UNIVERSE, nextYm } from '../engine/volatile.js';
import { netUsd, seriesStats, holm } from '../engine/volatile-stats.js';

// לוח: 300+ מניות "רקע" כדי שהיום ייחשב יום מסחר
function mk(keys, f){ return keys.map((k, i) => { const c = f(i); return [k, c, c, c, c, 1e7]; }); }
const keys = []; for (let d = 1; d <= 28; d++) keys.push(20191100 + d); for (let d = 1; d <= 31; d++) keys.push(20191200 + d);

test('בחירת יקום: התנודתית ביותר ראשונה, מסנן מחיר ומחזור, מידע עד יום ההחלטה בלבד', () => {
  const daily = {}, raw = {};
  for (let j = 0; j < 300; j++){ daily['B' + j] = mk(keys, () => 10); raw['B' + j] = daily['B' + j]; }
  daily.HI = mk(keys, (i) => 20 * (i % 2 ? 1.1 : 1)); raw.HI = daily.HI;               // תנודתית מאוד
  daily.MID = mk(keys, (i) => 20 * (i % 2 ? 1.02 : 1)); raw.MID = daily.MID;
  daily.CHEAP = mk(keys, (i) => 3 * (i % 2 ? 1.2 : 1)); raw.CHEAP = daily.CHEAP;        // מחיר < 5$
  const r = selectUniverse(daily, raw);
  const jan = r.months['2020-01'];
  assert.equal(jan[0].s, 'HI'); assert.equal(jan[1].s, 'MID');
  assert.ok(!jan.some((x) => x.s === 'CHEAP'));
  assert.ok(jan.length <= UNIVERSE.N);
});

test('סינון סימולים ושמות', () => {
  assert.ok(UNIVERSE.symbolOk('NVDA')); assert.ok(!UNIVERSE.symbolOk('ABCDW')); assert.ok(!UNIVERSE.symbolOk('BRK.B'));
  assert.ok(!UNIVERSE.nameOk('ProShares UltraPro QQQ')); assert.ok(!UNIVERSE.nameOk('GraniteShares 2x Long NVDA Daily ETF'));
  assert.ok(UNIVERSE.nameOk('Advanced Micro Devices, Inc.')); assert.ok(UNIVERSE.nameOk('MARA Holdings, Inc. Common Stock'));
  assert.equal(nextYm('2019-12'), '2020-01');
});

test('עלויות: תרחיש 0 = גולמי; עלות עולה עם נ"ב; כניסה לפני הפתיחה יקרה יותר', () => {
  const t = { slot: 0.2, pxIn: 100, pxOut: 101, ret: 0.01 };
  assert.equal(netUsd(t, 0), 200);
  assert.ok(netUsd(t, 10) < netUsd(t, 5));
  assert.ok(netUsd({ ...t, pre: true }, 10) < netUsd(t, 10));
});

test('סטטיסטיקה וסדרת רווח', () => {
  const s = seriesStats([[20200102, 100], [20200103, -50], [20210104, 100]], { boot: 0 });
  assert.equal(s.posYears, 2);
  assert.deepEqual(holm([0.01, 0.04]), [0.02, 0.04]);
});
