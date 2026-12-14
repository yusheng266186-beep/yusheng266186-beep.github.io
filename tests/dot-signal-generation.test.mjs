import test from 'node:test';
import assert from 'node:assert/strict';
import {digest,dispatchSignal,unsignaledDotJobs} from '../scripts/dot-news-pipeline.mjs';

const key='a'.repeat(64),sha='b'.repeat(40),second='2026-12-14T01:43:57Z';
const issueUrl='https://api.github.com/repos/example/gold/issues/36';
const old={schema:1,key,input:{asOf:'2026-12-13T23:42:14.549Z'}};
const current={...old,input:{asOf:'2026-12-14T01:43:57.046Z'}};
const marker={user:{id:41898282,login:'github-actions[bot]',type:'Bot'},issue_url:issueUrl,
 created_at:second,updated_at:second,body:dispatchSignal(key,sha,'42')};
const queue=job=>({schema:1,jobs:[job]});
const options=job=>({issueUrl,now:Date.parse('2026-12-14T01:50:00Z'),readQueue:async ref=>{
 assert.equal(ref,sha);return queue(job);
}});
test('same-second authentic marker suppresses only exact current job digest',async()=>{
 const sent=new Set();
 assert.deepEqual(await unsignaledDotJobs([current],[marker],sent,options(old)),[current]);
 assert.equal(sent.size,0);
 assert.deepEqual(await unsignaledDotJobs([current],[marker],sent,options(current)),[]);
 assert.ok(sent.has(digest(current)));
 assert.deepEqual(await unsignaledDotJobs([current],[],sent,options(old)),[]);
});
test('old generation in comments or memory cannot block a regenerated same-key job',async()=>{
 const sent=new Set([digest(old)]);
 const early='2026-12-14T01:43:56Z';
 assert.deepEqual(await unsignaledDotJobs([current],[{...marker,created_at:early,updated_at:early}],sent,
 {...options(current),readQueue:async()=>assert.fail('too early')}),[current]);
});
test('ignore malformed, edited, foreign, human, and invalid or future timestamp markers',async()=>{
 const variants=[
  {...marker,body:marker.body+'\n'},{...marker,body:marker.body+' extra'},
  {...marker,updated_at:'2026-12-14T01:44:00Z'},
  {...marker,issue_url:issueUrl+'7'},{...marker,user:{...marker.user,type:'User'}},
  {...marker,created_at:'not a date',updated_at:'not a date'},
  {...marker,created_at:'2026-12-14T01:51:00Z',updated_at:'2026-12-14T01:51:00Z'}
 ];
 assert.deepEqual(await unsignaledDotJobs([current],variants,new Set(),
 {...options(current),readQueue:async()=>assert.fail('unverified marker')}),[current]);
});
test('missing or duplicate pinned jobs do not suppress notification',async()=>{
 const opts=options(current);
 for(const jobs of [[],[current,current]]){
  assert.deepEqual(await unsignaledDotJobs([current],[marker],new Set(),
   {...opts,readQueue:async()=>({schema:1,jobs})}),[current]);
 }
});
