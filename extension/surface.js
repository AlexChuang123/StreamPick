// The toolbar's own rectangular window is a fallback for browser-managed
// pages. On web pages the material lives over the page, outside the iframe.
const grants=new Map();
const url=chrome.runtime.getURL("popup.html");
const web=address=>/^https?:\/\//i.test(address||"");
function chooseSurface(tabId,address){
  if(!Number.isInteger(tabId)||tabId<0)return;
  return chrome.action.setPopup({tabId,popup:web(address)?"":"popup.html"}).catch(()=>{});
}
chrome.webNavigation.onCommitted.addListener(({frameId,tabId,url})=>{
  if(frameId===0){grants.delete(tabId);chooseSurface(tabId,url)}
});
chrome.tabs.onRemoved.addListener(id=>grants.delete(id));
chrome.tabs.onUpdated.addListener((id,change,tab)=>{
  if(change.url||change.status==="complete")chooseSurface(id,change.url||tab.url);
});
async function setup(){
  for(const tab of await chrome.tabs.query({}))await chooseSurface(tab.id,tab.url);
}
chrome.runtime.onInstalled.addListener(setup);
chrome.runtime.onStartup.addListener(setup);

export function allowFrame(token,sender){
  const id=sender.tab?.id,grant=grants.get(id);
  if(!grant||sender.frameId<1||sender.id!==chrome.runtime.id||sender.url?.split("#")[0]!==url||
     token!==grant.token||Date.now()>grant.deadline)return null;
  grants.delete(id);
  return id;
}

// Runs in the extension's isolated world. Only position, backing material,
// dismissal and sizing cross the boundary. No page messages or HTML are used.
function mount(src,token){
  if(globalThis.__spDismiss){
    globalThis.__spDismiss();
    return true;
  }
  return new Promise(resolve=>{
    const layer=document.createElement("div");
    layer.setAttribute("popover","manual");
    const style=(elem,values)=>Object.entries(values).forEach(([prop,val])=>elem.style.setProperty(prop,val,"important"));
    style(layer,{all:"initial",display:"block",position:"fixed",inset:"12px 12px auto auto",
      "z-index":"2147483647","box-sizing":"border-box",width:"min(400px, calc(100vw - 24px))",
      height:"1px","max-height":"calc(100dvh - 24px)",margin:"0",padding:"0",border:"0",
      "border-radius":"28px",overflow:"hidden",background:"transparent",opacity:"0",
      "pointer-events":"auto","color-scheme":"normal","box-shadow":"0 14px 48px #0c193237,0 3px 12px #10193419,0 0 0 1px #20293919"});
    const root=layer.attachShadow({mode:"closed"});
    const frame=document.createElement("iframe");
    frame.title="拾流 · 网页视频下载器";
    frame.referrerPolicy="no-referrer";
    frame.style.cssText="border:0;display:block;width:100%;height:100%;background:transparent;color-scheme:normal";
    const events=new AbortController(),options={capture:true,signal:events.signal};
    const previous=document.activeElement;
    let shown=false;
    const timeout=setTimeout(()=>dismiss(false),2600);
    function dismiss(ok=true){
      clearTimeout(timeout);
      events.abort();
      chrome.runtime.onMessage.removeListener(resize);
      delete globalThis.__spDismiss;
      const focused=document.activeElement===layer;
      layer.remove();
      if(focused&&previous?.isConnected)previous.focus({preventScroll:true});
      resolve(ok);
    }
    function resize(m,s,reply){
      if(s.id!==chrome.runtime.id||m?.surface!==token)return;
      if(m.close){reply(true);dismiss();return}
      const h=Math.max(90,Math.min(600,Math.ceil(m.height)||330));
      const n=Math.max(0,Math.min(100,Number(m.tint)||0));
      const fx=m.solid?"none":"blur("+(14+n*.24)+"px) saturate("+(180-n*.45)+"%)";
      frame.style.colorScheme=m.mode==="system"?"light dark":m.mode==="dark"?"dark":"light";
      style(layer,{height:h+"px","backdrop-filter":fx,opacity:"1"});
      if(!shown){
        shown=true;clearTimeout(timeout);
        if(!matchMedia("(prefers-reduced-motion: reduce)").matches){
          layer.animate([{transform:"translateY(-4px) scale(.975)"},{transform:"none"}],
            {duration:190,easing:"cubic-bezier(.16,.8,.3,1)"});
        }
        frame.focus({preventScroll:true});
        resolve(true);
      }
      reply(true);
    }
    globalThis.__spDismiss=dismiss;
    chrome.runtime.onMessage.addListener(resize);
    document.addEventListener("pointerdown",e=>{if(e.target!==layer)dismiss()},options);
    document.addEventListener("keydown",e=>{if(e.key==="Escape")dismiss()},options);
    document.addEventListener("visibilitychange",()=>{if(document.hidden)dismiss()},options);
    window.addEventListener("pagehide",()=>dismiss(),options);
    try{
      frame.src=src;
      root.append(frame);
      (document.fullscreenElement||document.documentElement).append(layer);
      if(layer.showPopover)layer.showPopover();
    }catch{dismiss(false)}
  });
}
export async function openPanel(tab){
  if(web(tab.url)){
    const token=crypto.randomUUID();
    grants.set(tab.id,{token,deadline:Date.now()+3500});
    try{
      const [out]=await chrome.scripting.executeScript({target:{tabId:tab.id,frameIds:[0]},func:mount,args:[url+"#"+token,token]});
      if(out?.result)return;
    }catch{}
    finally{if(grants.get(tab.id)?.token===token)grants.delete(tab.id)}
  }
  // No script access (Edge internal pages, extension store, restricted frames).
  await chrome.action.setPopup({tabId:tab.id,popup:"popup.html"});
  await chrome.action.openPopup({windowId:tab.windowId}).catch(()=>{});
}
chrome.action.onClicked.addListener(tab=>openPanel(tab).catch(()=>{}));
