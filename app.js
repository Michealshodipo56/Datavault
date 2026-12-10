import {mountMotion} from "./motion.js";
import {openCommands} from "./commands.js";
import {mountComparison} from "./comparison.js";
import {service,preview,hasSession} from "./service.js";
import {landing,auth,shell,navItems,esc,icon,button,link,bytes,date,titleCase} from "./views.js";
import * as pages from "./pages.js";
const app=document.querySelector("#app"), dialog=document.querySelector("#dialog"), notice=document.querySelector("#notice");
let state=null, query="", sort="recent", filter="all", selected="", busy=false, timer, routeToken=0, pendingFiles=[];
const route=()=>location.hash.replace(/^#\/?/,"")||"home";
function toast(message){notice.textContent=message;clearTimeout(timer);timer=setTimeout(()=>notice.textContent="",4500);}
let disposeMotion=()=>{};
function render(){
 disposeMotion();disposeMotion=()=>{};
 const r=route();
 if(r==="home"){app.innerHTML=landing(hasSession());mountComparison(app);disposeMotion=mountMotion(app);return;}
 if(r==="login"||r==="register"){app.innerHTML=auth(r);return;}
 if(!navItems.some(x=>x[0]===r)){app.innerHTML='<main class="wrap section" id="main"><h1>Page not found</h1><p>That location is not available.</p>'+link("Return home","")+'</main>';return;}
 if(!state){app.innerHTML=shell(r,'<div class="panel" role="status">Loading workspace…</div>');return;}
 let body=r==="files"?pages.files(state,query,sort):r==="backups"?pages.backups(state,filter):r==="recovery"?pages.recovery(state,selected):pages[r](state);
 app.innerHTML=shell(r,body);
}
async function navigate(){
 const token=++routeToken;
 if(dialog.open)dialog.close();
 if(navItems.some(x=>x[0]===route())&&!hasSession()){state=null;location.replace("#/login");return;}
 render();window.scrollTo(0,0);
 if(navItems.some(x=>x[0]===route())&&!state){
  try{const result=await service.load();if(token!==routeToken)return;state=result;render();}
  catch(e){if(token!==routeToken)return;if(e.status===401&&!preview){state=null;location.replace("#/login");return;}app.innerHTML=shell(route(),'<div class="panel"><h2>Workspace unavailable</h2><p>'+esc(e.message)+'</p><div class="actions">'+button("Retry","retry")+(!preview?link("Sign in","login","outline"):"")+'</div></div>');}
 }
}
function show(title,body,submitLabel="Confirm",kind="confirm",danger=false){
 pendingFiles=[];
 dialog.innerHTML='<form class="form-grid" data-form="'+esc(kind)+'"><div style="display:flex;justify-content:space-between;align-items:start;gap:10px"><h2 id="dialog-title">'+esc(title)+'</h2><button type="button" class="icon-btn" data-action="cancel" aria-label="Close dialog">'+icon("close")+'</button></div>'+body+'<div class="actions"><button class="btn outline" type="button" data-action="cancel">Cancel</button><button class="btn '+(danger?"danger":"")+'" type="submit">'+esc(submitLabel)+'</button></div></form>';
 if(!dialog.open)dialog.showModal();
}
function info(title,body){
 dialog.innerHTML='<div class="form-grid"><div class="dialog-heading"><h2 id="dialog-title">'+esc(title)+'</h2><button type="button" class="icon-btn" data-action="cancel" aria-label="Close dialog">'+icon("close")+'</button></div>'+body+'<div class="actions">'+button("Close","cancel","outline")+'</div></div>';
 if(!dialog.open)dialog.showModal();
}
const detail=(label,value)=>'<div class="detail-row"><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>';
function refreshFiles(){
 const fragment=document.createElement("template");fragment.innerHTML=pages.files(state,query,sort);
 document.querySelector("#file-results").replaceChildren(...fragment.content.querySelector("#file-results").childNodes);
 document.querySelector("#file-count").textContent=fragment.content.querySelector("#file-count").textContent;
}
let confirmation=null;
function confirm(title,description,callback,label="Confirm",danger=false){confirmation=callback;show(title,'<p>'+esc(description)+'</p>',label,"confirm",danger);}
async function run(task,message){
 if(busy)return false;busy=true;
 const controls=[...document.querySelectorAll("button:not(:disabled)")];controls.forEach(b=>b.disabled=true);
 app.setAttribute("aria-busy","true");
 try{const result=await task();if(result&&result.files&&result.backups)state=result;if(dialog.open)dialog.close();render();if(message)toast(message);return true;}
 catch(e){if(e.status===401&&!preview&&!hasSession()){state=null;if(dialog.open)dialog.close();location.replace("#/login");}toast(e.message||"Something went wrong.");return false;}
 finally{busy=false;app.removeAttribute("aria-busy");controls.forEach(b=>b.disabled=false);}
}
function openUpload(){show("Add files",'<p>Choose files to add to your source library. '+(preview?"Use non-sensitive files under 25 MB each.":"Files are uploaded to your connected server.")+'</p><label class="drop" id="drop">Drop files here or browse<br><input type="file" id="upload-input" multiple aria-label="Choose files"></label><div class="upload-summary" id="file-selection" aria-live="polite"><p class="hint">No files selected.</p></div>',"Add files","upload");drawPendingFiles();}
function openBackup(){
 if(!state.files.length&&!state.backups.length){toast("Add a file before creating a backup.");location.hash="#/files";return;}
 const full=state.backups.some(b=>b.type==="full");
 show("Create recovery point",'<label class="field">Backup name<input name="name" required maxlength="100" value="Backup '+esc(new Date().toLocaleDateString())+'"></label><label class="field">Backup method<select name="type" id="method-select"><option value="full">Full backup</option><option value="incremental" '+(!full?"disabled":"")+'>Incremental backup</option><option value="differential" '+(!full?"disabled":"")+'>Differential backup</option></select></label><p class="hint" id="method-help">Copies every source file. '+(!full?"A full backup is required first.":"")+'</p>',"Create backup","backup");
}
function drawPendingFiles(){
 const node=document.querySelector("#file-selection");if(!node)return;
 const names=new Set(state?.files.map(f=>f.name)||[]);
 const total=pendingFiles.reduce((sum,f)=>sum+f.size,0);
 const rows=pendingFiles.map((f,i)=>'<div class="upload-row">'+icon("file")+'<div><strong>'+esc(f.name)+'</strong><small>'+bytes(f.size)+(names.has(f.name)?" · Replaces existing file":"")+(preview&&f.size>25*1024*1024?" · Exceeds preview limit":"")+'</small></div><button class="icon-btn" data-action="unselect-file" data-id="'+i+'" type="button" aria-label="Remove '+esc(f.name)+' from selection">'+icon("close")+'</button></div>').join("");
 node.innerHTML=pendingFiles.length?'<div class="upload-total"><strong>'+pendingFiles.length+' selected</strong><span>'+bytes(total)+'</span></div><div class="upload-rows">'+rows+'</div>':'<p class="hint">No files selected.</p>';
 const submit=dialog.querySelector('button[type="submit"]');
 if(submit)submit.disabled=!pendingFiles.length||(preview&&pendingFiles.some(f=>f.size>25*1024*1024));
}
function setFiles(files){
 const merged=new Map(pendingFiles.map(f=>[f.name,f]));for(const f of files)merged.set(f.name,f);
 pendingFiles=[...merged.values()];drawPendingFiles();
}
document.addEventListener("click",async e=>{
 const scroll=e.target.closest("[data-scroll]");if(scroll){e.preventDefault();document.getElementById(scroll.dataset.scroll)?.scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});return;}
 const layer=e.target.closest("[data-layer]");if(layer?.tagName==="BUTTON"){const scene=layer.closest(".vault-scene");scene.dataset.layer=layer.dataset.layer;scene.querySelectorAll("button").forEach(b=>b.setAttribute("aria-pressed",String(b===layer)));return;}
 const b=e.target.closest("[data-action]");if(!b||busy)return;
 const id=b.dataset.id, action=b.dataset.action;
 if(action==="cancel"){dialog.close();return;}
 if(action==="menu"){const open=document.querySelector("#sidebar").classList.toggle("open");b.setAttribute("aria-expanded",String(open));if(open)document.querySelector("[data-action=close-menu]")?.focus();return;}
 if(action==="close-menu"){document.querySelector("#sidebar").classList.remove("open");const trigger=document.querySelector("[data-action=menu]");trigger?.setAttribute("aria-expanded","false");trigger?.focus();return;}
 if(action==="commands"){openCommands(b);return;}
 if(action==="retry"){state=null;navigate();return;}
 if(action==="upload"){openUpload();return;}
 if(action==="unselect-file"){pendingFiles.splice(Number(id),1);drawPendingFiles();return;}
 if(action==="backup"){openBackup();return;}
 if(action==="select-recovery"){selected=id;render();return;}
 if(action==="signout"){await run(async()=>{await service.signOut();state=null;location.hash="#/login";},"Signed out.");return;}
 if(!state)return;
 const file=state.files.find(f=>f.id===id), backup=state.backups.find(f=>f.id===id);
 if(action==="backup-info"&&backup){
  const chain=[], visited=new Set();let item=backup;let missing=false;
  while(item&&!visited.has(item.id)){chain.unshift(item);visited.add(item.id);if(!item.baseId)break;item=state.backups.find(b=>b.id===item.baseId);if(!item)missing=true;}
  if(item?.baseId&&visited.has(item.baseId))missing=true;
  const list=chain.map((b,i)=>'<div class="chain-item"><span class="chain-index">'+(i+1)+'</span><div><strong>'+esc(b.name)+'</strong><small>'+esc(titleCase(b.type))+' · '+esc(bytes(b.size))+'</small></div></div>').join("");
  info(backup.name,'<dl class="detail-list">'+detail("Method",titleCase(backup.type))+detail("Created",date(backup.at))+detail("File count",backup.count)+detail("Files copied",backup.changed??"Not reported")+detail("Logical data copied",bytes(backup.size))+detail("Integrity",backup.verified?"Verified":"Not verified")+'</dl><h3>Recovery dependencies</h3>'+(missing?'<p class="warning">The complete dependency chain is not available.</p>':'')+'<div class="chain-list">'+list+'</div><div class="actions">'+button("Verify","verify","outline",'data-id="'+esc(backup.id)+'"')+button("Restore point","restore","",'data-id="'+esc(backup.id)+'"')+'</div>');
  return;
 }
 if(action==="file-info"&&file){
  info(file.name,'<dl class="detail-list">'+detail("Size",bytes(file.size))+detail("File type",file.type||"Unknown")+detail("Last updated",date(file.at))+detail("SHA-256",file.hash||"Not available")+'</dl><p class="hint">The digest can identify a change to file content. It is not encryption.</p>'+button(icon("download")+" Download file","download","outline",'data-id="'+esc(file.id)+'"'));
  return;
 }
 if(action==="download"&&file){await run(async()=>{const blob=await service.download(id);const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=file.name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);},"Download started.");}
 if(action==="remove-file"&&file)confirm("Remove source file?","Remove "+file.name+" from the source library. Existing recovery points are retained.",()=>service.removeFile(id),"Remove file",true);
 if(action==="remove-backup"&&backup)confirm("Delete recovery point?","Delete "+backup.name+". Dependent backup chains cannot be removed by this action.",()=>service.removeBackup(id),"Delete backup",true);
 if(action==="restore"&&backup)confirm("Restore this recovery point?","This will replace the current source library with the file set saved in "+backup.name+". Create a new backup first if you need to keep current changes.",()=>service.restore(id),"Restore files",true);
 if(action==="verify"&&backup)await run(()=>service.verify(id),"Integrity check completed.");
});
document.addEventListener("input",e=>{
 if(e.target.id==="file-search"){query=e.target.value;refreshFiles();}
});
document.addEventListener("change",e=>{
 if(e.target.id==="upload-input"){setFiles(e.target.files);e.target.value="";}
 if(e.target.id==="file-sort"){sort=e.target.value;refreshFiles();}
 if(e.target.id==="backup-filter"){filter=e.target.value;render();}
 if(e.target.id==="method-select")document.querySelector("#method-help").textContent=({full:"Copies every source file.",incremental:"Copies changes since the previous recovery point.",differential:"Copies changes since the last full backup."})[e.target.value];
});
document.addEventListener("dragover",e=>{const drop=e.target.closest("#drop");if(drop){e.preventDefault();drop.classList.add("drag");}});
document.addEventListener("dragleave",e=>e.target.closest("#drop")?.classList.remove("drag"));
document.addEventListener("drop",e=>{const drop=e.target.closest("#drop");if(drop){e.preventDefault();drop.classList.remove("drag");setFiles(e.dataTransfer.files);}});
document.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k"&&navItems.some(x=>x[0]===route())&&!dialog.open&&!busy){e.preventDefault();openCommands(document.activeElement);return;}if(e.key==="Escape"){document.querySelector("#sidebar")?.classList.remove("open");document.querySelector(".mobile-menu")?.setAttribute("aria-expanded","false");}});
document.addEventListener("submit",async e=>{
 const form=e.target.closest("[data-form]");if(!form)return;e.preventDefault();if(busy)return;
 const data=Object.fromEntries(new FormData(form));
 switch(form.dataset.form){
  case "auth":await run(async()=>{await (route()==="register"?service.signUp(data):service.signIn(data));state=null;location.hash="#/overview";},"Account connected.");break;
  case "upload":if(!pendingFiles.length){toast("Choose at least one file.");return;}await run(()=>service.upload(pendingFiles),"Files added.");break;
  case "backup":if(!data.name.trim()){toast("Enter a backup name.");return;}await run(()=>service.createBackup({name:data.name.trim(),type:data.type}),"Recovery point created.");break;
  case "confirm":if(confirmation)await run(confirmation,"Operation completed.");break;
  case "security":await run(()=>service.saveSettings({retentionDays:Number(data.retentionDays),encrypt:data.encrypt==="on",alerts:data.alerts==="on"}),"Protection preferences saved; enforcement not verified.");break;
  case "settings":await run(()=>service.saveSettings({rpo:Number(data.rpo),rto:Number(data.rto),frequency:data.frequency}),"Preferences saved.");break;
 }
});
window.addEventListener("hashchange",navigate);
navigate();
