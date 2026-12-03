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
