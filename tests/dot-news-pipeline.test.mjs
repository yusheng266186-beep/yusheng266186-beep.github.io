import {researchInput} from '../scripts/research-agent.mjs';
import {createRequire} from 'node:module';
import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {batch,accept,addFactFingerprints,dispatchSignal,digest,dotPendingCount} from '../scripts/dot-news-pipeline.mjs';
const desk=JSON.parse(readFileSync(new URL('../data/analysis-desk.json',import.meta.url)));
const e=desk.events[0],p=desk.facts.find(row=>row.kind==='price');
const input={asOf:desk.generatedAt,anchor:desk.price.origin,inputKey:desk.inputKey,workIds:[e.id],evidence:[{id:e.id,type:'event',label:e.label,summary:e.summary,articleExcerpt:'private text not forwarded'},{id:p.id,type:'price',label:p.label}]};
const w=addFactFingerprints(batch(desk,input),desk);
const q=e.label.slice(0,32);
const out={headline:'来源待核实',interpretations:[{text:'来源仍须核实',evidenceIds:[e.id]}],questions:[{text:'是否有独立确认？',evidenceIds:[p.id]}],newsReviews:[{id:e.id,relevance:'uncertain',status:'background',dimension:'other',effect:'unclear',quote:q,reason:'原文提供背景。',factor:{dimension:'none',effect:'unclear',intensity:'weak',novelty:'unknown',duration:'impulse',quote:q,mechanism:'没有可核实的传导。'}}],relations:[],hypotheses:[],followUps:[]};
const receipt={schema:1,provider:'dot',key:w.key,sourceSha:'a'.repeat(40),workDigest:digest(w),output:out};
test('deterministic, event-only key, and no article excerpts',()=>{
 assert.equal(batch(desk,{...input,asOf:'later'}).key,w.key);
 assert.ok(!JSON.stringify(w).includes('private text'));
 assert.match(dispatchSignal(w.key,receipt.sourceSha,'123'),/^AURUM_DOT_NEWS_V1 [a-f0-9]{64} [a-f0-9]{40} 123$/);
 assert.equal(batch(desk,{...input,workIds:[]}),null);
});
test('validated result accepted, stale work and partial coverage rejected',()=>{
 assert.equal(accept(desk,w,receipt).narration.provider,'dot');
 assert.throws(()=>accept(desk,w,{...receipt,output:{...out,newsReviews:[]}}),/INCOMPLETE/);
 const changed={...desk,facts:desk.facts.map(f=>f.id===e.id?{...f,summary:'newer'}:f)};
 assert.throws(()=>accept(changed,w,receipt),/DRIFT/);
 const shifted={...desk,facts:desk.facts.map(f=>f.id===p.id?{...f,value:(f.value??0)+1}:f)};
 assert.equal(accept(shifted,w,receipt).narration,null);
});

test('Dot pending count ignores body-only updates, but counts revisions and unreviewed queued items',()=>{
 const I=createRequire(import.meta.url)('../assets/research-intelligence.js');
 const t=Date.parse(desk.generatedAt);
 const accepted=accept(desk,w,receipt,t);
 const previous={version:I.version,reviews:accepted.reviews};
 const single={...desk,events:[e]};
 const latestArticle={key:I.articleKey(e),status:'ok',capturedAt:desk.generatedAt,excerpt:'The publisher refreshed the full article.'};
 assert.equal(researchInput(single,previous,[latestArticle],t).backlog,1);
 assert.equal(dotPendingCount(single,previous,[latestArticle],t),0);
 const revised={...single,events:[{...e,summary:e.summary+' Updated headline evidence.'}]};
 assert.equal(dotPendingCount(revised,previous,[],t),1);
 const inFlight=researchInput(revised,previous,[],t,{excludeIds:[e.id]});
 assert.equal(inFlight.backlog,1);
 assert.deepEqual(inFlight.workIds,[]);
});

test('missing optional snapshot evidence does not block an event-only Dot review',()=>{
 const current={...desk,facts:desk.facts.filter(f=>f.id!==p.id)};
 const output={...out,questions:[{text:'是否有其他来源核实这条报道？',evidenceIds:[e.id]}]};
 const result=accept(current,w,{...receipt,output});
 assert.ok(result.reviews[e.id]);
 assert.equal(result.narration.provider,'dot');
 assert.deepEqual(Object.keys(result.narration.basis),[e.id]);
});

test('missing evidence actually cited by a Dot review cannot be published',()=>{
 const current={...desk,facts:desk.facts.filter(f=>f.id!==p.id)};
 assert.throws(()=>accept(current,w,receipt),{message:'MODEL_INSUFFICIENT_GROUNDED_ITEMS'});
});

test('a mixed reference loses the whole item, not just its expired evidence ID',()=>{
 const current={...desk,facts:desk.facts.filter(f=>f.id!==p.id)};
 const valid={text:'是否有其他来源核实这条报道？',evidenceIds:[e.id]};
 const invalid={text:'是否应当结合这项背景再核对？',evidenceIds:[e.id,p.id]};
 const output={...out,questions:[invalid,valid]};
 const result=accept(current,w,{...receipt,output});
 assert.deepEqual(result.narration.questions,[valid]);
 assert.ok(result.narration.warnings.length);
});
