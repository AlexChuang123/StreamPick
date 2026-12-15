import {HOST,responseSource,sitePage,urlOf,cleanName,supported,clock} from "./media.js";
import {native} from "./bridge.js";
import {recordElement} from "./record.js";
import {allowFrame} from "./surface.js";

const session=chrome.storage.session;
const queues=new Map(),active=new Map();
const recordings=new Map(),waiting=new Map();
const key=id=>"media-"+id;
function serial(id,fn) {
  const p=(queues.get(id)||Promise.resolve()).then(fn).catch(e=>console.warn(e.message));
  queues.set(id,p);
  p.finally(()=>{if(queues.get(id)===p)queues.delete(id)});
}
async function badge(id,count) {
  try{
    const rec=recordings.has(id);
    await chrome.action.setBadgeBackgroundColor({tabId:id,color:rec?"#de342a":"#006be2"});
    await chrome.action.setBadgeText({tabId:id,text:rec?"REC":count?String(count):""});
  }catch{}
}
function reset(e,spa=false){
  if(e.frameId!==0||e.tabId<0)return;
  const id=e.tabId,k=key(id),known=sitePage(e.url),url=known?.url||e.url.split("#")[0];
  serial(id,async()=>{
    if(spa && (await session.get(k))[k]?.url===url)return;
    await session.remove(k);
    if(known)await session.set({[k]:{url,known:true,list:[]}});
    await badge(id,known?1:0);
  });
}
chrome.webNavigation.onCommitted.addListener(e=>reset(e));
chrome.webNavigation.onHistoryStateUpdated.addListener(e=>reset(e,true));
chrome.tabs.onRemoved.addListener(id=>serial(id,()=>session.remove(key(id))));
chrome.webRequest.onHeadersReceived.addListener(e=>{
  const row=responseSource(e);
  if(!row)return;
  const k=key(e.tabId);
  serial(e.tabId,async()=>{
    const state=(await session.get(k))[k]||{list:[]};
    const old=state.list.find(x=>x.url===row.url);
    if(old && (old.bytes||!row.bytes))return;
    if(old)Object.assign(old,row);
    else {
      if(state.list.length>=48)state.list.splice(Math.max(0,state.list.findIndex(x=>x.type==="file")),1);
      state.list.push(row);
    }
    await session.set({[k]:state});
    await badge(e.tabId,state.list.length+(state.known?1:0));
  });
},{urls:["http://*/*","https://*/*"]},["responseHeaders"]);

