const methods={
 full:{label:"Full",explain:"Every recovery point contains the complete data set.",count:()=>1,size:(_,base)=>base},
 incremental:{label:"Incremental",explain:"Only changes since the previous backup are copied.",count:day=>day+1,size:(day,base,change)=>day===0?base:change},
 differential:{label:"Differential",explain:"All changes since the initial full backup are copied.",count:day=>day===0?1:2,size:(day,base,change)=>day===0?base:day*change}
};
export function calculate(method,base,change,day=6){
 const m=methods[method];if(!m||!Number.isFinite(base)||!Number.isFinite(change)||base<=0||change<0||!Number.isInteger(day)||day<0||day>6)throw new Error("Invalid comparison inputs");
 const sizes=Array.from({length:7},(_,i)=>m.size(i,base,change));
 return {sizes,total:sizes.reduce((a,b)=>a+b,0),restoreCount:m.count(day)};
}
const fmt=n=>new Intl.NumberFormat(undefined,{maximumFractionDigits:1}).format(n)+" GB";
export function comparison(){
 return '<section class="section comparison-section" id="compare"><div class="wrap"><div class="comparison-intro"><div><span class="eyebrow">Interactive field notes</span><h2>Same data.<br>Different footprints.</h2></div><p class="intro">Explore how each method changes storage demand and recovery dependencies over a week. This is an illustrative model, not a measurement of your backups.</p></div><div class="comparison" data-comparison><div class="compare-control"><span class="mono">01 / SELECT METHOD</span><div class="compare-tabs" role="group" aria-label="Backup method">'+Object.entries(methods).map(([id,m])=>'<button type="button" data-method="'+id+'" aria-pressed="'+(id==="incremental")+'">'+m.label+'</button>').join("")+'</div><label>Source size <output data-base-output>10 GB</output><input type="range" min="5" max="100" step="5" value="10" data-base></label><label>Daily changed data <output data-change-output>1 GB</output><input type="range" min="0" max="5" step=".5" value="1" data-change></label><label>Restore on <output data-day-output>Saturday</output><input type="range" min="0" max="6" step="1" value="6" data-day></label><p class="hint">Assumes constant source size, distinct daily changes, no compression or deduplication. Cumulative distinct changes are capped at the source size.</p></div><div class="compare-result" aria-live="polite"><div class="compare-numbers"><div><span class="mono">TOTAL DATA COPIED</span><strong data-total>16 GB</strong></div><div><span class="mono">RESTORE DEPENDENCIES</span><strong data-count>7</strong></div></div><div class="compare-bars" data-bars role="img" aria-label="Daily backup sizes"></div><p data-explain></p><div class="compare-legend"><span><i></i> Required for selected restore</span><span><i></i> Other recovery points</span></div></div></div></div></section>';
}
const days=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
function update(root){
 const method=root.querySelector('[data-method][aria-pressed="true"]').dataset.method;
 const base=Number(root.querySelector("[data-base]").value);
 const changeInput=root.querySelector("[data-change]");
 changeInput.max=String(Math.floor(base/6*2)/2);
 const change=Number(changeInput.value);
 const day=Number(root.querySelector("[data-day]").value);
 const {sizes,total,restoreCount}=calculate(method,base,change,day);
 root.querySelector("[data-base-output]").textContent=fmt(base);
 root.querySelector("[data-change-output]").textContent=fmt(change);
 root.querySelector("[data-day-output]").textContent=days[day];
 root.querySelector("[data-total]").textContent=fmt(total);
 root.querySelector("[data-count]").textContent=String(restoreCount);
 root.querySelector("[data-explain]").textContent=methods[method].explain+" Restore on "+days[day]+": "+restoreCount+" backup "+(restoreCount===1?"point":"points")+".";
 const max=Math.max(base,...sizes);
 const required=i=>method==="full"?i===day:method==="incremental"?i<=day:i===0||i===day;
 const bars=root.querySelector("[data-bars]");
 bars.setAttribute("aria-label",sizes.map((n,i)=>days[i]+": "+fmt(n)+(required(i)?", required":"")).join("; "));
 bars.innerHTML=sizes.map((n,i)=>'<div class="compare-column"><span>'+fmt(n)+'</span><div class="compare-track"><div class="compare-bar '+(required(i)?"required":"")+'" style="--amount:'+n/max*100+'%"></div></div><small>'+days[i].slice(0,3)+'</small></div>').join("");
}
export function mountComparison(container){
 const root=container.querySelector("[data-comparison]");if(!root)return;
 root.addEventListener("click",event=>{const button=event.target.closest("[data-method]");if(!button)return;root.querySelectorAll("[data-method]").forEach(b=>b.setAttribute("aria-pressed",String(b===button)));update(root);});
 root.addEventListener("input",()=>update(root));
 update(root);
}
