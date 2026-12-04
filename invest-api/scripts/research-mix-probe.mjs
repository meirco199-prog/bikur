#!/usr/bin/env node
// סבב 4 — מדדי בורסה בבנק ישראל (SECDWH) לפי שם רכיב, ו-MSCI ישראל. קריאה בלבד.
import { writeFileSync, mkdirSync } from 'node:fs';
mkdirSync('invest/docs/research/mix', { recursive: true });
const B = 'https://edge.boi.org.il/FusionEdgeServer/sdmx/v2';
const end = new Date().toISOString().slice(0, 10).replace(/-/g, '');
async function get(url){ const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (research)' }, signal: AbortSignal.timeout(180000) }); return [r.status, await r.text()]; }
let out = `# סבב 4 — ${new Date().toISOString()}\n\n`;
// שמות כל הרכיבים שקשורים לממשלתי/ת"א
try { const [s, t] = await get(`${B}/structure/dataflow/BOI.STATISTICS/SECDWH/1.0?references=all&format=sdmx-json`); const j = JSON.parse(t);
  const cl = j.data.codelists.find((c) => c.id === 'CL_DWH_COMP_NAME'); out += `## רכיבים (${cl.codes.length})\n`;
  for (const c of cl.codes){ const n = c.names?.he || c.names?.en || ''; if (/גוב|ממשל|125|100|ת"א-35|כללי/.test(n)) out += `- ${c.id}: ${n}\n`; }
} catch (e){ out += `שגיאה: ${e.message}\n`; }
for (const comp of ['I137', 'I646', 'I637', 'I658', 'I696']){
  for (const q of [`c[COMP_NAME]=${comp}`]){
    try { const [s, t] = await get(`${B}/data/dataflow/BOI.STATISTICS/SECDWH/1.0?${q}&startperiod=1999-12-01&format=csv`);
      const L = t.split(/\r?\n/).filter(Boolean); const by = new Map();
      for (const l of L.slice(1)){ const c = l.split(','); const k = c[0] + ' ' + c[1] + ' ' + c[2]; const a = by.get(k) || []; a.push(l); by.set(k, a); }
      out += `\n## ${comp} (${q}) HTTP ${s}, ${L.length} שורות, ${by.size} סדרות\n${L[0]?.slice(0, 400)}\n`;
      for (const [k, a] of by) out += `- ${k}: ${a.length} תצפיות | ראשון: ${a[0].slice(-60)} | אחרון: ${a.at(-1).slice(-60)}\n`;
    } catch (e){ out += `\n## ${comp}: שגיאה ${e.message}\n`; }
  }
}
for (const [k, u] of Object.entries({ israel_strd_usd: `https://app2.msci.com/products/service/index/indexmaster/getLevelDataForGraph?currency_symbol=USD&index_variant=STRD&start_date=19991231&end_date=${end}&data_frequency=END_OF_MONTH&index_codes=937600`,
  israel_netr_usd_m: `https://app2.msci.com/products/service/index/indexmaster/getLevelDataForGraph?currency_symbol=USD&index_variant=NETR&start_date=19991231&end_date=${end}&data_frequency=END_OF_MONTH&index_codes=937600` })){
  try { const [s, t] = await get(u); out += `\n## ${k} HTTP ${s}: ${t.slice(0, 300)}\n`; } catch (e){ out += `\n## ${k} שגיאה ${e.message}\n`; }
}
writeFileSync('invest/docs/research/mix/probe4.md', out);
console.log(out.slice(0, 5000));
