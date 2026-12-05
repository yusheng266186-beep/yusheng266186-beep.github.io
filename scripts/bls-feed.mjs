const releases = {"bls-jobs":"empsit", "bls-cpi":"cpi", "bls-ppi":"ppi"};
const months = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const tag = (raw,name) => raw.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`,"i"))?.[1];
const ny = new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const local = ms => Object.fromEntries(ny.formatToParts(ms).map(p=>[p.type,p.value]));
const pad = n=>String(n).padStart(2,"0");

export function isBlsReleaseFeed(id){ return Object.hasOwn(releases,id); }

export function parseBlsAtom(xml,id,clean){
 const slug=releases[id];
 if(!isBlsReleaseFeed(id) || !/<feed\b[^>]*\bxmlns=["']http:\/\/www\.w3\.org\/2005\/Atom["']/i.test(xml))return [];
 const byURL=new Map();
 for(const entry of xml.match(/<entry\b[^>]*>[\s\S]*?<\/entry>/gi)||[]){
  const url=(entry.match(/<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/i)||[])[1];
  const archive=url?.match(new RegExp(`^https://www\\.bls\\.gov/news\\.release/archives/${slug}_(\\d{2})(\\d{2})(\\d{4})\\.htm$`));
  const timestamp=clean(tag(entry,"published")||"");
  const ms=Date.parse(timestamp);
  const title=clean(tag(entry,"title")||""),summary=clean(tag(entry,"content")||"");
  if(!archive||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(timestamp)||!Number.isFinite(ms)||!title||!summary)continue;
  const day=`${archive[3]}-${archive[1]}-${archive[2]}`;
  const p=local(ms);
  if(day!==`${p.year}-${p.month}-${p.day}`||byURL.has(url))continue;
  byURL.set(url,{id:`${id}-${day}`,url,day,title,summary,feedTime:ms});
 }
 return [...byURL.values()].sort((a,b)=>b.feedTime-a.feedTime);
}

export function officialReleaseTime(html,day){
 const match=html.match(/embargoed until[\s\S]{0,220}?(\d{1,2}):(\d{2})\s*([ap])\.m\.\s*\(ET\)\s*[A-Za-z]+,\s*([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/i);
 if(!match)return null;
 const [,hh,mm,ap,month,dd,year]=match;
 const mn=months.findIndex(m=>m.toLowerCase()===month.toLowerCase())+1;
 if(!mn||+hh<1||+hh>12||+mm>59||day!==`${year}-${pad(mn)}-${pad(dd)}`)return null;
 const hour=pad(+hh%12+(ap.toLowerCase()==="p"?12:0));
 // Eastern releases may use EDT or EST. Verify the candidate in the named time zone.
 const candidates=["-04:00","-05:00"].map(tz=>Date.parse(`${day}T${hour}:${mm}:00${tz}`)).filter(ms=>{
  const p=local(ms);return day===`${p.year}-${p.month}-${p.day}`&&p.hour===hour&&p.minute===mm;
 });
 return candidates.length===1?new Date(candidates[0]).toISOString():null;
}

export async function readBlsRelease({xml,id,clean,fetchText,previous=[],now=Date.now()}){
 const newest=parseBlsAtom(xml,id,clean).find(x=>x.feedTime<=now);
 if(!newest)throw new Error("BLS feed has no valid dated Atom release");
 const {day,feedTime,...item}=newest;
 const prior=previous.find(x=>x.id===item.id&&x.url===item.url&&x.timePrecision==="official-release");
 const publishedAt=prior?.publishedAt||officialReleaseTime(await fetchText(item.url,{timeoutMs:6000,retries:0}),day);
 if(!publishedAt||!Number.isFinite(Date.parse(publishedAt)))throw new Error("BLS archive has no matching official release timestamp");
 if(Date.parse(publishedAt)>now)throw new Error("BLS archive release time has not arrived");
 return {...item,publishedAt,timePrecision:"official-release"};
}
