#!/usr/bin/env node
// היקום התנודתי לחודש הבא לפי אותו כלל (engine/volatile.js) — מתוך המטמון של המחקר (נרות יומיים עד 30/11/2026). פלט: results/universe-next.json
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { selectUniverse, UNIVERSE } from '../engine/volatile.js';
const DATA = process.argv[process.argv.indexOf('--data') + 1], OUT = 'invest/docs/research/volatile/results';
const daily = {}, raw = {};
for (const f of readdirSync(join(DATA, 'dall'))){ const s = f.replace(/\.json$/, ''), d = JSON.parse(readFileSync(join(DATA, 'dall', f), 'utf8')); if (d.length >= 22){ daily[s] = d; raw[s] = JSON.parse(readFileSync(join(DATA, 'draw', f), 'utf8')); } }
const { months, audit } = selectUniverse(daily, raw, { ...UNIVERSE, lastMonth: '2026-12' });
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'universe-next.json'), JSON.stringify({ month: '2026-12', asOf: audit['2026-12']?.asOf, list: months['2026-12'], pool: audit['2026-12']?.pool }, null, 1));
console.log(JSON.stringify(months['2026-12']));
