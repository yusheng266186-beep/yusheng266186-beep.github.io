import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {buildSiteSnapshot} from '../scripts/site-snapshot.mjs';

const app = await readFile('assets/app.js','utf8');
const extract = (from, to) => app.slice(app.indexOf(from),app.indexOf(to));
const newsUI = extract('  function renderNewsFeed()', '  function renderResearchHealth()');
const deadline = extract('  async function withFetchDeadline(', '  async function fetchSiteSnapshot(');
const loading = deadline + extract('  function getSection(', '  function applySection(') +
  extract('  async function loadChapterData()', '  function sectionIsCurrent(');
const fixture = JSON.parse(await readFile('data/site-snapshot.json', 'utf8'));
const news = JSON.parse(await readFile('data/news.json','utf8'));

test('the first response contains five dated originals, but not the news archive', () => {
  const snapshot = buildSiteSnapshot({...fixture, news}, {});
  const recent = news.items.filter(row => Number.isFinite(Date.parse(row.publishedAt)))
    .sort((a,b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)).slice(0,5);
  assert.deepEqual(snapshot.newsPreview.map(row => row.publishedAt),recent.map(row => row.publishedAt));
  assert.deepEqual(snapshot.newsPreview.map(row => row.url),recent.map(row => row.url));
  assert.ok(snapshot.newsPreview.every(row => !('versions' in row)));
  assert.ok(Buffer.byteLength(JSON.stringify(snapshot)) < 160 * 1024);
});

test('preview displays originals without claiming gold relevance or a partial total; the full feed retains its curation', () => {
  const nodes = {};
  const el = id => nodes[id] ||= {};
  const item = {title:'一条原文',category:'macro',publishedAt:fixture.generatedAt};
  const loadedSections = new Map();
  const state = {newsQuery:'',newsFilter:'all',newsLimit:5,news:{items:[item],sourceStatus:[]},
    siteSnapshot:{newsPreview:[item],resources:{news:{version:'v1'},analysisDesk:{version:'a1'},history:{version:'h1'},research:{version:'r1'}}}, analysisDesk:{intelligence:{}}};
  let curated = 0;
  const section = extract('  function sectionIsCurrent(', '  function redrawPublishedData(');
  const render = runInNewContext(section+newsUI+';renderNewsFeed', {
    state, loadedSections, DATA:{}, document:{body:{dataset:{chapter:'intelligence'}}},
    location:{protocol:'https:'}, navigator:{onLine:true}, $:el, normalizeNews:x=>x, formatShortDate:()=>'', formatDateTime:()=>'', SOURCES:[],
    setText:(id,text)=>{el(id).textContent=text;}, renderNewsItem:(x,i,status)=>x.title+' '+status,
    window:{AurumAnalysis:{build:()=>({ready:true})},AurumResearchIntelligence:{feed:()=>{curated++;return [item];}}}
  });
  render();
  assert.match(el('newsList').innerHTML,/一条原文 loading/);
  state.researchFailures = ['analysisDesk']; render();
  assert.match(el('newsList').innerHTML,/一条原文 unavailable/);
  state.researchFailures = [];
  assert.match(el('newsSourceState').textContent,/原文预览/);
  assert.doesNotMatch(el('newsResultCount').textContent,/1 \/ 1/);
  assert.equal(el('moreNews').hidden,true);
  assert.equal(curated,0);
  loadedSections.set('news','v1'); loadedSections.set('analysisDesk','a1'); loadedSections.set('history','h1'); loadedSections.set('research','r1'); render();
  assert.equal(curated,1);
  assert.match(el('newsList').innerHTML,/一条原文 available/);
  assert.equal(el('newsResultCount').textContent,'已显示 1 / 1 条');
  state.siteSnapshot.resources.analysisDesk.version = 'a2'; render();
  assert.match(el('newsList').innerHTML,/一条原文 loading/);
  state.newsFilter = 'raw'; render();
  assert.match(el('newsList').innerHTML,/一条原文 loading/);
});

