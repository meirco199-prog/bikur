#!/usr/bin/env node
// סבב 5 — קודי סדרות של מדדי ת"א 125 ותל-גוב בבנק ישראל, ושליפה לפי קוד. קריאה בלבד.
import { writeFileSync, mkdirSync } from 'node:fs';
mkdirSync('invest/docs/research/mix', { recursive: true });
const B = 'https://edge.boi.org.il/FusionEdgeServer/sdmx/v2';
async function get(url){ const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (research)' }, signal: AbortSignal.timeout(180000) }); return [r.status, await r.text()]; }
let out = `# סבב 5 — ${new Date().toISOString()}\n\n`; const want = [];
try { const [s, t] = await get(`${B}/structure/dataflow/BOI.STATISTICS/SECDWH/1.0?references=all&format=sdmx-json`); const j = JSON.parse(t);
  const cl = j.data.codelists.find((c) => c.id === 'CL_SERIES_CODE_SECDWH'); out += `## קודי סדרות (${cl.codes.length})\n`;
  for (const c of cl.codes){ const n = c.names?.he || c.names?.en || ''; if (/תל גוב|תל-גוב|125|ת"א-100|ת"א 100|צמודות 2-5|שקלי 2-5/.test(n)){ out += `- ${c.id}: ${n}\n`; want.push(c.id); } }
  const dsd = j.data.dataStructures?.[0]; if (dsd) out += `\nממדים: ${dsd.dataStructureComponents.dimensionList.dimensions.map((d) => d.id).join('.')}\n`;
} catch (e){ out += `שגיאה: ${e.message}\n`; }
for (const code of want.slice(0, 12)){
  for (const key of [code, `${code}.*.*.*.*.*.*.*.*.*.*.*.*.*.*`]){
    try { const [s, t] = await get(`${B}/data/dataflow/BOI.STATISTICS/SECDWH/1.0/${key}?startperiod=1999-12-01&format=csv`);
      const L = t.split(/\r?\n/).filter(Boolean); out += `\n### ${key} HTTP ${s}, ${L.length} שורות\n`; if (s === 200 && L.length > 1) out += `${L[1].slice(0, 300)}\n${L.at(-1).slice(0, 300)}\n`;
      if (s === 200 && L.length > 1) break;
    } catch (e){ out += `\n### ${key} שגיאה ${e.message}\n`; }
  }
}
try { const [s, t] = await get('https://app2.msci.com/products/service/index/indexmaster/searchIndexes?index_search=Israel'); out += `\n## MSCI search HTTP ${s}: ${t.slice(0, 1500)}\n`; } catch (e){ out += `\n## MSCI search שגיאה ${e.message}\n`; }
writeFileSync('invest/docs/research/mix/probe5.md', out);
console.log(out.slice(0, 5000));
