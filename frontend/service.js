import {config} from "./config.js";
export const preview = !config.apiBase;
const base = config.apiBase.replace(/\/$/, "");
const empty = () => ({files:[],backups:[],activity:[],settings:{rpo:24,rto:2,frequency:"manual",offsite:false,retentionDays:30,encrypt:true,alerts:true},profile:{name:"Local workspace"}});
const uid = () => crypto.randomUUID();
const stamp = () => new Date().toISOString();
const hash = async blob => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer())),b=>b.toString(16).padStart(2,"0")).join("");
const open = () => new Promise((resolve,reject)=>{
 const request=indexedDB.open("datavault-preview",1);
 request.onupgradeneeded=()=>request.result.createObjectStore("workspace");
 request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
});
async function read(){
 const db=await open();
 try{return await new Promise((resolve,reject)=>{const r=db.transaction("workspace").objectStore("workspace").get("state");r.onsuccess=()=>resolve(r.result||empty());r.onerror=()=>reject(r.error);});}
 finally{db.close();}
}
async function write(state){
 const db=await open();
 try{await new Promise((resolve,reject)=>{const t=db.transaction("workspace","readwrite");t.objectStore("workspace").put(state,"state");t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error||new Error("Storage transaction aborted"));});}
 finally{db.close();}
}
const strip = ({blob,...f}) => f;
function publicState(s){return {...s,files:s.files.map(strip),backups:s.backups.map(({entries,removed,...b})=>b)};}
function log(s,title,detail){s.activity.unshift({id:uid(),at:stamp(),title,detail});s.activity=s.activity.slice(0,100);}
function materialize(s,id,seen=new Set()){
 if(seen.has(id))throw new Error("Invalid backup chain");seen.add(id);
 const b=s.backups.find(x=>x.id===id);if(!b)throw new Error("A required backup is missing");
 const m=b.baseId?materialize(s,b.baseId,seen):new Map();
 for(const key of b.removed)m.delete(key);
 for(const entry of b.entries)m.set(entry.name,entry);
 return m;
}
async function mutate(fn){
 const task=async()=>{const s=await read();await fn(s);await write(s);return publicState(s);};
 return navigator.locks?navigator.locks.request("datavault-preview-write",task):task();
}
const local={
 load:async()=>publicState(await read()),
 upload: files=>mutate(async s=>{for(const file of files){
  if(file.size>25*1024*1024)throw new Error("Preview limit: 25 MB per file.");
  const item={id:uid(),name:file.name,size:file.size,type:file.type||"application/octet-stream",at:stamp(),hash:await hash(file),blob:file};
  s.files=s.files.filter(f=>f.name!==item.name);s.files.push(item);
 }log(s,"Files added",files.length+" file(s) added to this browser workspace");}),
 removeFile:id=>mutate(s=>{const f=s.files.find(x=>x.id===id);if(!f)throw new Error("File not found");s.files=s.files.filter(x=>x.id!==id);log(s,"File removed",f.name);}),
 download:async id=>{const f=(await read()).files.find(x=>x.id===id);if(!f)throw new Error("File not found");return f.blob;},
 createBackup:({name,type})=>mutate(s=>{
  if(!["full","incremental","differential"].includes(type))throw new Error("Unsupported backup type");
  const previous=s.backups[0];const full=s.backups.find(x=>x.type==="full");
  if(type!=="full"&&!full)throw new Error("Create a full backup first.");
  if(!s.files.length&&!previous)throw new Error("Add a file before creating a backup.");
  const baseId=type==="full"?null:type==="differential"?full.id:previous.id;
  const old=baseId?materialize(s,baseId):new Map();
  const entries=s.files.filter(f=>old.get(f.name)?.hash!==f.hash);
  const removed=[...old.keys()].filter(key=>!s.files.some(f=>f.name===key));
  s.backups.unshift({id:uid(),name,type,baseId,at:stamp(),size:entries.reduce((a,b)=>a+b.size,0),count:s.files.length,changed:entries.length,verified:false,entries,removed});
  log(s,"Backup created",name+" · "+type);
 }),
 restore:id=>mutate(async s=>{
  const m=materialize(s,id);
  for(const f of m.values())if(await hash(f.blob)!==f.hash)throw new Error("Integrity check failed for "+f.name);
  s.files=[...m.values()].map(f=>({...f,id:uid(),at:stamp()}));log(s,"Workspace restored",s.files.length+" file(s) restored from selected point");
 }),
 verify:id=>mutate(async s=>{
  const b=s.backups.find(x=>x.id===id);if(!b)throw new Error("Backup not found");
  for(const f of materialize(s,id).values())if(await hash(f.blob)!==f.hash)throw new Error("Integrity check failed for "+f.name);
  b.verified=true;log(s,"Backup verified",b.name);
 }),
 removeBackup:id=>mutate(s=>{
  if(s.backups.some(b=>b.baseId===id))throw new Error("Another backup depends on this recovery point.");
  const b=s.backups.find(x=>x.id===id);if(!b)throw new Error("Backup not found");
  s.backups=s.backups.filter(x=>x.id!==id);log(s,"Backup removed",b.name);
 }),
 saveSettings:settings=>mutate(s=>{s.settings={...s.settings,...settings};log(s,"Preferences updated","Recovery objectives saved locally");}),
 signIn:async()=>{throw new Error("Authentication requires the backend. Use the local preview instead.");},
 signUp:async()=>{throw new Error("Authentication requires the backend. Use the local preview instead.");},
 signOut:async()=>{}
};
// Keep the server-issued session for this tab across reloads; never use URLs or localStorage.
const sessionKey = "datavault-session:" + base;
function readSession(){
 if(preview)return "";
 try{return globalThis.sessionStorage.getItem(sessionKey)||"";}catch{return "";}
}
let accessToken = readSession();
function setSession(token){
 accessToken=token;
 if(preview)return;
 try{if(token)globalThis.sessionStorage.setItem(sessionKey,token);else globalThis.sessionStorage.removeItem(sessionKey);}catch{}
}
async function request(path,method="GET",body){
 const isForm=body instanceof FormData;
 const headers=new Headers();
 if(body&&!isForm)headers.set("Content-Type","application/json");
 if(accessToken)headers.set("Authorization","Bearer "+accessToken);
 const response=await fetch(base+path,{method,credentials:"omit",cache:"no-store",headers,body:body?(isForm?body:JSON.stringify(body)):undefined});
 if(!response.ok){
  if(response.status===401&&!["/auth/login","/auth/register"].includes(path))setSession("");
  let message="Request failed ("+response.status+")";
  try{const data=await response.json();if(typeof data.message==="string")message=data.message;}catch{}
  throw Object.assign(new Error(message),{status:response.status});
 }
 return response;
}
async function signIn(path,data){
 const result=await json(path,"POST",data);
 if(typeof result.accessToken!=="string"||!result.accessToken)throw new Error("The server did not return a session.");
 setSession(result.accessToken);
}
const json=async (...args)=>(await request(...args)).json();
const remote={
 load:()=>json("/workspace"),
 upload:files=>{const form=new FormData();for(const file of files)form.append("files",file);return json("/files","POST",form);},
 removeFile:id=>json("/files/"+encodeURIComponent(id),"DELETE"),
 download:async id=>(await request("/files/"+encodeURIComponent(id)+"/download")).blob(),
 createBackup:data=>json("/backups","POST",data),
 restore:id=>json("/backups/"+encodeURIComponent(id)+"/restore","POST"),
 verify:id=>json("/backups/"+encodeURIComponent(id)+"/verify","POST"),
 removeBackup:id=>json("/backups/"+encodeURIComponent(id),"DELETE"),
 saveSettings:data=>json("/settings","PATCH",data),
 signIn:data=>signIn("/auth/login",data),
 signUp:data=>signIn("/auth/register",data),
 signOut:async()=>{if(accessToken)await request("/auth/logout","POST");setSession("");}
};
export const hasSession=()=>preview||Boolean(accessToken);
export const service=preview?local:remote;