test('news paints before a stalled desk; a stale CDN object is reloaded and verified',async()=>{
  const calls=[], applied=[];
  const newsURL='news.json',deskURL='analysis-desk.json';
  let finishDesk, paint;
  const deskResponse=new Promise(resolve=>{finishDesk=resolve;});
  const painted=new Promise(resolve=>{paint=resolve;});
  const fn=runInNewContext(loading+';loadChapterData',{
    state:{siteSnapshot:{resources:{news:{sha256:'a'.repeat(64),version:'one'},analysisDesk:{sha256:'b'.repeat(64),version:'two'}}}},
    loadedSections:new Map(),inflightSections:new Map(),document:{body:{dataset:{chapter:'intelligence'}}},
    SiteData:{files:{news:newsURL,analysisDesk:deskURL},forChapter:()=>['news','analysisDesk'],
      decodeResource:(value,sha)=>{if(value!==sha)throw Error('Data changed during publication');return value;}},
    AbortSignal:{}, AbortController, setTimeout, clearTimeout, $:()=>({open:false}),
    async fetch(url,options){
      calls.push([url,options.priority,options.cache]);
      if(url.includes(deskURL)) await deskResponse;
      return {ok:true,arrayBuffer:()=>url.includes(deskURL)?'b'.repeat(64):options.cache==='reload'?'a'.repeat(64):'stale'};
    },
    applySection:(name,value)=>{applied.push(name);return !!value;},renderNewsFeed:paint
  });
  const done=fn();
  await painted;
  assert.deepEqual(applied,['news']);
  assert.deepEqual(calls.map(row=>row.slice(1)),[['high','force-cache'],['low','force-cache'],['high','reload']]);
  finishDesk();
  const result=await done;
  assert.equal(result.changed,true);
  assert.deepEqual(applied,['news','analysisDesk']);
});

test('the provider label does not abort page startup before any analysis has arrived', async()=>{
  const ui = await readFile('assets/analysis-ui.js','utf8');
  const render = ui.slice(ui.indexOf(' function render(input)'),ui.indexOf(' function advice(type)'));
  const provider={};
  const fn=runInNewContext('let latest,published;'+render+';render',{
    $:id=>id==='modelAdmin-live-provider'?provider:null,
    dotResponsible:()=>false,modelLabel:x=>x
  });
  fn({analysisDesk:null});
  assert.equal(provider.hidden,true);
  assert.equal(provider.textContent,'');
  fn({analysisDesk:{narration:{model:'example',provider:'openai-codex',configRevision:1},aiPolicy:{liveRoute:{provider:'openai-codex',revision:1}}}});
  assert.equal(provider.hidden,false);
  assert.match(provider.textContent,/example/);
});

test('only recent, bounded original-news previews survive a revisit', () => {
  const source = extract('  var NEWS_PREVIEW_KEY', '  async function fetchSiteSnapshot(');
  const now = Date.parse('2026-12-01T02:40:00Z'), stamp = ms => new Date(now+ms).toISOString();
  const writes = new Map();
  const storage = {getItem:k=>writes.get(k),setItem:(k,v)=>writes.set(k,v),removeItem:k=>writes.delete(k)};
  const context = {localStorage:storage, Date:class extends Date {static now(){return now;}}, Core:{timestamp:x=>x}};
  const {read, save} = runInNewContext(source+';({read:readNewsPreview,save:saveNewsPreview})', context);
  save({generatedAt:stamp(-2500), newsStatus:{checkedAt:stamp(-4500)}, newsPreview:[{title:'原文'}]});
  assert.equal(read().items[0].title,'原文');
  assert.equal(read().checkedAt,stamp(-4500), 'do not substitute the local read time');
  for (const when of [stamp(-721000), stamp(1001), 'bad date']) {
    writes.set('aurum-news-preview-v1',JSON.stringify({generatedAt:when,items:[{}]}));
    assert.equal(read(),null);
  }
  save({generatedAt:stamp(0),newsPreview:[{title:'a'.repeat(20000)}]});
  assert.equal(read(),null);
  assert.doesNotThrow(()=>runInNewContext(source+';readNewsPreview()', {...context,localStorage:{getItem(){throw Error('disabled');}}}));
});

