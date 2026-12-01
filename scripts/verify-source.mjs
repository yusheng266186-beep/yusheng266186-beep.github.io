import {readFile,access} from 'node:fs/promises';import {execFileSync} from 'node:child_process';
import {resolve,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {modelIdentity} from './model-identity.mjs';
import Site from '../assets/site-data.js';
const html=await readFile('index.html','utf8'),app=await readFile('assets/app.js','utf8');
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]),set=new Set(ids);
if(set.size!==ids.length)throw new Error('Duplicate element IDs');
for(const source of [app,await readFile('assets/journal-ui.js','utf8'),await readFile('assets/system-ui.js','utf8'),await readFile('assets/analysis-ui.js','utf8')])for(const m of source.matchAll(/\$\((["\'])([^"\']+)\1\)/g))if(!set.has(m[2]))throw new Error('Missing element: '+m[2]);
const {version}=JSON.parse(await readFile('package.json','utf8'));
if(!html.includes('assets/site-data.js?v='+version+'"')||!app.includes('"data/embedded-data.js?v=" + RELEASE_VERSION'))throw Error('Online and offline data entry mismatch');
if(!app.includes('var RELEASE_VERSION = '+JSON.stringify(version)))throw Error('App release identity mismatch');
const methodHash=await modelIdentity();
if(!app.includes('var FORECAST_METHOD = '+JSON.stringify(methodHash)))throw Error('Forecast algorithm identity mismatch');
const site=JSON.parse(await readFile('data/site-snapshot.json','utf8'));
if(!Site.valid(site)||!Site.validProfile(site.forecast,site.forecast?.methodHash))throw Error('Site snapshot is missing its forecast profile');
for(const name of Object.keys(Site.files)){
  const digest=createHash('sha256').update(await readFile('data/'+Site.files[name])).digest('hex');
  if(site.resources[name]?.sha256!==digest)throw Error('Snapshot points to inconsistent data: '+name);
}
for(const text of [app,await readFile('assets/prediction-worker.js','utf8')])for(const match of text.matchAll(/assets\/prediction-worker\.js\?v=([\d.]+)|(?:core|evidence|quant)\.js\?v=([\d.]+)/g))if((match[1]||match[2])!==version)throw Error('Worker release mismatch');
const entryVersions=new Map([...html.matchAll(/(?:src|href)="(assets\/[^"?]+\.(?:js|css))(?:\?v=([^"&]+)(?:&amp;rev=[a-z0-9-]+)?)?"/g)].map(match=>[match[1],match[2]]));
for(const path of ['assets/core.js','assets/quant.js','assets/evidence.js','assets/app.js','assets/scene.js','assets/gold-world.js','assets/journal-ui.js','assets/research-journal.js','assets/cinematic.css','assets/layout.css'])if(entryVersions.get(path)!==version)throw Error('Release entry version mismatch: '+path);
for(const [path,entryVersion] of entryVersions)if(entryVersion!==version)throw Error('Mixed release entries: '+path);
for(const path of ['scripts/news-factor-archive.mjs','scripts/research-queue.mjs','scripts/research-policy.mjs','assets/research-intelligence.js','scripts/research-agent.mjs','scripts/research-prompt.mjs','admin/admin.js','assets/control-ui.js','assets/control-select.js','assets/date-picker.js','assets/site-data.js','scripts/build-forecast-study.mjs','scripts/forecast-study-model.mjs','scripts/forecast-study-ledger.mjs','scripts/site-snapshot.mjs','serverless/aurum-model/server.cjs','scripts/news-factor-pipeline.mjs','assets/news-factors.js','scripts/research-transport.mjs','scripts/article-evidence.mjs','assets/layout-rails.js','assets/research-layout.js','scripts/update-service.mjs','scripts/actions-api.mjs','scripts/run-update-service.mjs','scripts/check-update-service.mjs','assets/forecast-details.js','assets/analysis-engine.js','assets/analysis-notebook.js','assets/analysis-ui.js','scripts/analysis-ai.mjs','scripts/build-analysis-desk.mjs','assets/forecast-system.js','assets/vintage-store.js','assets/event-engine.js','assets/publication-policy.js','assets/system-ui.js','scripts/archive-inputs.mjs','scripts/event-extract.mjs','scripts/component-utils.mjs','scripts/fetch-components.mjs','scripts/build-forecast-publication.mjs','scripts/seal-system-experiment.mjs','scripts/evaluate-system.mjs','scripts/build-system-report.mjs','assets/adaptive-model.js','assets/research-engine.js','assets/model-lab-ui.js','scripts/model-identity.mjs','scripts/evaluate-research-model.mjs','scripts/build-model-research-report.mjs','assets/app.js','assets/core.js','assets/quant.js','assets/evidence.js','assets/scene.js','assets/gold-world.js','assets/gold-geometry.js','assets/research-journal.js','assets/journal-ui.js','assets/render-policy.js','assets/gold-surface.js','assets/gold-worker.js','assets/prediction-worker.js','scripts/fetch-market-snapshot.mjs','scripts/fetch-market-history.mjs','scripts/fetch-official-news.mjs','scripts/news-utils.mjs','scripts/fetch-utils.mjs','scripts/pipeline-utils.mjs','scripts/refresh-research.mjs','scripts/research-utils.mjs','scripts/build-prediction-ledger.mjs','scripts/ledger-utils.mjs','scripts/fetch-research-factors.mjs','scripts/validate-model.mjs','scripts/validation-utils.mjs','scripts/build-validation-report.mjs','scripts/quote-collector.mjs','scripts/build-embedded-data.mjs'])execFileSync(process.execPath,['--check',path]);
for(const path of ['data/analysis-desk.json','data/system-validation.json','data/forecast-publication.json','data/event-archive.json','data/component-history.json','data/observation-vintages.json','data/market-history.json','data/market-snapshot.json','data/news.json','data/pipeline-health.json','data/research-bundle.json','data/research-factors.json','data/forecast-ledger.json','data/model-validation.json','data/model-research.json'])JSON.parse(await readFile(path,'utf8'));
const visited=new Set();
async function checkModule(file){
  file=resolve(file);if(visited.has(file))return;visited.add(file);
  const source=await readFile(file,'utf8');
  for(const match of source.matchAll(/(?:import\s*\(\s*|from\s*)["'](\.[^"']+)["']/g))await checkModule(resolve(dirname(file),match[1]));
}
await checkModule('assets/gold-world.js');
await checkModule('assets/vendor/three.module.min.js');
await access('assets/environment/studio-small-03-1k.hdr');
await access('assets/environment/studio-lighting-1k.webp');
for(const match of html.matchAll(/(?:src|href)="(assets\/[^"?#]+)(?:[?#][^"]*)?"/g))await access(match[1]);
const fonts=await readFile('assets/fonts.css','utf8');
for(const match of fonts.matchAll(/url\(["']?([^\s)'"?#]+)/g))await access(resolve('assets',match[1]));
execFileSync(process.execPath,['scripts/verify-fonts.mjs'],{stdio:'inherit'});
console.log('DOM references, syntax, data, local fonts, and sculpture dependencies verified.');
