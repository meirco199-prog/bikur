#!/usr/bin/env node
// בדיקת זמינות מקורות (סבב 3) — סדרות "ניירות ערך – בורסה ת"א" של בנק ישראל (SECDWH). קריאה בלבד.
import { writeFileSync, mkdirSync } from 'node:fs';
mkdirSync('invest/docs/research/mix', { recursive: true });
const B = 'https://edge.boi.org.il/FusionEdgeServer/sdmx/v2';
async function get(url){ const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (research)' }, signal: AbortSignal.timeout(120000) }); return [r.status, await r.text()]; }
let out = `# סבב 3 — SECDWH — ${new Date().toISOString()}\n\n`;
try {
  const [s, t] = await get(`${B}/data/dataflow/BOI.STATISTICS/SECDWH/1.0?startperiod=2026-11-20&format=csv`);
  const lines = t.split(/\r?\n/); out += `## נתונים 20/11/2026 ואילך: HTTP ${s}, ${lines.length} שורות\nכותרת: ${lines[0]}\n\n`;
  const seen = new Map(); for (const l of lines.slice(1)){ const c = l.split(','); if (!c[0]) continue; if (!seen.has(c[0])) seen.set(c[0], l); }
  out += `סדרות שונות: ${seen.size}\n\n`; for (const [k, l] of [...seen].slice(0, 400)) out += `- ${l.slice(0, 260)}\n`;
} catch (e){ out += `שגיאה בנתונים: ${e.message}\n`; }
try {
  const [s, t] = await get(`${B}/structure/dataflow/BOI.STATISTICS/SECDWH/1.0?references=all&format=sdmx-json`);
  const j = JSON.parse(t); out += `\n## מבנה (HTTP ${s})\n`;
  for (const cl of (j.data.codelists || [])){ out += `### ${cl.id}: ${cl.names?.en || cl.name || ''}\n`; for (const c of (cl.codes || []).slice(0, 300)) out += `- ${c.id}: ${c.names?.en || c.name || ''} | ${c.names?.he || ''}\n`; }
} catch (e){ out += `שגיאה במבנה: ${e.message}\n`; }
writeFileSync('invest/docs/research/mix/probe3.md', out);
console.log(out.slice(0, 3000));
