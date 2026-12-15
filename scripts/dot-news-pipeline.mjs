import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {researchInput,validateResearch} from './research-agent.mjs';
const require=createRequire(import.meta.url),I=require('../assets/research-intelligence.js');
export const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export const model='dot',schema=1,receiptBranch='aurum-dot-receipts';
// A current Dot review is keyed to published headline and summary, not the fetched article body.
export const currentDotReviewIds=(desk,intelligence,now)=>Object.values(I.current(desk,intelligence,now).reviews).filter(r=>r.model===model).map(r=>r.id);
export function dotPendingCount(desk,intelligence,articles,now){
 const reviewed=new Set(currentDotReviewIds(desk,intelligence,now));
 // Do not exclude queued work: it is pending until a valid receipt actually imports.
 return researchInput(desk,intelligence,articles,now).pendingIds.filter(id=>!reviewed.has(id)).length;
}
const ident=/^[a-f0-9]{64}$/,shaRE=/^[a-f0-9]{40}$/;
// use public, already-published source snippets only, never imported article bodies or model credentials
export function batch(desk,input,workIds=input.workIds){
 if(!workIds?.length)return null;
 const facts=new Map(desk.facts.map(row=>[row.id,row]));
 const ids=[...new Set(workIds)].filter(id=>facts.get(id)?.kind==='event').sort();
 if(!ids.length)return null;
 const fingerprints=Object.fromEntries(ids.map(id=>[id,I.fingerprint(facts.get(id))]));
 const key=digest(fingerprints);
 const evidence=input.evidence.filter(row=>row.type!=='event'||ids.includes(row.id)).map(row=>Object.fromEntries(
   ['id','type','factorId','label','summary','source','publishedAt','knownAt','conditional','observedChange'].filter(k=>row[k]!==undefined).map(k=>[k,row[k]])
 ));
 if(ids.some(id=>!evidence.some(row=>row.id===id)))throw Error('DOT_WORK_EVIDENCE_MISSING');
 return {schema,key,ids,fingerprints,input:{asOf:input.asOf,anchor:input.anchor,inputKey:input.inputKey,evidence}};
}
export function isFresh(desk,work){
 const facts=new Map(desk.facts.map(row=>[row.id,row]));
 return work.ids.every(id=>facts.has(id)&&I.fingerprint(facts.get(id))===work.fingerprints[id]);
}
export function dispatchSignal(key,sha,runId) {
 if(!ident.test(key)||!shaRE.test(sha)||!/^\d{1,20}$/.test(runId))throw Error('DOT_INVALID_SIGNAL');
 return 'AURUM_DOT_NEWS_V1 '+key+' '+sha+' '+runId;
}
// A key identifies the news evidence, not a particular generation of the queue job.
export async function unsignaledDotJobs(jobs,comments,sent,{issueUrl,readQueue,now=Date.now()}){
 const pending=[], snapshots=new Map();
 for(const job of jobs){
  const asOf=Date.parse(job?.input?.asOf),instance=digest(job);
  if(!ident.test(job?.key)||!Number.isFinite(asOf)||asOf>now||sent.has(instance))continue;
  let covered=false;
  for(const c of comments){
   if(c?.user?.id!==41898282||c.user.login!=='github-actions[bot]'||c.user.type!=='Bot'||c.issue_url!==issueUrl||c.created_at!==c.updated_at)continue;
   const timestamp=c.created_at;
   if(typeof timestamp!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(timestamp))continue;
   const when=Date.parse(timestamp);
   // GitHub truncates comment times to seconds. A same-second marker needs the
   // exact same snapshot proof as any other marker, never a time-only match.
   if(!Number.isFinite(when)||when<Math.floor(asOf/1000)*1000||when>now)continue;
   const m=/^AURUM_DOT_NEWS_V1 ([a-f0-9]{64}) ([a-f0-9]{40}) (\d{1,20})$/.exec(c.body);
   if(!m||m[0]!==c.body||m[1]!==job.key)continue;
   const sha=m[2];
   if(!snapshots.has(sha))snapshots.set(sha,await readQueue(sha));
   const queue=snapshots.get(sha);
   const hits=queue?.schema===schema&&Array.isArray(queue.jobs)?queue.jobs.filter(w=>w?.key===job.key):[];
   if(hits.length===1&&digest(hits[0])===instance){sent.add(instance);covered=true;break;}
  }
  if(!covered)pending.push(job);
 }
 return pending;
}
export function accept(desk,work,receipt,now=Date.now()) {
 if(!ident.test(work.key)||receipt?.schema!==schema||receipt?.key!==work.key||!shaRE.test(receipt.sourceSha)||receipt?.provider!==model||receipt.workDigest!==digest(work))throw Error('DOT_INVALID_RECEIPT');
 if(!isFresh(desk,work))throw Error('DOT_EVIDENCE_DRIFT');
 // No unrequested content, no duplicate/surplus reviews, no partial acknowledgement.
 if(!Array.isArray(receipt.output?.newsReviews))throw Error('DOT_INVALID_RECEIPT');
 const claimed=receipt.output.newsReviews.map(x=>x?.id).sort();
 if(JSON.stringify(claimed)!==JSON.stringify(work.ids))throw Error('DOT_INCOMPLETE_RECEIPT');
 const current=new Map(desk.facts.map(row=>[row.id,row]));
 // Optional snapshot factors can expire while the job is queued. Never substitute
 // current data for pinned evidence; the validator rejects any row citing a removed ID.
 const evidence=work.input.evidence.filter(row=>row.type==='event'||current.has(row.id));
 const result=validateResearch(receipt.output,{...work.input,evidence},desk,now,model);
 if(Object.keys(result.reviews).sort().join('|')!==work.ids.join('|')||
    Object.values(result.reviews).some(r=>!r.factor))throw Error('DOT_INCOMPLETE_RECEIPT');
 // Validate all referenced fields against the snapshot and current fact fingerprints.
 const byId=new Map(work.input.evidence.map(row=>[row.id,row]));
 const refsMatch=id=>{
  const row=current.get(id),old=byId.get(id);
  if(!row||!old)return false;
  // Numeric input must still describe the same observed direction, independent of snapshot time.
  if(old.type!=='event'){
   const raw=work.input.evidenceByFingerprint?.[id];
   if(raw&&I.fingerprint(row)!==raw)return false;
   if(!raw)return false;
  }
  return true;
 };
 const interpretations=result.interpretations.filter(x=>x.evidenceIds.every(refsMatch));
 const questions=result.questions.filter(x=>x.evidenceIds.every(refsMatch));
 const headline=interpretations.length?result.headline:'新增新闻已核对，综合解读待确认';
 const narration=interpretations.length&&questions.length&&work.input.anchor===desk.price.origin
  ?{headline,interpretations,questions,status:result.warnings.length?'partial':'ready',inputKey:desk.inputKey,anchor:desk.price.origin,
    protocol:I.version,provider:model,model,returnedModel:model,generatedAt:new Date(now).toISOString(),inputAsOf:work.input.asOf,
    basis:Object.fromEntries([...new Set([...interpretations,...questions].flatMap(x=>x.evidenceIds))].map(id=>[id,I.fingerprint(current.get(id))])),
    warnings:result.warnings,reviewedCount:work.ids.length,submittedCount:work.ids.length,toolsRegistered:0,hypotheses:[],usage:{input:0,output:0}}
  :null;
 return {reviews:result.reviews,narration};
}
export function addFactFingerprints(work,desk) {
 if(!work)return work;
 const ids=new Set(work.input.evidence.map(x=>x.id));
 work.input.evidenceByFingerprint=Object.fromEntries(desk.facts.filter(f=>ids.has(f.id)).map(f=>[f.id,I.fingerprint(f)]));
 return work;
}
