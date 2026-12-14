import {readFile,writeFile,readdir,appendFile,mkdtemp,rm} from 'node:fs/promises';
import {execFile,spawn} from 'node:child_process';import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runUpdateWindow,dataPaths} from './update-service.mjs';
import {actionsApi,dispatchWorkflow} from './actions-api.mjs';
import {dispatchSignal,digest as dotJobDigest,unsignaledDotJobs} from './dot-news-pipeline.mjs';
import {readLiveRoute} from './live-model-route.mjs';
import {buildHealth} from './pipeline-utils.mjs';
if(process.env.GITHUB_ACTIONS!=='true')throw Error('Service only runs in its disposable GitHub Actions checkout');
const run=promisify(execFile),sleep=ms=>new Promise(r=>setTimeout(r,ms));
const git=async(...args)=>(await run('git',args,{maxBuffer:4e6,timeout:90000})).stdout.trim();
const bot=['-c','user.name=github-actions[bot]','-c','user.email=41898282+github-actions[bot]@users.noreply.github.com'];
// Reload workflow secrets when the active invocation predates the model backend.
const digest=async()=>createHash('sha256').update(await readFile('scripts/run-update-service.mjs')).update(await readFile('.github/workflows/refresh-research.yml')).digest('hex');
const channel=process.env.AURUM_DOT_SIGNAL_PR;
const sent=new Set();
const original=await digest(),startedAt=new Date().toISOString(),bulk=process.env.AURUM_REVIEW_BACKLOG==='true';
const rounds=bulk?30:Number(process.env.UPDATE_ROUNDS||8);
const backlogFile=bulk?join(process.env.RUNNER_TEMP,'aurum-backlog-'+process.env.GITHUB_RUN_ID+'.json'):'';
const json=async p=>{try{return JSON.parse(await readFile(p,'utf8'));}catch{return {};}};
async function collect(env){
 await new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,['scripts/refresh-research.mjs',...(env.FORCE_HISTORY==='true'?['--force-history']:[])],{stdio:'inherit',env,detached:true});
  let expired=false,hard;const timer=setTimeout(()=>{expired=true;try{process.kill(-child.pid,'SIGTERM');}catch{}hard=setTimeout(()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}},5000);},360000);
  child.on('error',error=>{clearTimeout(timer);clearTimeout(hard);reject(error);});
  child.on('close',code=>{clearTimeout(timer);clearTimeout(hard);code===0&&!expired?resolve():reject(Error(expired?'Collection exceeded six-minute budget':'Collection process failed: '+code));});
 });
}
async function publish(paths){
 await git('add','--',...paths);
 if(!await git('diff','--cached','--name-only'))return false;
 await git(...bot,'commit','-m','chore: refresh AURUM inputs and source health');
 for(let attempt=0;attempt<3;attempt++){
  try{await git('push','origin','HEAD:main');return true;}
  catch(error){if(attempt===2)throw error;try{await git(...bot,'pull','--rebase','origin','main');}catch{try{await git('rebase','--abort');}catch{}throw Error('Concurrent data edit; leaving remote data intact and restarting from main');}}
 }
}
const results=await runUpdateWindow({rounds,maxRounds:bulk?30:8,continueService:process.env.CONTINUE_SERVICE!=='false',sleep,
 handoff:async()=>{await dispatchWorkflow('refresh-research.yml');console.log('Successor update window requested.');},
 cycle:async({round,nextAttemptAt})=>{
  await git('fetch','origin','main');await git('merge','--ff-only','origin/main');
  if(await digest()!==original)return {restart:true};
  const paths=dataPaths(await readdir('data')),backup=new Map(await Promise.all(paths.map(async p=>[p,await readFile(p)])));
  const env={...process.env,AURUM_BACKLOG_STATE:backlogFile,AURUM_SOURCE_SHA:await git('rev-parse','HEAD'),AURUM_UPDATE_STARTED_AT:startedAt,AURUM_UPDATE_ROUND:String(round),AURUM_UPDATE_ROUNDS:String(rounds),AURUM_NEXT_ATTEMPT_AT:nextAttemptAt};
  const previous=await json('data/analysis-desk.json');
  const liveRoute=await readLiveRoute({url:env.AURUM_MODEL_ENDPOINT,token:env.AURUM_MODEL_RUNNER_KEY,prior:previous.aiPolicy?.liveRoute});
  const dotMode=liveRoute.status==='unavailable'?'paused':liveRoute.provider==='dot'?'production':'external';
  const dotEnabled=dotMode==='production';
  env.AURUM_DOT_MODE=dotMode;
  env.AURUM_LIVE_ROUTE=JSON.stringify(liveRoute);
  if(round>1)for(const key of ['FORCE_HISTORY','FORCE_COMPONENTS','FORCE_ANALYSIS_AI'])env[key]='false';
  let failure=null;
  let receipts;
  if(dotEnabled){
   receipts=await mkdtemp(join(process.env.RUNNER_TEMP||tmpdir(),'aurum-dot-'));
   env.AURUM_DOT_RECEIPTS_DIR=receipts;
   const q=await json('data/dot-news-queue.json');
   const list=(Array.isArray(q.jobs)?q.jobs:[]).filter(w=>/^[a-f0-9]{64}$/.test(w?.key||'')&&!(dotMode==='shadow'&&q.accepted?.some?.(a=>a.key===w.key&&a.mode==='shadow'))).slice(0,12);
   await Promise.all(list.map(async w=>{
    try{
     const data=await actionsApi('contents/receipts/'+w.key+'.json?ref=aurum-dot-receipts');
     if(data.type!=='file'||data.encoding!=='base64'||!Number.isSafeInteger(data.size)||data.size<2||data.size>120000)throw Error('Unexpected receipt byte count');
     const bytes=Buffer.from(data.content,'base64');
     if(bytes.length!==data.size)throw Error('Receipt size differs');
     await writeFile(join(receipts,w.key+'.json'),bytes);
     console.log(JSON.stringify({dotReceiptRead:w.key,bytes:bytes.length,mode:dotMode}));
    }catch(error){
     if(!/HTTP 404$/.test(error.message))console.warn('::warning::Dot receipt read failed ('+w.key.slice(0,12)+'); collection continues.');
    }
   }));
  }
  try{await collect(env);}catch(error){
   failure=error;
   for(const [p,bytes] of backup)if(p.endsWith('.json')){try{JSON.parse(await readFile(p,'utf8'));}catch{await writeFile(p,bytes);}}
   const old=JSON.parse(backup.get('data/pipeline-health.json').toString()),h=await json('data/pipeline-health.json');
   const [news,research,history,market]=await Promise.all(['news','research-factors','market-history','market-snapshot'].map(x=>json('data/'+x+'.json')));
   const health=buildHealth(old,[...Object.values(h.stages||{}),{key:'runner',status:'failed',checkedAt:new Date().toISOString(),error:error.message}],new Date().toISOString(),{news,research,history,market,runUrl:'https://github.com/'+process.env.GITHUB_REPOSITORY+'/actions/runs/'+process.env.GITHUB_RUN_ID});
   await writeFile('data/pipeline-health.json',JSON.stringify(health,null,2)+'\n');await run(process.execPath,['scripts/build-embedded-data.mjs']);
  }
  // The public bundle must describe the same receipt as its companion JSON.
  const h=await json('data/pipeline-health.json'),bundle=await json('data/research-bundle.json'),snapshot=await json('data/site-snapshot.json'),analysis=await json('data/analysis-desk.json');
  if(!h.generatedAt||bundle.health?.generatedAt!==h.generatedAt||snapshot.health?.generatedAt!==h.generatedAt)throw Error('Collection receipt and public snapshots disagree');
  if(receipts)await rm(receipts,{recursive:true,force:true});
  const changed=await publish(dataPaths(await readdir('data')));
  if(dotEnabled&&/^\d{1,7}$/.test(channel||'')){
   try{
    const q=await json('data/dot-news-queue.json'),sourceSha=await git('rev-parse','HEAD');
    const jobs=q.schema===1&&Array.isArray(q.jobs)?q.jobs:[];
    if(jobs.length){
     // Recent current-generation markers only; the API orders issue comments
     // by creation, so an unbounded first page need not contain recent ones.
     const since=new Date(Date.now()-3*60*60*1000).toISOString();
     const rows=await actionsApi('issues/'+channel+'/comments?per_page=100&since='+encodeURIComponent(since));
     const issueUrl='https://api.github.com/repos/'+process.env.GITHUB_REPOSITORY+'/issues/'+channel;
     const pending=await unsignaledDotJobs(jobs,rows,sent,{issueUrl,readQueue:async sha=>{
      const file=await actionsApi('contents/data/dot-news-queue.json?ref='+sha);
      if(file.type!=='file'||file.encoding!=='base64')throw Error('Invalid Dot queue snapshot');
      return JSON.parse(Buffer.from(file.content,'base64').toString('utf8'));
     }});
     for(const w of pending.slice(0,2)){
      const body=dispatchSignal(w.key,sourceSha,String(process.env.GITHUB_RUN_ID||''));
      await actionsApi('issues/'+channel+'/comments',{method:'POST',body:{body}});
      sent.add(dotJobDigest(w));
     }
    }
   }catch{console.warn('::warning::Dot signal not submitted; next collection round will retry.');}
  }
  // GITHUB_TOKEN pushes do not trigger Pages; dispatch explicitly each round.
  await dispatchWorkflow('pages.yml');
  console.log(JSON.stringify({round,changed,status:h.status,completedAt:h.generatedAt,newsCheckedAt:h.news?.checkedAt,quoteAsOf:h.quote?.asOf}));
  if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,`\nRound ${round}: ${h.status}, collected ${h.generatedAt}, news checked ${h.news?.checkedAt}, quote ${h.quote?.asOf}. Pages requested.\n`);
  if(failure)throw failure;
  if(h.status==='failed')throw Error('Critical collector failure; dated recovery receipt published');
  const progress=bulk&&dotMode==='external'&&analysis.aiPolicy?.lastBulkReview?.runId===process.env.GITHUB_RUN_ID?analysis.aiPolicy.lastBulkReview:null;
  if(progress)console.log(JSON.stringify({backlog:progress}));
  return {status:h.status,completedAt:h.generatedAt,continueImmediately:analysis.aiPolicy?.continueImmediately===true,
   ...(progress?{done:progress.remaining===0||progress.status==='blocked',backlog:progress}:{})};
 }
});
console.log(JSON.stringify({rounds:results}));
if(results.length&&results.every(r=>!r.ok))process.exitCode=1;
if(bulk){
 const progress=results.findLast(r=>r.backlog)?.backlog;
 if(progress?.remaining>0)process.exitCode=1;
}
