export function mountMotion(container){
 const scene=container.querySelector(".hero .vault-scene");if(!scene)return ()=>{};
 const toggle=scene.querySelector("[data-motion-toggle]");
 const reduced=matchMedia("(prefers-reduced-motion: reduce)");
 const fine=matchMedia("(hover: hover) and (pointer: fine)");
 let paused=false,visible=true,observer=null,reveals=null,frame=0,point=null;
 const activeAnimations=new Set();
 try{paused=sessionStorage.getItem("dv-motion-paused")==="1";}catch{}
 const reset=()=>{scene.style.setProperty("--pitch","0deg");scene.style.setProperty("--yaw","0deg");};
 function sync(){
  scene.dataset.motion=paused||reduced.matches?"paused":visible&&!document.hidden?"running":"offscreen";
  toggle.setAttribute("aria-pressed",String(paused));toggle.setAttribute("aria-label",paused?"Resume vault animation":"Pause vault animation");
  toggle.querySelector("[data-motion-label]").textContent=paused?"Resume motion":"Pause motion";
  toggle.querySelector(".motion-symbol").textContent=paused?"▷":"Ⅱ";
  if(scene.dataset.motion!=="running")reset();
  if(paused||reduced.matches)for(const animation of activeAnimations)animation.cancel();
 }
 function flip(){paused=!paused;try{sessionStorage.setItem("dv-motion-paused",paused?"1":"0");}catch{}sync();}
 function move(e){
  if(!fine.matches||scene.dataset.motion!=="running")return;
  point={x:e.clientX,y:e.clientY};
  if(frame)return;
  frame=requestAnimationFrame(()=>{frame=0;if(!point||scene.dataset.motion!=="running")return;const r=scene.getBoundingClientRect();if(!r.width||!r.height)return;const x=(point.x-r.left)/r.width-.5,y=(point.y-r.top)/r.height-.5;scene.style.setProperty("--yaw",x*7+"deg");scene.style.setProperty("--pitch",y*-5+"deg");});
 }
 function leave(){point=null;reset();}
 if("IntersectionObserver" in window){
  observer=new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;sync();},{threshold:.05});observer.observe(scene);
  reveals=new IntersectionObserver(entries=>{
   for(const entry of entries){if(!entry.isIntersecting)continue;reveals.unobserve(entry.target);
    if(paused||reduced.matches||typeof entry.target.animate!=="function")continue;
    const animation=entry.target.animate([{opacity:.72,transform:"translateY(16px)"},{opacity:1,transform:"translateY(0)"}],{duration:700,easing:"cubic-bezier(.22,1,.36,1)",fill:"none"});
    activeAnimations.add(animation);animation.onfinish=animation.oncancel=()=>activeAnimations.delete(animation);
   }
  },{threshold:.18});
  container.querySelectorAll("#methods .method-row,#strategy .story-step,.comparison-intro,.comparison,.cta-band h2").forEach(el=>reveals.observe(el));
 }
 toggle.addEventListener("click",flip);scene.addEventListener("pointermove",move,{passive:true});scene.addEventListener("pointerleave",leave);document.addEventListener("visibilitychange",sync);reduced.addEventListener("change",sync);sync();
 return ()=>{observer?.disconnect();reveals?.disconnect();cancelAnimationFrame(frame);for(const animation of activeAnimations)animation.cancel();toggle.removeEventListener("click",flip);scene.removeEventListener("pointermove",move);scene.removeEventListener("pointerleave",leave);document.removeEventListener("visibilitychange",sync);reduced.removeEventListener("change",sync);};
}
