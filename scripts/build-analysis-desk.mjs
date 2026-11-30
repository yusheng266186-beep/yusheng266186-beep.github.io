import {readFile,writeFile,rename} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {decision,RESEARCH_POLICY} from './research-policy.mjs';
import {drainResearchQueue} from './research-queue.mjs';
import {VERSION,generateResearch,updateCases,researchInput,readResearchConfig} from './research-agent.mjs';
import {buildSnapshot} from './news-factor-pipeline.mjs';
import {addFactFingerprints,batch,isFresh,accept} from './dot-news-pipeline.mjs';
import {bindLiveResearch} from './live-model-route.mjs';
import {enrichArticles} from './article-evidence.mjs';
const require=createRequire(import.meta.url),Analysis=require('../assets/analysis-engine.js'),Intelligence=require('../assets/research-intelligence.js'),json=async file=>{try{return JSON.parse(await readFile(file,'utf8'));}catch{return null;}},save=async(file,data)=>{await writeFile(file+'.tmp',JSON.stringify(data,null,2)+'\n');await rename(file+'.tmp',file);};
const endpoint=process.env.AURUM_MODEL_ENDPOINT,token=process.env.AURUM_MODEL_RUNNER_KEY;
const backend=endpoint&&token?{url:endpoint,token}:null;
const legacyKey=process.env.GITHUB_ACTIONS!=='true'?process.env.AURUM_CODEBUDDY_API_KEY:null;
const dotMode=process.env.AURUM_DOT_MODE, dotActive=dotMode==='production', dotEnabled=dotActive||dotMode==='shadow';
const liveRoute=JSON.parse(process.env.AURUM_LIVE_ROUTE||'null'), paused=liveRoute?.status==='unavailable';
const external=liveRoute?.status==='verified'&&liveRoute.provider!=='dot';
const configured=liveRoute?external&&!!backend:!!(backend||legacyKey)&&!dotActive;
const [history,news,research,publication,previous,oldUsage]=await Promise.all(['data/market-history.json','data/news.json','data/research-factors.json','data/forecast-publication.json','data/analysis-desk.json','data/analysis-ai-usage.json'].map(json));
// Retain complete recent days so uncapped daily usage remains accurate beyond 150 attempts.
const since=new Date(Date.now()+8*3600000-7*86400000).toISOString().slice(0,10),usage={schema:1,attempts:(Array.isArray(oldUsage?.attempts)?oldUsage.attempts:[]).filter(a=>a.day>=since)};
let now=Date.now(),desk=Analysis.build({history,news,research,publication},now);
const old=previous?.intelligence?.version===VERSION?previous.intelligence:{version:VERSION,reviews:{},relations:[],followUps:[],cases:previous?.intelligence?.cases||[],articles:previous?.intelligence?.articles||[]};
const articles=desk.ready?await enrichArticles(desk,old,{now,captureNow:Date.now}):old.articles||[];
now=Date.now();desk=Analysis.build({history,news,research,publication},now);
const view=Intelligence.current(desk,old,now),work=desk.ready?researchInput(desk,old,articles,now):null;
const backlogFile=!liveRoute||external?process.env.AURUM_BACKLOG_STATE:null;
let bulk=backlogFile?await json(backlogFile):null;
if(configured&&!dotActive&&backlogFile&&!bulk&&work&&backend){
 const configuration=await readResearchConfig(backend);
 if(liveRoute&&configuration.revision!==liveRoute.revision)throw Error('MODEL_REVISION_CONFLICT');
 bulk={runId:process.env.GITHUB_RUN_ID,startedAt:new Date(now).toISOString(),targetIds:work.pendingIds,configuration,
  batchSize:RESEARCH_POLICY.newItemsPerCall,failures:0,attempts:0,status:'running'};
 await save(backlogFile,bulk);
}
const bulkOptions=()=>bulk?{targetIds:bulk.targetIds,batchSize:bulk.batchSize}:{};
const routeMatches=!liveRoute?true:liveRoute.provider==='dot'
 ?previous?.narration?.provider==='dot'&&previous?.narration?.model==='dot'&&
   (liveRoute.revision===null||previous.narration.configRevision===liveRoute.revision)
 :previous?.narration?.provider===liveRoute.provider&&previous.narration.configRevision===liveRoute.revision;
