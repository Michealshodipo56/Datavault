import {navItems,icon,esc} from "./views.js";
const descriptions={overview:"Workspace health and recent operations",files:"Browse and manage source files",backups:"Create and verify recovery points",recovery:"Restore a saved file set",protection:"Review your security strategy",activity:"Read the operation history",settings:"Edit recovery objectives",help:"Learn how backup and recovery work"};
let palette,trigger;
function items(term){
 const q=term.trim().toLowerCase();
 return navItems.filter(([id,label])=>(label+" "+(descriptions[id]||"")).toLowerCase().includes(q));
}
function render(term){
 const list=palette.querySelector("[data-command-list]");
 const results=items(term);
 list.innerHTML=results.length?results.map(([id,label])=>'<a class="command-result" href="#/'+id+'">'+icon(id)+'<span><strong>'+esc(label)+'</strong><small>'+esc(descriptions[id]||"")+'</small></span>'+icon("arrow")+'</a>').join(""):'<p class="command-empty">No matching destinations.</p>';
}
export function openCommands(from){
 if(palette?.open)return;
 trigger=from||document.activeElement;
 if(!palette){
  palette=document.createElement("dialog");palette.className="command-dialog";palette.setAttribute("aria-label","Workspace search");
  palette.innerHTML='<div class="command-search"><span aria-hidden="true">'+icon("search")+'</span><input type="search" placeholder="Jump to a workspace page…" aria-label="Find a workspace page"><button type="button" class="icon-btn" aria-label="Close search">'+icon("close")+'</button></div><div data-command-list class="command-list"></div><div class="command-footer"><span>Find a destination</span><span><kbd>Esc</kbd> Close</span></div>';
  document.body.append(palette);
  palette.querySelector("button").addEventListener("click",()=>palette.close());
  palette.querySelector("input").addEventListener("input",e=>render(e.target.value));
  palette.addEventListener("click",e=>{if(e.target.closest("a"))palette.close();});
  palette.addEventListener("close",()=>{if(trigger?.isConnected)trigger.focus();});
  palette.addEventListener("keydown",e=>{
   const links=[...palette.querySelectorAll(".command-result")], i=links.indexOf(document.activeElement);
   if(e.key==="ArrowDown"&&links.length){e.preventDefault();links[(i+1)%links.length].focus();}
   if(e.key==="ArrowUp"&&links.length){e.preventDefault();if(i<=0)palette.querySelector("input").focus();else links[i-1].focus();}
   if(e.key==="Enter"&&document.activeElement===palette.querySelector("input")&&links.length){e.preventDefault();links[0].click();}
  });
 }
 const input=palette.querySelector("input");input.value="";render("");palette.showModal();input.focus();
}