test('the normal loader consumes the minute-matched early request once and falls back on invalid data', async () => {
  const source = extract('  async function fetchSiteSnapshot()', '  function adoptSiteSnapshot(');
  const now=Date.parse('2026-12-01T02:40:00Z'), url = 'data/site-snapshot.json?_='+Math.floor(now/60000);
  const window = {__aurumSnapshotRequest:{url,task:Promise.resolve({ok:true,id:1})}};
  let fallback = 0;
  const fetchSiteSnapshot = runInNewContext(source+';fetchSiteSnapshot', {
    window, Date:class extends Date {static now(){return now;}},
    SiteData:{valid:x=>x?.ok}, fetchJson: async value=>{assert.equal(value,url);return {ok:true,id:++fallback+1};}
  });
  assert.equal((await fetchSiteSnapshot()).id,1);
  assert.equal(window.__aurumSnapshotRequest,null);
  assert.equal((await fetchSiteSnapshot()).id,2);
  window.__aurumSnapshotRequest={url,task:Promise.resolve(null)};
  assert.equal((await fetchSiteSnapshot()).id,3);
  window.__aurumSnapshotRequest={url:url+'0',task:Promise.resolve({ok:true,id:9})};
  assert.equal((await fetchSiteSnapshot()).id,4);
});

test('the fully filtered briefing is not blocked by the prediction ledger',async()=>{
  const paths = ['ledger','news','analysisDesk','history','research'];
  const resources = Object.fromEntries(paths.map(name=>[name,{version:'v1'}]));
  let finishLedger, resolvePaint;
  const ledger = new Promise(resolve=>{finishLedger=resolve;});
  const painted = new Promise(resolve=>{resolvePaint=resolve;});
  const loadedSections=new Map();
  const load=runInNewContext(extract('  async function loadChapterData()', '  function sectionIsCurrent(')+';loadChapterData',{
    state:{siteSnapshot:{resources}},loadedSections,document:{body:{dataset:{chapter:'intelligence'}}},
    SiteData:{forChapter:()=>paths},$:()=>({open:false}),applySection:()=>true,
    getSection:async name=>{if(name==='ledger')await ledger;return {name};},
    renderNewsFeed:()=>{if(loadedSections.has('research'))resolvePaint();}
  });
  const done=load();
  await painted;
  assert.equal(loadedSections.has('ledger'),false);
  assert.ok(loadedSections.has('analysisDesk'));
  finishLedger();
  await done;
});

test('an Android-style browser without AbortSignal.timeout can load the snapshot, even if the query URL fails', async()=>{
  const source = deadline + extract('  async function fetchSiteSnapshot()', '  function adoptSiteSnapshot(') +
    extract('  async function fetchJson(', '  async function refreshQuote(');
  const calls=[];
  const snapshot=runInNewContext(source+';fetchSiteSnapshot',{
    window:{}, SiteData:{valid:row=>row?.schema===1}, AbortSignal:{}, AbortController, setTimeout, clearTimeout,
    async fetch(url,{signal}) {
      assert.ok(signal && !signal.aborted);
      calls.push(url);
      if(url.includes('?')) throw TypeError('WebView blocked query');
      return {ok:true,json:async()=>({schema:1,newsPreview:[{title:'快照'}]})};
    }
  });
  assert.equal((await snapshot()).newsPreview[0].title,'快照');
  assert.deepEqual(calls.map(url=>url.includes('?')),[true,false]);
});

test('news preview never claims the backend has not reviewed an item', () => {
  const status = runInNewContext(extract('  function newsReviewPlaceholder(', '  function renderNewsItem(')+';newsReviewPlaceholder');
  const fresh = new Date().toISOString(), old = '2000-01-01T00:00:00Z';
  assert.equal(status(fresh, 'loading'), '正在读取审阅结果');
  assert.equal(status(old, 'unavailable'), '审阅状态暂不可用');
  assert.equal(status(fresh, 'available'), '暂无审阅记录');
  assert.equal(status(old, 'available'), '历史原文');
  const rendering = extract('  function renderNewsFeed(', '  function renderResearchHealth(');
  assert.match(rendering, /"news", "analysisDesk", "history", "research"\]\.every\(sectionIsCurrent\)/);
  assert.match(rendering, /renderNewsItem\(item, i, reviewState\)/);
});

test('request deadline still aborts a stuck body without relying on AbortSignal.timeout',async()=>{
  const fn=runInNewContext(deadline+';withFetchDeadline',{AbortSignal:{},AbortController,setTimeout,clearTimeout});
  let signal;
  await assert.rejects(fn(5,s=>{signal=s;return new Promise(()=>{});}),/超时/);
  assert.equal(signal.aborted,true);
});
