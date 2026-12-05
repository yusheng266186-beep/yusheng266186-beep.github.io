'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createRequestStore} = require('../serverless/aurum-model/request-store.cjs');
const {setImmediate: tick} = require('node:timers/promises');
const auth = n => ({SecretId:'fake-id'+n,SecretKey:'fake-key'+n,Token:'fake-token'+n});
class Store {
  constructor({auth, prefix}) {this.auth=auth;this.prefix=prefix;}
  async get(key) {await tick();return [this.auth.Token,this.prefix,key];}
  create(key) {return this.get(key);}
  progress(key) {return this.get(key);}
}
test('parallel request and storage operations stay isolated', async ()=>{
  const {run,store}=createRequestStore(Store,{prefix:'restricted/'});
  const results=await Promise.all([run(auth(1),async()=>{await tick();return store.get('a');}),run(auth(2),()=>store.create('b')),run(auth(3),()=>store.progress('c'))]);
  assert.deepEqual(results,[['fake-token1','restricted/','a'],['fake-token2','restricted/','b'],['fake-token3','restricted/','c']]);
  assert.throws(()=>store.get('outside'), /STORE_ROLE_CONTEXT_REQUIRED/);
});
test('incomplete role context fails closed before reaching storage',()=>{
  const {run}=createRequestStore(Store,{});
  assert.throws(()=>run({SecretId:'a',SecretKey:'b'},()=>assert.fail('never called')),/STORE_ROLE_CONTEXT_REQUIRED/);
});
test('fresh invocations do not reuse role credentials',async()=>{
  const {run,store}=createRequestStore(Store,{prefix:'restricted/'});
  for(const n of [1,2]) assert.equal((await run(auth(n),()=>store.get('revision')))[0],auth(n).Token);
});
