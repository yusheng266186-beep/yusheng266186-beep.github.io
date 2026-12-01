const observationDate = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
 Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10)===date;
function datedValues(rows){
 return [...new Map(rows.filter(r=>observationDate(r.date)&&Number.isFinite(r.value)).map(r=>[r.date,r])).values()].sort((a,b)=>a.date.localeCompare(b.date));
}
export function parseBroadDollar(csv){
 const [header,...rows]=String(csv).replace(/^\uFEFF/,'').trim().split(/\r?\n/);
 if(header!=='observation_date,DTWEXBGS'&&header!=='DATE,DTWEXBGS')return [];
 return datedValues(rows.map(line=>{const [date,value]=line.split(',');return {date,value:value?.trim()&&Number(value)>0?Number(value):NaN};}));
}
export function parseSofr(json){
 const rates=JSON.parse(json)?.refRates;
 return datedValues((Array.isArray(rates)?rates:[]).filter(row=>row?.type==='SOFR'&&typeof row.percentRate==='number'&&Math.abs(row.percentRate)<100)
   .map(row=>({date:row.effectiveDate,value:row.percentRate})));
}

// Reference series are not forecast inputs: keep their directional weight at zero.
export function buildReferenceFactors({id,url,rows,sourceName},now) {
 if(id!=='broad-dollar'&&id!=='nyfed-sofr')return [];
 rows=rows.filter(row=>row.date<=now.slice(0,10));
 if(rows.length<2)return [];
 const last=rows.at(-1),base=rows.at(-Math.min(21,rows.length));
 const common={source:sourceName||id,url,observationDate:last.date,timePrecision:'date-only',observedAt:last.date+'T00:00:00Z',availableAt:now};
  const broad=id==='broad-dollar',series=broad?'美联储广义美元指数':'纽约联储 SOFR',interval=Math.min(20,rows.length-1);
  return [{...common,id:broad?'broadUsd':'sofr',label:series,value:last.value,
   change:broad?(last.value/base.value-1)*100:last.value-base.value,unit:broad?'%':'百分点',
   maxAgeDays:broad?10:7,signal:0,weight:0,
   detail:(broad?'贸易加权指数，不是 DXY，不替换现有美元代理。':'美国国债抵押的隔夜融资利率，不是央行政策利率。')+
     '最近 '+interval+' 个有效观测间隔的变化。仅作核对，不计入预测权重。'}];
 }
