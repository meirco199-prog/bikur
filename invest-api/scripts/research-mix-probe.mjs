#!/usr/bin/env node
// בדיקת זמינות מקורות נתונים לבדיקה לאחור של תמהיל החברה (2000–2026). קריאה בלבד, בלי מפתחות.
import { writeFileSync, mkdirSync } from 'node:fs';
mkdirSync('invest/docs/research/mix', { recursive: true });
const T = (d) => d.toISOString().slice(0, 10);
const today = T(new Date());
const U = {
  msci_acwi_grtr_ils: `https://app2.msci.com/products/service/index/indexmaster/getLevelDataForGraph?currency_symbol=ILS&index_variant=GRTR&start_date=19991231&end_date=${today.replace(/-/g,'')}&data_frequency=DAILY&index_codes=892400`,
  msci_acwi_netr_usd: `https://app2.msci.com/products/service/index/indexmaster/getLevelDataForGraph?currency_symbol=USD&index_variant=NETR&start_date=19991231&end_date=${today.replace(/-/g,'')}&data_frequency=DAILY&index_codes=892400`,
  msci_israel_grtr_ils: `https://app2.msci.com/products/service/index/indexmaster/getLevelDataForGraph?currency_symbol=ILS&index_variant=GRTR&start_date=19991231&end_date=${today.replace(/-/g,'')}&data_frequency=DAILY&index_codes=937600`,
  boi_usdils: 'https://edge.boi.org.il/FusionEdgeServer/sdmx/v2/data/dataflow/BOI.STATISTICS/EXR/1.0/RER_USD_ILS?startperiod=1999-12-01&format=csv',
  boi_dataflows: 'https://edge.boi.org.il/FusionEdgeServer/sdmx/v2/structure/dataflow/BOI.STATISTICS?format=sdmx-json',
  lbma_gold_pm: 'https://prices.lbma.org.uk/json/gold_pm.json',
  fred_gold: 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=GOLDPMGBD228NLBM',
  fred_il_rate: 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=IRSTCI01ILM156N',
  fred_il_cpi: 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=ISRCPIALLMINMEI',
  tase_openapi: 'https://openapi.tase.co.il/tase/prod/api/v1/indices/eod/history/ten-years/by-index?indexId=137',
  tase_api: 'https://api.tase.co.il/api/index/historydata?indexId=137&pType=8&cl=0&dFrom=01/01/2000&dTo=31/12/2001',
  tase_market: 'https://market.tase.co.il/he/market_data/index/137/major_data',
  stooq_xauusd: 'https://stooq.com/q/d/l/?s=xauusd&i=d',
  stooq_ta125: 'https://stooq.com/q/d/l/?s=^ta125&i=d',
};
let out = `# בדיקת זמינות מקורות — ${new Date().toISOString()}\n\n`;
for (const [k, url] of Object.entries(U)){
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (research)', Accept: '*/*' }, signal: AbortSignal.timeout(45000) });
    const t = await r.text();
    out += `## ${k}\nHTTP ${r.status}, ${t.length} תווים\n\`\`\`\n${t.slice(0, 600).replace(/```/g, "'''")}\n\`\`\`\n…סוף: \`${t.slice(-200).replace(/`/g, "'").replace(/\n/g, ' ')}\`\n\n`;
  } catch (e){ out += `## ${k}\nשגיאה: ${e.message}\n\n`; }
}
writeFileSync('invest/docs/research/mix/probe.md', out);
console.log(out.slice(0, 4000));
