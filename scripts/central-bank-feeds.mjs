import {createHash} from 'node:crypto';
import {feedReceipt, goldRelevant} from './news-utils.mjs';
import {fetchText} from './fetch-utils.mjs';

export const centralBankFeeds = [
  {id:'boj-official',name:'日本银行',url:'https://www.boj.or.jp/en/rss/whatsnew.xml',maxAgeHours:14*24,
    select:title=>/monetary policy|government bonds?\s+\(competitive auction|outright purchases of japanese government bonds|inflation|core CPI/i.test(title)},
  {id:'boc-official',name:'加拿大央行',url:'https://www.bankofcanada.ca/content_type/press-releases/feed/',maxAgeHours:90*24,
    select:title=>/monetary policy|policy (?:interest )?rate|interest rate|inflation/i.test(title)},
  {id:'rba-smp',name:'澳洲联储货币政策',url:'https://www.rba.gov.au/rss/rss-cb-smp.xml',maxAgeHours:150*24,
    select:title=>/statements? on monetary policy/i.test(title)},
  {id:'rba-decision',name:'澳洲联储利率决议',url:'https://www.rba.gov.au/rss/rss-cb-media-releases.xml',maxAgeHours:90*24,
    decisionOnly:true,
    select:(title,url)=>/^(?:statement by the monetary policy board:\s*)?monetary policy decision\s*$/i.test(title)
      && /^\/media-releases\/\d{4}\/mr-\d{2}-\d{2,3}\.html$/i.test(new URL(url).pathname)},
  {id:'boe-decision',name:'英国央行利率决议',url:'https://www.bankofengland.co.uk/rss/news',maxAgeHours:90*24,
    decisionOnly:true,
    select:(title,url)=>/^bank rate (?:increased|raised|reduced|cut|lowered|maintained|held) (?:to|at) \d+(?:\.\d+)?%.*\bmonetary policy summary and minutes\b/i.test(title)
      && /^\/monetary-policy-summary-and-minutes\/\d{4}\/[a-z]+-\d{4}\/?$/i.test(new URL(url).pathname)}
];

function readTag(raw, name) {
  return raw.match(new RegExp('<'+name+'(?:\\s[^>]*)?>([\\s\\S]*?)<\\/'+name+'>','i'))?.[1] || '';
}
function clean(value) {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]*>/g,' ')
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g,(_,k)=>({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ','#39':"'"})[k])
    .replace(/\s+/g,' ').trim();
}

export function centralBankReceipt(xml, source, now=Date.now()) {
  const host = new URL(source.url).hostname;
  const parsed = [];
  for (const [raw] of xml.matchAll(/<item\b[^>]*>[\s\S]*?<\/item>/gi)) {
    const title = clean(readTag(raw,'title')).slice(0,240);
    const date = clean(readTag(raw,'pubDate') || readTag(raw,'dc:date'));
    // Only accept publisher-issued timestamps with an explicit timezone.
    const time = /(?:Z|GMT|UTC|[+-]\d{2}:?\d{2})$/i.test(date) ? Date.parse(date) : NaN;
    let link;
    try { link = new URL(clean(readTag(raw,'link'))); } catch { continue; }
    if (!title || !Number.isFinite(time) || time > now || link.hostname !== host ||
        !['https:','http:'].includes(link.protocol) || link.username || link.password || link.port) continue;
    // The Bank of Japan publishes HTTP links in its feed; its own pages serve HTTPS.
    link.protocol = 'https:';
    link.hash = '';
    parsed.push({
      id:source.id+'-'+createHash('sha256').update(link.href).digest('hex').slice(0,16),
      source:source.name,title,url:link.href,publishedAt:new Date(time).toISOString(),
      summary:'',impact:'neutral',weight:70,category:'macro'
    });
  }
  if (!parsed.length) throw Error(source.name+' returned no valid dated originals');
  parsed.sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt));
  const seen=new Set();
  const items=parsed.filter(item=>{
    if (seen.has(item.url)) return false;
    if (!source.select(item.title,item.url) && (source.decisionOnly || !goldRelevant(item))) return false;
    seen.add(item.url);
    return true;
  }).slice(0,8);
  return feedReceipt(parsed,items,{now,maxAgeHours:source.maxAgeHours});
}

export async function fetchCentralBankFeed(source, read=fetchText) {
  return centralBankReceipt(await read(source.url,{timeoutMs:7000,retries:1,maxChars:400000}),source);
}
