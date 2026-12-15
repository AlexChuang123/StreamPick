const $=id=>document.getElementById(id);
const embedded=window.top!==window;
const token=location.hash.slice(1);
const dark=matchMedia("(prefers-color-scheme: dark)");
const quiet=matchMedia("(prefers-reduced-motion: reduce)");
const reduced=matchMedia("(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)");
const defaults={mode:"system",tint:40,solid:false};
const root=document.documentElement;
let style,tabId,saveChain=Promise.resolve(),scheduled=0,prev="";
function updateBacking(){
  if(!embedded||scheduled||!root.classList.contains("ready"))return;
  scheduled=requestAnimationFrame(()=>{
    scheduled=0;
    const m={surface:token,height:$("shell").offsetHeight,tint:style.tint,solid:style.solid||reduced.matches,mode:style.mode};
    if(JSON.stringify(m)===prev)return;
    prev=JSON.stringify(m);
    chrome.tabs.sendMessage(tabId,m,{frameId:0}).catch(()=>{});
  });
}
function apply(settings){
  style={mode:["light","dark","system"].includes(settings?.mode)?settings.mode:"system",
    tint:Number.isFinite(settings?.tint)?Math.min(100,Math.max(0,Math.round(settings.tint))):defaults.tint,solid:settings?.solid===true};
  const solid=style.solid||reduced.matches;
  const tone=style.tint/100;
  root.dataset.theme=(style.mode==="system"?dark.matches:style.mode==="dark")?"dark":"light";
  root.classList.toggle("opaque",solid);
  for(const [name,value] of Object.entries({
    "--tone":tone,"--veil":.61+.35*tone,"--glass":.18+.67*tone,"--sheet":.62+.34*tone,
    "--blur":(6+tone*25)+"px","--color":(185-tone*52)+"%","--position":style.tint+"%"
  }))root.style.setProperty(name,value);
  for(const b of document.querySelectorAll("[data-mode]"))b.setAttribute("aria-pressed",String(b.dataset.mode===style.mode));
  $("tint").value=style.tint;
  $("tint").setAttribute("aria-valuetext",style.tint+"% 色调");
  $("tint").disabled=solid;
  $("amount").value=solid?"已停用":style.tint+"%";
  $("solid").checked=solid;
  $("solid").disabled=reduced.matches;
  $("rangeHint").textContent=reduced.matches?"已跟随系统无障碍设置，使用不透明背景。":solid?
    "关闭「降低透明度」即可调节液态玻璃。":"向右拖动可加深色调，提高不透明度。设置自动保存。";
  updateBacking();
}
function change(values){
  apply({...style,...values});
  const snapshot=style;
  saveChain=saveChain.then(()=>chrome.storage.local.set({appearance:snapshot})).catch(()=>{
    $("rangeHint").textContent="当前外观已生效，保存失败。请重新打开插件后再试。";
  });
}
async function start(){
  if(embedded){
    if(!/^[\da-f-]{36}$/.test(token))return;
    const grant=await chrome.runtime.sendMessage({op:"open-surface",token});
    if(!Number.isInteger(grant?.tabId))return;
    tabId=grant.tabId;
    root.classList.add("embedded");
    $("dismiss").hidden=false;
    const close=()=>chrome.tabs.sendMessage(tabId,{surface:token,close:true},{frameId:0}).catch(()=>{});
    $("dismiss").onclick=close;
    addEventListener("keydown",e=>{if(e.key==="Escape")close()});
  }
  const initial=await chrome.storage.local.get("appearance").catch(()=>({}));
  apply(initial.appearance);
  $("resetLooks").onclick=()=>change(defaults);
  $("tint").oninput=e=>change({tint:e.target.valueAsNumber});
  $("solid").onchange=e=>change({solid:e.target.checked});
  for(const b of document.querySelectorAll("[data-mode]"))b.onclick=()=>change({mode:b.dataset.mode});
  for(const mq of [dark,reduced])mq.addEventListener("change",()=>apply(style));
  chrome.storage.onChanged.addListener((updates,area)=>{
    if(area==="local"&&updates.appearance&&document.activeElement!==$("tint"))apply(updates.appearance.newValue);
  });
  // A moving glint is confined to the navigation and action surfaces.
  document.addEventListener("pointermove",e=>{
    if(quiet.matches||reduced.matches||style.solid)return;
    const el=e.target.closest(".glass,.primary");
    if(!el)return;
    const r=el.getBoundingClientRect();
    el.style.setProperty("--light-x",((e.clientX-r.left)/r.width*100).toFixed(1)+"%");
    el.style.setProperty("--light-y",((e.clientY-r.top)/r.height*100).toFixed(1)+"%");
  },{passive:true});
  const {init}=await import("./popup.js");
  init(tabId);
  root.classList.add("ready");
  if(embedded)new ResizeObserver(updateBacking).observe($("shell"));
}
start();
