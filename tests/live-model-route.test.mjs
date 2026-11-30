import assert from 'node:assert/strict';
import test from 'node:test';
import {bindLiveResearch,readLiveRoute} from '../scripts/live-model-route.mjs';
const url='https://control.example',token='fixture-token';
const route={provider:'workbuddy-account',revision:3,status:'verified'};
test('only an authenticated, versioned answer changes the Dot default; failure after activation pauses',async()=>{
 const fetchImpl=async(url,opts)=>{
  assert.equal(url.pathname,'/runner/route');
  assert.equal(opts.headers.Authorization,'Bearer '+token);
  assert.equal(opts.redirect,'error');
  return Response.json({schema:1,provider:route.provider,revision:route.revision});
 };
 assert.deepEqual(await readLiveRoute({url,token,fetchImpl}),route);
 const unavailable=async()=>Response.json({error:'NOT_FOUND'},{status:404});
 assert.deepEqual(await readLiveRoute({url,token,fetchImpl:unavailable}),{provider:'dot',revision:null,status:'default'});
 assert.deepEqual(await readLiveRoute({url,token,prior:route,fetchImpl:unavailable}),{...route,status:'unavailable'});
 assert.deepEqual(await readLiveRoute({url,token,prior:route,fetchImpl:async()=>Response.json({schema:2,provider:'dot',revision:8})}),{...route,status:'unavailable'});
});
test('external model transport pins provider and revision; requests for Dot or stale responses fail',async()=>{
 let calls=0;
 const mock=async(_url,opts)=>{calls++;assert.deepEqual(JSON.parse(opts.body),{input:{evidence:[]},expectedRevision:3,bulk:false,expectedProvider:route.provider});return Response.json({provider:route.provider,revision:3});};
 const body=JSON.stringify({input:{evidence:[]},expectedRevision:3});
 assert.equal((await bindLiveResearch(route,false,mock)(url,{body})).status,200);
 await assert.rejects(bindLiveResearch({...route,provider:'dot'},false,mock)(url,{body}),/MODEL_REVISION_CONFLICT/);
 await assert.rejects(bindLiveResearch({...route,revision:4},false,mock)(url,{body}),/MODEL_REVISION_CONFLICT/);
 await assert.rejects(bindLiveResearch(route,false,async()=>Response.json({provider:'dot',revision:3}))(url,{body}),/MODEL_REVISION_CONFLICT/);
 assert.equal(calls,1);
});
