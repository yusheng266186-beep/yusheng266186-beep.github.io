import test from 'node:test';
import assert from 'node:assert/strict';
import {centralBankFeeds,centralBankReceipt,fetchCentralBankFeed} from '../scripts/central-bank-feeds.mjs';
import {mergeSnapshots} from '../scripts/research-utils.mjs';
import {buildReferenceFactors,parseBroadDollar,parseSofr} from '../scripts/reference-rates.mjs';
import Analysis from '../assets/analysis-engine.js';
import Evidence from '../assets/evidence.js';
import {readFile} from 'node:fs/promises';

const now='2026-12-01T12:00:00Z', at=Date.parse(now);
const release=(title,link,date,tag='pubDate')=>`<item><title>${title}</title><link>${link}</link><${tag}>${date}</${tag}></item>`;

test('official RSS and RDF distinguish publication dates from collection time and validate host',async()=>{
 const [boj,boc,rba]=centralBankFeeds;
 const html='<rss>'+release('Monetary Policy update','http://www.boj.or.jp/official#top','Mon, 30 Nov 2026 10:05:00 +0900')
   +release('Inflation note','https://elsewhere.test/fake','Mon, 30 Nov 2026 11:05:00 +0900')
   +release('Inflation draft','https://www.boj.or.jp/future','Mon, 21 Dec 2026 11:05:00 +0900')
   +release('Undated Monetary Policy draft','https://www.boj.or.jp/draft','2026-11-30')
   +release('Staff sports day','https://www.boj.or.jp/irrelevant','Mon, 30 Nov 2026 11:00:00 +0900')+'</rss>';
 const result=centralBankReceipt(html,boj,at);
 assert.equal(result.parsedCount,2);
 assert.deepEqual(result.items.map(item=>[item.url,item.publishedAt,item.impact]),[['https://www.boj.or.jp/official','2026-11-30T01:05:00.000Z','neutral']]);
 const older=centralBankReceipt(release('Policy rate statement','https://www.bankofcanada.ca/news','2026-01-01T10:00:00+00:00','dc:date'),boc,at);
 assert.equal(older.stale,true);
 const retrieved=await fetchCentralBankFeed(rba,async(url,opts)=>{
   assert.equal(url,rba.url);assert.equal(opts.retries,1);
   return release('Statement on Monetary Policy','https://www.rba.gov.au/publications/smp/','2026-11-03T14:30+11:00','dc:date');
 });
 assert.equal(retrieved.items[0].publishedAt,'2026-11-03T03:30:00.000Z');
 assert.throws(()=>centralBankReceipt('<html>error</html>',rba,at),/no valid dated originals/);
});

test('data parsers keep genuine dated observations, ignore invalid numbers, and archive neutral reference measurements',async()=>{
 const broad=parseBroadDollar('observation_date,DTWEXBGS\n2026-11-26,\n2026-11-27,125\n2026-11-25,124\n2026-11-31,999\n2026-12-22,990');
 assert.deepEqual(broad.map(row=>row.date),['2026-11-25','2026-11-27','2026-12-22']);
 assert.deepEqual(parseBroadDollar('observation_date,DXY\n2026-11-30,110'),[]);
 const rates=parseSofr(JSON.stringify({refRates:[
  {type:'SOFR',effectiveDate:'2026-11-27',percentRate:3.98},
  {type:'BGCR',effectiveDate:'2026-11-28',percentRate:3.9},
  {type:'SOFR',effectiveDate:'2026-11-26',percentRate:null},
  {type:'SOFR',effectiveDate:'2026-11-25',percentRate:3.95}]}));
 assert.equal(rates.length,2);
 const factors=[...buildReferenceFactors({id:'broad-dollar',url:'https://example.test/dollar',rows:broad},now),
   ...buildReferenceFactors({id:'nyfed-sofr',url:'https://example.test/sofr',rows:rates},now)];
 assert.deepEqual(factors.map(f=>[f.id,f.observationDate,f.weight,f.signal,f.availableAt]),
   [['broadUsd','2026-11-27',0,0,now],['sofr','2026-11-27',0,0,now]]);
 const research=mergeSnapshots({},factors,[],now);
 const fixture=JSON.parse(await readFile('tests/fixtures/analysis-input.json','utf8'));
 const desk=Analysis.build({history:fixture.history,research},at);
 assert.deepEqual(desk.factors.filter(f=>['broadUsd','sofr'].includes(f.factorId)).map(f=>[f.factorId,f.unit,f.changeUnit,f.direction,f.monitorOnly]),
   [['broadUsd','指数点','%',0,true],['sofr','%','百分点',0,true]]);
 const context=Evidence.context({snapshots:research.snapshots},at);
 assert.ok(!context.drivers.some(f=>['broadUsd','sofr'].includes(f.id)));
});