// Keep download operations in the service worker. A live native port survives closing the popup.
const tkey=id=>"task-"+id;
async function update(id,data){
  const k=tkey(id),prev=(await session.get(k))[k];
  if(!prev || prev.state!=="running")return;
  await session.set({[k]:{...prev,...data}});
}
function change(id,data){serial(tkey(id),()=>update(id,data))}
chrome.runtime.onConnect.addListener(port=>{
  const expected=waiting.get(port.name);
  if(!expected || port.sender?.tab?.id!==expected.tabId || port.sender.documentId!==expected.documentId) {
    port.disconnect();return;
  }
  waiting.delete(port.name);expected.accept(port);
});
async function record(id,p) {
  const tabId=p.tabId,token=crypto.randomUUID();
  if(recordings.has(tabId))throw Error("这个标签页已经在实时保存。");
  recordings.set(tabId,id);
  let page,bridge,complete=false,timer,last=0;
  try{
    await new Promise((resolve,reject)=>{
      const fail=message=>reject(Error(message));
      function finish(){
        if(!complete){
          complete=true;change(id,{stage:"正在生成文件",finishing:true});
          bridge.postMessage({op:"finish"});
        }
      }
      active.set(id,{abort:()=>page?.postMessage({stop:true})});
      timer=setTimeout(()=>fail("当前播放器没有响应，请刷新后再试。"),10000);
      waiting.set(token,{tabId,documentId:p.doc,accept:port=>{
        page=port;
        bridge=chrome.runtime.connectNative(HOST);
        bridge.onMessage.addListener(m=>{
          if(m.type==="ready"){
            clearTimeout(timer);
            page.postMessage({start:true});badge(tabId,0);
            change(id,{stage:"实时保存中"});
          }else if(m.type==="ack"){
            if(!complete)page.postMessage({bytes:m.bytes-last});
            last=m.bytes;
          }else if(m.type==="progress")change(id,{stage:m.stage});
          else if(m.type==="done"){change(id,{state:"done",file:m.file,size:m.size});resolve()}
          else if(m.type==="error")fail(m.message);
        });
        bridge.onDisconnect.addListener(()=>{void chrome.runtime.lastError;fail("本机助手连接中断。")});
        page.onMessage.addListener(m=>{
          if(m.error)fail(m.error);
          else if(m.finish)finish();
          else if(m.data && !complete) {
            bridge.postMessage({op:"chunk",data:m.data});
            change(id,{stage:"实时保存中 · "+clock(m.position),size:last,percent:m.total>0?(100*m.position/m.total).toFixed(0)+"%":""});
          }
        });
        page.onDisconnect.addListener(()=>{void chrome.runtime.lastError;finish()});
        bridge.postMessage({op:"record",kind:"video",title:cleanName(p.title)});
      }});
      chrome.scripting.executeScript({target:{tabId,documentIds:[p.doc]},func:recordElement,args:[p.index,token,p.src,!!p.fromStart,p.url]})
        .then(([r])=>{if(r?.result)fail(r.result)}).catch(()=>fail("视频页已变化，请重新扫描。"));
    });
  }finally{
    clearTimeout(timer);waiting.delete(token);active.delete(id);recordings.delete(tabId);
    page?.disconnect();bridge?.disconnect();
    const saved=(await session.get(key(tabId)))[key(tabId)];
    await badge(tabId,(saved?.list?.length||0)+(saved?.known?1:0));
  }
}
async function tasks(){
  return Object.entries(await session.get(null)).filter(([k])=>k.startsWith("task-")).map(([,v])=>v).sort((a,b)=>b.time-a.time);
}
async function syncBrowser(id,item){
  if(!item)return change(id,{state:"error",message:"下载已移除。"});
  const end=item.state==="complete",failed=item.state==="interrupted";
  const total=Math.max(item.totalBytes,item.fileSize);
  const notMedia=/^(text\/|application\/(json|xhtml|xml))/.test(item.mime||"");
  change(id,{state:end?(notMedia?"error":"done"):failed?(item.error==="USER_CANCELED"?"cancelled":"error"):"running",
    percent:total>0?(100*item.bytesReceived/total).toFixed(0)+"%":"",size:item.bytesReceived,
    message:notMedia?"网站返回了网页而非视频，请改选网页解析或实时保存。":failed?"Edge 下载中断 · "+item.error:"",stage:item.paused?"已暂停":"Edge 下载中"});
}
async function start(data) {
  const id=crypto.randomUUID(), {payload:p}=data;
  if(!urlOf(p.url)||!["grab","pair","direct","record"].includes(p.op))throw Error("无效的视频地址");
  const all=await tasks();
  if(all.filter(t=>t.state==="running").length>=4)throw Error("已有 4 个任务正在下载，请等待其中一个完成。");
  const title=cleanName(data.title);
  const task={id,title,subtitle:String(data.subtitle||"").slice(0,90),state:"running",stage:"正在连接",time:Date.now(),direct:p.op==="direct",record:p.op==="record"};
  await session.remove(all.filter(t=>t.state!=="running").slice(24).map(t=>tkey(t.id)));
  await session.set({[tkey(id)]:task});
  if(task.record){
    record(id,p).catch(e=>change(id,{state:"error",message:e.message}));
  }else if(task.direct){
    try{
      if(!supported.test(p.ext))throw Error("暂不支持此文件格式");
      const browserId=await chrome.downloads.download({url:p.url,filename:"StreamPick/"+cleanName(p.title)+"."+p.ext,conflictAction:"uniquify",saveAs:false});
      await update(id,{browserId});
      await syncBrowser(id,(await chrome.downloads.search({id:browserId}))[0]);
    }catch(e){change(id,{state:"error",message:e.message})}
  }else{
    const ctrl=new AbortController();
    active.set(id,ctrl);
    native(p,m=>change(id,{percent:m.percent||"",stage:m.stage,speed:m.speed||"",eta:m.eta||""}),ctrl.signal)
      .then(m=>change(id,{state:"done",file:m.file,size:m.size}))
      .catch(e=>change(id,{state:ctrl.signal.aborted?"cancelled":"error",message:e.message}))
      .finally(()=>active.delete(id));
  }
  return id;
}
chrome.downloads.onChanged.addListener(async d=>{
  if(!d.state && !d.paused)return;
  const t=(await tasks()).find(t=>t.browserId===d.id && t.state==="running");
  if(t)await syncBrowser(t.id,(await chrome.downloads.search({id:d.id}))[0]);
});
async function handle(m) {
  if(m.op==="list"){
    const all=await tasks();
    for(const t of all.filter(t=>t.state==="running")){
      if(t.browserId!=null)await syncBrowser(t.id,(await chrome.downloads.search({id:t.browserId}))[0]);
      else if(!active.has(t.id) && Date.now()-t.time>8000)change(t.id,{state:"error",message:"任务已中断，请重新下载。"});
    }
    return all;
  }
  if(m.op==="start")return await start(m);
  if(m.op==="clear")await session.remove((await tasks()).filter(t=>t.state!=="running").map(t=>tkey(t.id)));
  if(m.op==="cancel"){
    const t=(await tasks()).find(t=>t.id===m.id && t.state==="running");
    if(t?.browserId!=null)await chrome.downloads.cancel(t.browserId);
    else if(t)active.get(t.id)?.abort();
  }
  return true;
}
chrome.runtime.onMessage.addListener((m,s,respond)=>{
  if(s.id!==chrome.runtime.id || s.url?.split("#")[0]!==chrome.runtime.getURL("popup.html"))return;
  if(m.op==="open-surface"){respond({tabId:allowFrame(m.token,s)});return}
  handle(m).then(result=>respond({result})).catch(e=>respond({error:e.message}));
  return true;
});
