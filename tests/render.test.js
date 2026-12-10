import {calculate,comparison} from "../comparison.js";
import test from "node:test";
import assert from "node:assert/strict";
import {landing,auth,shell,esc,bytes,navItems} from "../views.js";
import * as pages from "../pages.js";
const state={files:[],backups:[],activity:[],settings:{rpo:24,rto:2,frequency:"manual",offsite:false},profile:{name:"Local workspace"}};
test("landing and account pages expose semantic actions",()=>{
 assert.match(landing(),/Keep a copy/);
 assert.match(landing(),/data-layer="3"/);
 assert.match(auth("login"),/Authentication is not connected/);
});
test("all workspace views render empty data",()=>{
 for(const [r] of navItems){const html=shell(r,pages[r](state,r==="files"?"":r==="backups"?"all":""));assert.match(html,/id="main"/);assert.match(html,/LOCAL PREVIEW/);}
});
test("untrusted file and backup names are escaped",()=>{
 const s={...state,files:[{id:"a",name:'<img src=x onerror=alert(1)>',size:12,at:"2026-12-03T00:00:00Z"}],backups:[{id:"b",name:"<script>alert(1)</script>",type:"full",at:"2026-12-03T00:00:00Z",size:12,count:1,verified:false}]};
 assert.ok(!pages.files(s,"").includes("<img src=x"));
 assert.ok(!pages.backups(s,"all").includes("<script>"));
 assert.match(pages.recovery(s,"b"),/Restore this point/);
 assert.equal(esc('<&"'),"&lt;&amp;&quot;");
 assert.equal(bytes(1024),"1 KB");
});

test("backup explorer computes the expected weekly payload and restore chain",()=>{
 assert.equal(calculate("full",10,1,5).total,70);
 assert.equal(calculate("full",10,1,5).restoreCount,1);
 assert.equal(calculate("incremental",10,1,5).total,16);
 assert.equal(calculate("incremental",10,1,5).restoreCount,6);
 assert.equal(calculate("differential",10,1,5).total,31);
 assert.equal(calculate("differential",10,1,5).restoreCount,2);
 assert.equal(calculate("differential",10,1,0).restoreCount,1);
 assert.throws(()=>calculate("unknown",10,1));
 assert.match(comparison(),/data-day/);
});
test("file sorting and metadata triggers are rendered",()=>{
 const s={...state,files:[{id:"z",name:"z.txt",size:30,at:"2026-12-03T00:00:00Z"},{id:"a",name:"a.txt",size:1,at:"2026-12-02T00:00:00Z"}]};
 const html=pages.files(s,"","name");
 assert.ok(html.indexOf(">a.txt<")<html.indexOf(">z.txt<"));
 assert.match(html,/data-action="file-info"/);
 assert.match(pages.files(s,"z","size"),/1 of 2 files/);
 assert.match(pages.help(),/What are RPO and RTO/);
});

test("only the production Vercel origin uses Oracle; explicit preview stays local",async()=>{
 const {apiBaseFor}=await import("../config.js");
 assert.equal(apiBaseFor(new URL("https://datavault-cloud.vercel.app/#/login")),"https://datavault.145-241-223-113.sslip.io/api/v1");
 assert.equal(apiBaseFor(new URL("https://datavault-cloud.vercel.app/?preview=1#/overview")),"");
 assert.equal(apiBaseFor(new URL("https://datavault-ashy.vercel.app/")),"");
 assert.equal(apiBaseFor(new URL("http://localhost:5173/")),"");
});