test('RBA Media Releases admits only authentic published monetary policy decisions',()=>{
 const decision=centralBankFeeds.find(s=>s.id==='rba-decision');
 const released='2026-12-08T14:30+11:00', original='https://www.rba.gov.au/media-releases/2026/mr-26-32.html';
 const xml='<rdf:RDF>'+release('Statement by the Monetary Policy Board: Monetary Policy Decision',original,released,'dc:date')
   +release('Inflation research forum','https://www.rba.gov.au/media-releases/2026/mr-26-33.html',released,'dc:date')
   +release('Monetary Policy Decision','https://www.rba.gov.au/other/announcement.html',released,'dc:date')
   +release('Monetary Policy Decision','https://www.rba.gov.au/media-releases/2026/mr-26-34.html','2026-12-09T14:30+11:00','dc:date')+'</rdf:RDF>';
 const result=centralBankReceipt(xml,decision,Date.parse('2026-12-08T03:31:00Z'));
 assert.equal(result.parsedCount,3);
 assert.deepEqual(result.items.map(({url,publishedAt})=>[url,publishedAt]),[[original,'2026-12-08T03:30:00.000Z']]);
 assert.equal(result.stale,false);
});

test('Bank of England official News admits rate decisions, not schedules or placeholders',()=>{
 const boe=centralBankFeeds.find(s=>s.id==='boe-decision');
 const main='https://www.bankofengland.co.uk', path='/monetary-policy-summary-and-minutes/2026/';
 const nov=main+path+'november-2026', dec=main+path+'december-2026';
 const xml='<rss><channel>'
  +release('Bank rate increased to 4% - November 2026 Monetary Policy Summary and Minutes',nov,'Thu, 05 Nov 2026 12:00:00 Z')
  +release('Bank rate maintained at 3.75% - September 2026 Monetary Policy Summary and Minutes',main+path+'september-2026','Thu, 17 Sep 2026 12:00:00 +0100')
  +release('December Monetary Policy Summary and minutes (to be published at 12pm)',dec,'Thu, 17 Dec 2026 12:00:00 Z')
  +release('Bank rate held at 4% - December Monetary Policy Summary and Minutes',dec,'Thu, 17 Dec 2026 12:00:00 Z')
  +release('Bank rate maintained at 4% - Monetary Policy Summary and Minutes',main+'/news/interest-rates','Mon, 07 Dec 2026 12:00:00 Z')
  +release('Bank rate maintained at 4% - Monetary Policy Summary and Minutes','https://unofficial.invalid'+path+'november-2026','Mon, 07 Dec 2026 12:00:00 Z')
  +'</channel></rss>';
 const before=centralBankReceipt(xml,boe,Date.parse('2026-12-17T11:59:59Z'));
 assert.deepEqual(before.items.map(({url,publishedAt})=>[url,publishedAt]),[
  [nov,'2026-11-05T12:00:00.000Z'],[main+path+'september-2026','2026-09-17T11:00:00.000Z']
 ]);
 const after=centralBankReceipt(xml,boe,Date.parse('2026-12-17T12:00:01Z'));
 assert.equal(after.items[0].url,dec);
 assert.match(after.items[0].title,/held at 4%/);
});
