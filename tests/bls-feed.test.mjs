import test from "node:test";
import assert from "node:assert/strict";
import {parseBlsAtom,officialReleaseTime,readBlsRelease} from "../scripts/bls-feed.mjs";
import {mergeFeedResults} from "../scripts/news-utils.mjs";
const clean=s=>s.trim();
const url="https://www.bls.gov/news.release/archives/empsit_12042026.htm";
const entry=(link=url,ts="2026-12-04T07:57:35.779-05:00")=>`<entry><title>November employment</title><link href="${link}"/><content>Payrolls changed little.</content><published>${ts}</published></entry>`;
const atom=(...entries)=>`<feed xmlns="http://www.w3.org/2005/Atom">${entries.join("")}</feed>`;
const archive="<pre>Transmission of material in this news release is embargoed until USDL-26-1747\n8:30 a.m. (ET) Friday, December 4, 2026</pre>";
const args={xml:atom(entry()),id:"bls-jobs",clean,fetchText:async()=>archive};
test("one canonical record per BLS release; ignore offsite and mismatched dates",()=>{
 assert.equal(parseBlsAtom(atom(entry(),entry(),entry(url.replace("www.bls.gov","outside.example")),entry(url,"2026-12-03T08:00:00-05:00")),args.id,clean).length,1);
 assert.equal(parseBlsAtom("<html>Unavailable</html>",args.id,clean).length,0);
});
test("official Eastern timestamp handles winter, summer and rejects stale archive",()=>{
 assert.equal(officialReleaseTime(archive,"2026-12-04"),"2026-12-04T13:30:00.000Z");
 assert.equal(officialReleaseTime(archive.replace("December 4","August 7"),"2026-08-07"),"2026-08-07T12:30:00.000Z");
 assert.equal(officialReleaseTime(archive,"2026-12-03"),null);
});
test("never treat Atom pre-publication time as publication",async()=>{
 await assert.rejects(readBlsRelease({...args,now:Date.parse("2026-12-04T13:29:59Z")}),/has not arrived/);
 const record=await readBlsRelease({...args,now:Date.parse("2026-12-04T13:31:00Z")});
 assert.equal(record.publishedAt,"2026-12-04T13:30:00.000Z");
 const first=mergeFeedResults({},[{status:"fulfilled",value:[record]}],["BLS Employment"],"2026-12-04T13:34:00.000Z");
 const revised=await readBlsRelease({...args,xml:args.xml.replace("Payrolls changed little.","Revised official summary."),previous:first.items,fetchText:()=>assert.fail("confirmed embargo should be reused"),now:Date.parse("2026-12-04T13:40:00Z")});
 const next=mergeFeedResults(first,[{status:"fulfilled",value:[revised]}],["BLS Employment"],"2026-12-04T13:40:00.000Z");
 assert.equal(next.items.length,1);
 assert.equal(next.items[0].firstSeenAt,"2026-12-04T13:34:00.000Z");
 assert.equal(next.items[0].versions.at(-1).firstSeenAt,"2026-12-04T13:40:00.000Z");
});
