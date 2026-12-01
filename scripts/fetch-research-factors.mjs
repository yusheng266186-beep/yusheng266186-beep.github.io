import {readFile,writeFile} from 'node:fs/promises';
import {parseEcb,parseTreasury,parseVix,parseNominal,parseOil,parsePositioning,inflationFactor,buildFactors,mergeSnapshots} from './research-utils.mjs';
import {parseBroadDollar,parseSofr,buildReferenceFactors} from './reference-rates.mjs';
import {fetchText} from './fetch-utils.mjs';
const now=new Date().toISOString(),year=new Date().getUTCFullYear();
const lookback=new Date(Date.parse(now)-90*86400000).toISOString().slice(0,10);
const sources=[
 ['ecb','https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml',parseEcb],
 ['treasury',`https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_real_yield_curve&field_tdr_date_value=${year}`,parseTreasury],
 ['cboe','https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv',parseVix],
 ['nominal',`https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value=${year}`,parseNominal],
 ['oil','https://fred.stlouisfed.org/graph/fredgraph.csv?id=DCOILWTICO',parseOil],
 ['positioning','https://www.cftc.gov/dea/newcot/f_disagg.txt',parsePositioning],
 ['broad-dollar','https://fred.stlouisfed.org/graph/fredgraph.csv?id=DTWEXBGS&cosd='+lookback,parseBroadDollar,{url:'https://fred.stlouisfed.org/series/DTWEXBGS',sourceName:'美联储 H.10 / FRED'}],
 ['nyfed-sofr','https://markets.newyorkfed.org/api/rates/secured/sofr/last/30.json',parseSofr,{url:'https://www.newyorkfed.org/markets/reference-rates/sofr',sourceName:'纽约联储'}]
];
const results=await Promise.allSettled(sources.map(async([id,url,parse,reference])=>{
 let rows=parse(await fetchText(url,reference?{timeoutMs:7000,retries:1,maxChars:150000}:{timeoutMs:15000}));
 if(['treasury','nominal'].includes(id)&&rows.length<21){const priorUrl=url.replace(`=${year}`,`=${year-1}`);rows=parse(await fetchText(priorUrl,{timeoutMs:15000})).concat(rows).sort((a,b)=>a.date.localeCompare(b.date));}
 if(reference)rows=rows.filter(row=>row.date<=now.slice(0,10));
 if(rows.length<(id==='positioning'?1:2))throw Error(`${id} no usable observations`);return {id,url,rows,...reference};
}));
let previous={};try{previous=JSON.parse(await readFile('data/research-factors.json','utf8'));}catch{}
const factors=results.flatMap((r,i)=>r.status==='fulfilled'?(r.value.sourceName?buildReferenceFactors(r.value,now):buildFactors(r.value,now)):[]);
const valid=results.filter(r=>r.status==='fulfilled').map(r=>r.value),nominal=valid.find(r=>r.id==='nominal'),real=valid.find(r=>r.id==='treasury');if(nominal&&real)factors.push(...inflationFactor(nominal,real,now));
const status=sources.map(([id,url],i)=>{const old=(previous.status||[]).find(s=>s.id===id)||{},ok=results[i].status==='fulfilled';return {id,url,checkedAt:now,ok,lastSuccessAt:ok?now:old.lastSuccessAt||null,failureStreak:ok?0:(old.failureStreak||0)+1,error:ok?null:String(results[i].reason.message).slice(0,160)};});
const out=mergeSnapshots(previous,factors,status,now);
await writeFile('data/research-factors.json',JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify({factors:factors.length,sources:status,snapshots:out.snapshots.length}));
if(!factors.length)process.exitCode=1;
