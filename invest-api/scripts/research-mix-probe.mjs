#!/usr/bin/env node
// בדיקת זמינות מקורות (סבב 2) — תמהיל החברה. קריאה בלבד, בלי מפתחות.
import { writeFileSync, mkdirSync } from 'node:fs';
mkdirSync('invest/docs/research/mix', { recursive: true });
const end = new Date().toISOString().slice(0, 10).replace(/-/g, '');
const ms = (code, v, cur, freq, start = '19981231') => `https://app2.msci.com/products/service/index/indexmaster/getLevelDataForGraph?currency_symbol=${cur}&index_variant=${v}&start_date=${start}&end_date=${end}&data_frequency=${freq}&index_codes=${code}`;
const B = 'https://edge.boi.org.il/FusionEdgeServer/sdmx/v2';
const U = {
  acwi_grtr_usd_d: ms(892400, 'GRTR', 'USD', 'DAILY'),
  acwi_netr_usd_m: ms(892400, 'NETR', 'USD', 'END_OF_MONTH'),
  world_netr_usd_d: ms(990100, 'NETR', 'USD', 'DAILY'),
  acwi_strd_usd_d: ms(892400, 'STRD', 'USD', 'DAILY'),
  israel_netr_usd_d: ms(937600, 'NETR', 'USD', 'DAILY'),
  israel_grtr_usd_d: ms(937600, 'GRTR', 'USD', 'DAILY'),
  boi_zcm: `${B}/data/dataflow/BOI.STATISTICS/ZCM/1.0?startperiod=2026-11-01&format=csv`,
};
let out = `# בדיקת זמינות מקורות, סבב 2 — ${new Date().toISOString()}\n\n`;
async function get(url){ const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (research)' }, signal: AbortSignal.timeout(60000) }); return [r.status, await r.text()]; }
for (const [k, url] of Object.entries(U)){
  try { const [s, t] = await get(url); let first = '', last = '', n = '';
    try { const j = JSON.parse(t); const L = j.indexes.INDEX_LEVELS; n = L.length; first = JSON.stringify(L[0]); last = JSON.stringify(L.at(-1)); } catch { first = t.slice(0, 500); last = t.slice(-300); }
    out += `## ${k}\nHTTP ${s}, נקודות ${n}\nראשון: ${first}\nאחרון: ${last}\n\n`;
  } catch (e){ out += `## ${k}\nשגיאה: ${e.message}\n\n`; }
}
// רשימת כל ה-dataflows של בנק ישראל
try { const [s, t] = await get(`${B}/structure/dataflow/BOI.STATISTICS?format=sdmx-json`); const j = JSON.parse(t);
  out += `## boi dataflows (${s})\n`; for (const d of j.data.dataflows) out += `- ${d.id}: ${d.names?.en || d.name} | ${d.names?.he || ''}\n`; out += '\n';
} catch (e){ out += `## boi dataflows\nשגיאה: ${e.message}\n\n`; }
writeFileSync('invest/docs/research/mix/probe2.md', out);
console.log(out.slice(0, 6000));
