import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {mkdtemp,copyFile,writeFile,rm} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('model admin changes the same route the collector uses; old configs and stale calls cannot send analysis',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'aurum-route-test-'));
 let child;
 t.after(async()=>{if(child?.exitCode===null){child.kill();await once(child,'exit');}await rm(dir,{recursive:true,force:true});});
 const runner='fixture_runner_credential_not_real';
 const files={
  'store.cjs':"const rows=new Map([['aurum-model/revisions/0000000001.json',{revision:1,selection:{provider:'workbuddy-account',model:'deepseek-v4.1-flash',effort:'high'}}]]);exports.COSStore=class{async get(k){return rows.has(k)?{value:rows.get(k)}:null} async create(k,v){if(rows.has(k))return false;rows.set(k,v);return true}};",
  'admin-session.cjs':"exports.createAdminSession=()=>({async authenticate(auth){if(auth!=='Bearer fixture-admin')throw Object.assign(Error('AUTH_REQUIRED'),{status:401});}});",
  'codex-accounts.cjs':"exports.createControl=()=>({async accounts(){return {accounts:[],revision:0}}});",
  'model-control.cjs':"exports.snapshot=s=>{if(s.provider!=='workbuddy-account'||s.model!=='deepseek-v4.1-flash'||s.effort!=='high')throw Object.assign(Error('MODEL_SELECTION_INVALID'),{status:400});return {...s,reasoningEffort:s.effort}};exports.publicCatalog=()=>[];",
  'model-completion.cjs':"exports.completeRemote=async prompt=>({output:JSON.stringify({system:prompt.system}),usage:{input:1}});",
  'kimi.cjs':'',
  'research-prompt.mjs':"export const SYSTEM='standard';export const BULK_SYSTEM='bulk';",
  'start.cjs':"const http=require('node:http'),make=http.createServer;http.createServer=(...a)=>{const s=make(...a),listen=s.listen;s.listen=()=>listen.call(s,0,'127.0.0.1',()=>console.log(s.address().port));return s};require('./server.cjs');"
 };
 await copyFile(new URL('../serverless/aurum-model/server.cjs',import.meta.url),join(dir,'server.cjs'));
 await Promise.all(Object.entries(files).map(([file,content])=>writeFile(join(dir,file),content)));
 child=spawn(process.execPath,[join(dir,'start.cjs')],{env:{AURUM_RUNNER_DIGEST:createHash('sha256').update(runner).digest('hex')},stdio:['ignore','pipe','inherit']});
 const [port]=await once(child.stdout,'data');
 const root='http://127.0.0.1:'+String(port).trim();
 const req=async(path,bearer,body)=>{const res=await fetch(root+path,{method:body?'POST':'GET',headers:{...(bearer?{Authorization:'Bearer '+bearer}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});return [res.status,await res.json()];};
 const admin='fixture-admin',dot={provider:'dot',model:'dot',effort:'managed'},other={provider:'workbuddy-account',model:'deepseek-v4.1-flash',effort:'high'};
 assert.equal((await req('/runner/route'))[0],401);
 assert.equal((await req('/admin/switch',null,{liveRouting:1,expectedRevision:1,selection:other}))[0],401);
 assert.deepEqual((await req('/admin/state',admin))[1].active.selection,dot);
 assert.deepEqual(await req('/runner/route',runner),[200,{schema:1,revision:1,provider:'dot'}]);
 const payload={input:{evidence:[{id:'fixture'}]},expectedRevision:1,expectedProvider:other.provider};
 assert.equal((await req('/runner/research',runner,payload))[1].error,'MODEL_DOT_ASYNC');
 assert.equal((await req('/admin/switch',admin,{expectedRevision:1,selection:other}))[1].error,'LIVE_ROUTING_REQUIRED');
 assert.equal((await req('/admin/switch',admin,{liveRouting:1,expectedRevision:1,selection:other}))[0],200);
 assert.deepEqual(await req('/runner/route',runner),[200,{schema:1,revision:2,provider:other.provider}]);
 assert.equal((await req('/runner/research',runner,payload))[1].error,'MODEL_REVISION_CONFLICT');
 const [status,reply]=await req('/runner/research',runner,{...payload,expectedRevision:2});
 assert.equal(status,200);
 assert.equal(reply.provider,other.provider);
 assert.deepEqual(JSON.parse(reply.output),{system:'standard'});
 assert.equal((await req('/admin/switch',admin,{liveRouting:1,expectedRevision:1,selection:dot}))[1].error,'REVISION_CONFLICT');
 assert.equal((await req('/admin/switch',admin,{liveRouting:1,expectedRevision:2,selection:dot}))[0],200);
 assert.deepEqual(await req('/runner/route',runner),[200,{schema:1,revision:3,provider:'dot'}]);
 assert.equal((await req('/runner/research',runner,{...payload,expectedRevision:3}))[0],409);
});