const compatible=routeMatches&&desk.ready&&Intelligence.compatible(desk,previous?.narration)&&previous?.narration?.protocol===VERSION&&['ready','partial'].includes(previous.narration.status);
const selection=decision({desk,previous:compatible?{narration:{...previous.narration,inputKey:desk.inputKey}}:null,usage,now,configured,backlog:work?.backlog||0,force:process.argv.includes('--refresh-ai')});
const bulkPending=bulk&&work?researchInput(desk,old,articles,now,bulkOptions()).backlog:0;
const shouldCall=backlogFile?Boolean(bulk&&bulkPending&&configured&&bulk.status!=='blocked'):selection.call;
desk.narration=compatible?previous.narration:{status:'structured',inputKey:desk.inputKey,reason:selection.reason||'模型正在补齐本轮证据；最新结构化研究继续更新'};
let intelligence={...old,version:VERSION,model:old.model||null,articles,reviews:view.reviews,relations:view.relations},activeAttempt;
if(dotEnabled&&desk.ready&&(!backlogFile||dotActive)){
 const qfile='data/dot-news-queue.json',q=await json(qfile);
 const raw=Array.isArray(q?.jobs)?q.jobs:[];
 const queue=raw.filter(w=>w?.schema===1&&Array.isArray(w.ids)&&w.fingerprints&&Date.parse(w.input?.asOf)>now-2*60*60*1000&&isFresh(desk,w)).slice(0,12);
 const keep=[],accepted=Array.isArray(q?.accepted)?q.accepted.slice(-48):[];
 for(const w of queue){
  if(!dotActive&&accepted.some(a=>a.key===w.key&&a.mode==='shadow')){keep.push(w);continue;}
  const local=process.env.AURUM_DOT_RECEIPTS_DIR;
  const received=local&&/^[a-f0-9]{64}$/.test(w.key)?await json(local+'/'+w.key+'.json'):null;
  if(!received){keep.push(w);continue;}
  try{
   const result=accept(desk,w,received,now);
   if(dotActive){
    intelligence={...intelligence,model:'dot',reviews:{...intelligence.reviews,...result.reviews},
      lastRun:{at:new Date(now).toISOString(),submitted:w.ids.length,accepted:w.ids.length,warnings:[],usage:{input:0,output:0}}};
    if(result.narration)desk.narration={...result.narration,...(liveRoute?.revision!=null?{configRevision:liveRoute.revision}:{})};
   }
   const ack={key:w.key,mode:dotMode,accepted:w.ids.length,narration:!!result.narration,at:new Date(now).toISOString(),sourceSha:received.sourceSha};
   accepted.push(ack);
   if(!dotActive)keep.push(w);
   console.log(JSON.stringify({dotReceipt:w.key,...ack}));
  }catch(error){
   keep.push(w);
   console.error('Dot receipt rejected: '+(/^DOT_[A-Z_]+$/.test(error.message)?error.message:'VALIDATION'));
  }
 }
 const queued=keep.flatMap(w=>w.ids);
 // Dot reviews the public headline and summary. A fetched article body alone does not invalidate that review.
 // The existing event fingerprint still changes when the public evidence itself is revised.
 const reviewedByDot=Object.values(Intelligence.current(desk,intelligence,now).reviews).filter(r=>r.model==='dot').map(r=>r.id);
 const source=researchInput(desk,intelligence,articles,now,{excludeIds:[...queued,...reviewedByDot]});
 const selected=addFactFingerprints(batch(desk,source),desk);
 if(selected&&keep.length<12&&!keep.some(w=>w.key===selected.key))keep.push(selected);
 if(keep.length||raw.length)await save(qfile,{schema:1,jobs:keep,accepted:accepted.slice(-48)});
}
async function checkpoint(queue){
 const time=Date.now();
 if(desk.ready)intelligence.cases=updateCases(intelligence.cases,desk,null,history,time);
 intelligence.stats=Intelligence.current(desk,intelligence,time).stats;intelligence.factorSnapshot=buildSnapshot(desk,intelligence,time);desk.intelligence=intelligence;
 const pending=desk.ready?researchInput(desk,intelligence,articles,time).backlog:0,next=decision({desk,previous:Intelligence.compatible(desk,desk.narration)?{narration:{...desk.narration,inputKey:desk.inputKey}}:null,usage,now:time,configured,backlog:pending});
 let progress=previous?.aiPolicy?.lastBulkReview;
 if(bulk&&desk.ready){
  const currentIds=new Set(desk.events.map(event=>event.id)),retired=bulk.targetIds.filter(id=>!currentIds.has(id)).length;
  const remaining=researchInput(desk,intelligence,articles,time,bulkOptions()).backlog;
  const lastRound=process.env.AURUM_UPDATE_ROUND===process.env.AURUM_UPDATE_ROUNDS&&process.env.AURUM_UPDATE_ROUND;
  const exhausted=lastRound&&!['processing','not-required'].includes(queue.stopReason);
  const status=remaining===0?(retired?'partial':'completed'):bulk.status==='blocked'?'blocked':exhausted?'incomplete':'running';
  progress={runId:bulk.runId,startedAt:bulk.startedAt,updatedAt:new Date(time).toISOString(),status,
   total:bulk.targetIds.length,reviewed:bulk.targetIds.length-retired-remaining,remaining,retired,attempts:bulk.attempts,
   configuration:bulk.configuration,...(bulk.lastError?{lastError:bulk.lastError}:{})};
 }
 desk.aiPolicy={...RESEARCH_POLICY,model:intelligence.model,toolsRegistered:0,usedToday:usage.attempts.filter(a=>a.day===next.day).length,pendingItems:pending,activeIntervalMinutes:next.intervalMinutes,nextEligibleAt:next.nextEligibleAt,schedulingReason:next.reason,queue,...(progress?{lastBulkReview:progress}:{}),
  ...(liveRoute?{liveRoute}:{}),continueImmediately:!!(bulk&&progress?.remaining&&queue.callsMade&&queue.stopReason!=='provider-error'&&progress.status==='running'),mode:paused?'控制服务未确认，暂停新研判；继续更新行情和新闻':dotActive?'公开新闻入库后提交 Dot 审阅，校验通过后随数据更新发布':'每半小时最多研判一次；新增消息留存至下一窗口，复用已核对内容'};
 await save('data/analysis-desk.json',desk);
}
await checkpoint({callsMade:0,attemptedItems:0,completedItems:0,stopReason:'not-required'});
if(shouldCall&&!dotActive){
 const suppliedDeadline=Date.parse(process.env.AURUM_ANALYSIS_DEADLINE||''),deadline=Number.isFinite(suppliedDeadline)?suppliedDeadline:Date.now()+300000;
 const queue=await drainResearchQueue({deadline,maxCalls:bulk?6:RESEARCH_POLICY.maxCallsPerCycle,requestReserveMs:backend?275000:115000,
  buildInput:(excludeIds,time)=>researchInput(desk,intelligence,articles,time,{excludeIds,...bulkOptions()}),
  run:async input=>{
   const time=Date.now(),day=new Date(time+8*3600000).toISOString().slice(0,10);
   activeAttempt={day,startedAt:new Date(time).toISOString(),inputKey:desk.inputKey,protocol:VERSION,model:backend?null:Intelligence.MODEL,status:'dispatched',queuedItems:input.workIds.length,...(bulk?{bulkRunId:bulk.runId}:{})};usage.attempts.push(activeAttempt);await save('data/analysis-ai-usage.json',usage);
   if(bulk){bulk.attempts++;await save(backlogFile,bulk);}
   return generateResearch(desk,{backend,expectedRevision:liveRoute?.revision??bulk?.configuration.revision,fetchImpl:external?bindLiveResearch(liveRoute,!!bulk):undefined,key:legacyKey,previous:intelligence,articles,now:time,input});
  },
  onResult:async(result,input,queue)=>{
   const {reviews,relations,followUps,...narration}=result;
   desk.narration=narration;intelligence={...intelligence,model:result.model,reviews:{...intelligence.reviews,...reviews},relations:[...relations,...intelligence.relations].filter((r,i,a)=>a.findIndex(x=>x.type===r.type&&[...x.evidenceIds].sort().join('|')===[...r.evidenceIds].sort().join('|'))===i).slice(0,120),followUps:[...followUps,...(intelligence.followUps||[])].filter((r,i,a)=>a.findIndex(x=>x.id===r.id)===i).slice(0,24),lastRun:{at:result.generatedAt,submitted:result.submittedCount,accepted:result.reviewedCount,warnings:result.warnings,usage:result.usage}};
   intelligence.cases=updateCases(intelligence.cases,desk,narration,history,Date.now());Object.assign(activeAttempt,{status:result.status,model:result.model,provider:result.provider,reasoningEffort:result.reasoningEffort,configRevision:result.configRevision,completedAt:new Date().toISOString(),usage:result.usage,reviewed:result.reviewedCount,hypotheses:result.hypotheses.length});
   if(bulk){bulk.failures=0;delete bulk.lastError;await save(backlogFile,bulk);}
   await save('data/analysis-ai-usage.json',usage);await checkpoint(queue);
  },
  onError:async error=>{
   Object.assign(activeAttempt,{status:'failed',completedAt:new Date().toISOString(),error:/^[A-Z_0-9]+$/.test(error.message)?error.message:error.name==='TimeoutError'?'MODEL_TIMEOUT':'MODEL_CONTENT_ERROR'});if(error.detail)activeAttempt.detail=error.detail;if(error.usage)activeAttempt.usage=error.usage;
   if(bulk){
    bulk.lastError=activeAttempt.error;
    bulk.failures++;
    if(/MODEL_(?:AUTH_FAILED|RATE_LIMIT|REVISION_CONFLICT|NOT_CONFIGURED)|MODEL_HTTP_(?:401|403|429)/.test(bulk.lastError)||bulk.failures>=4){
     bulk.status='blocked';
    }else if(/CONTENT|COVERAGE|RELEVANT|TIMEOUT|INCOMPLETE|CANCELLED/.test(bulk.lastError)){
     bulk.batchSize=Math.max(2,Math.floor(bulk.batchSize/2));
    }
    await save(backlogFile,bulk);
   }
   if(!['ready','partial'].includes(desk.narration?.status)||!Intelligence.compatible(desk,desk.narration))desk.narration={status:'structured',inputKey:desk.inputKey,reason:'本轮模型审阅暂不可用；价格、采集与已有有效审阅继续更新',lastAttempt:activeAttempt.completedAt,error:activeAttempt.error};
   intelligence.lastFailure={at:activeAttempt.completedAt,error:activeAttempt.error};await save('data/analysis-ai-usage.json',usage);
  }
 });
 await checkpoint(queue);
}
console.log(JSON.stringify({ready:desk.ready,origin:desk.price?.origin,evidence:desk.facts.length,inputKey:desk.inputKey,narration:desk.narration.status,callsMade:desk.aiPolicy.queue.callsMade,usedToday:desk.aiPolicy.usedToday,pending:desk.aiPolicy.pendingItems,queue:desk.aiPolicy.queue,intelligence:intelligence.stats,articles:articles.filter(a=>a.status==='ok').length,cases:intelligence.cases.length}));
