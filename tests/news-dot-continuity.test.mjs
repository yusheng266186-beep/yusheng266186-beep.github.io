import test from 'node:test';
import assert from 'node:assert/strict';
import Analysis from '../assets/analysis-engine.js';
import Intelligence from '../assets/research-intelligence.js';
import Events from '../assets/event-engine.js';
import { readFileSync } from 'node:fs';
import { mergeFeedResults } from '../scripts/news-utils.mjs';
import { batch, accept, digest } from '../scripts/dot-news-pipeline.mjs';

const history = JSON.parse(readFileSync(new URL('./fixtures/analysis-input.json', import.meta.url))).history;
const url = 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm';
const title = 'Federal Reserve issues FOMC statement';
const release = {title, url, publishedAt:'2026-12-09T19:00:00.000Z', source:'Fed Monetary Policy'};
const rss = {...release, source:'Federal Reserve', summary:title};
const full = {...release, summary:'The Committee decided to raise the target range for the federal funds rate.'};
const feed = value => ({status:'fulfilled',value:[value]});
const at = n => `2026-12-11T07:${n}:21.221Z`;
const news = (prior, values, n) => mergeFeedResults(prior, values.map(feed), values.map(v => v.source), at(n));
const desk = (items, n) => Analysis.build({history, news:{items}}, at(n));

test('December Fed replay: metadata-only polls preserve Dot review and narration; actual corrections do not', () => {
  // 07:45 and 07:50 production exports shared the same release URL and headline.
  // The old collector appended both representations at the same observation time.
  const seen = '2026-12-11T07:40:21.759Z';
  const earlier = '2026-12-09T19:04:10.206Z';
  const previous = {items:[{...full,firstSeenAt:earlier,versions:[
    {title,summary:title,publishedAt:release.publishedAt,firstSeenAt:earlier},
    {title,summary:title,publishedAt:release.publishedAt,firstSeenAt:seen},
    {title,summary:full.summary,publishedAt:release.publishedAt,firstSeenAt:seen}
  ]}]};
  const first=desk(previous.items,45),f=first.events.find(x=>x.url===url);
  assert.equal(f.id,'N-b9840c86a2ea0b0a');
  assert.equal(f.summary,full.summary);
  assert.equal(Events.at(previous.items,at(45))[0].summary,full.summary);
  assert.equal(desk(previous.items,35).events[0].summary,title);
  const input={asOf:first.generatedAt,anchor:first.price.origin,inputKey:first.inputKey,workIds:[f.id],evidence:[{...f,type:'event'}]};
  const work=batch(first,input),quote='The Committee decided';
  const review={id:f.id,relevance:'context',status:'statement',dimension:'rates',effect:'unclear',quote,reason:'声明列出了委员会决定。',factor:{dimension:'none',effect:'unclear',intensity:'weak',novelty:'unknown',duration:'impulse',quote,mechanism:'未提供同期金价。'}};
  const output={headline:'联储发布政策声明',interpretations:[{text:'声明列出了委员会决定。',evidenceIds:[f.id]}],questions:[{text:'同期黄金如何变动？',evidenceIds:[f.id]}],newsReviews:[review],relations:[],hypotheses:[],followUps:[]};
  const receipt={schema:1,provider:'dot',key:work.key,sourceSha:'a'.repeat(40),workDigest:digest(work),output};
  const adopted=accept(first,work,receipt,Date.parse(at(45)));
  assert.equal(adopted.narration.provider,'dot');
  const repeated=news(previous,[rss,full],50);
  const fallback=news(repeated,[{...rss,source:full.source}],55);
  for(const [snapshot,minute] of [[repeated,50],[fallback,55]]){
    assert.deepEqual(snapshot.items,previous.items);
    assert.deepEqual(snapshot.changes,{added:0,revised:0});
    const next=desk(snapshot.items,minute);
    assert.equal(Intelligence.current(next,{version:Intelligence.version,reviews:adopted.reviews},Date.parse(at(minute))).reviews[f.id].fingerprint,Intelligence.fingerprint(f));
    assert.ok(Intelligence.compatible(next,adopted.narration));
    assert.ok(accept(next,work,receipt,Date.parse(at(minute))).narration);
  }
  const corrected=news(fallback,[{...full,summary:full.summary+' Corrected release text.'},rss],58);
  assert.equal(corrected.items[0].versions.length,previous.items[0].versions.length+1);
  assert.equal(corrected.items[0].versions.at(-1).firstSeenAt,at(58));
  assert.deepEqual(corrected.changes,{added:0,revised:1});
  const changed=desk(corrected.items,58);
  assert.throws(()=>accept(changed,work,receipt,Date.parse(at(58))),/DRIFT/);
  assert.equal(Intelligence.compatible(changed,adopted.narration),false);
});
