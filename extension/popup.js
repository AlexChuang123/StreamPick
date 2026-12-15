import {urlOf,sitePage,scanDocument,playerTracks,classify,cleanName,normalise,companion,label,codec,size,clock,directTitle} from "./media.js";
import {native} from "./bridge.js";
import {biliTracks} from "./bilibili.js";
const $=s=>document.getElementById(s);
const node=(tag,cls,txt)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(txt)el.textContent=txt;return el};
const join=(...a)=>a.filter(Boolean).join(" · ");
const msg=async(op,data={})=>{const reply=await chrome.runtime.sendMessage({op,...data});if(reply?.error)throw Error(reply.error);return reply?.result};
let tab,sources=[],source,title,kind="video",available,selected,paired,controller,ready=false,seq=0,timer,view="panel",busy=false;
const cache=new Map();
let fixedTab,previous="panel",guideReturn="panel";
// Cache only complete YouTube media selections in this document's isolated
// extension world. Nothing is written to the browser profile or the website.
function recallFormats(id,value){
  const key="__streamPickResolved";
  const old=globalThis[key];
  if(old&&(old.id!==id||Date.now()-old.time>120000||value!==undefined)){
    clearTimeout(old.timer);
    delete globalThis[key];
  }
  if(value){
    const timer=setTimeout(()=>delete globalThis[key],120000);
    globalThis[key]={id,time:Date.now(),timer,value};
  }
  return globalThis[key]?.value||null;
}
async function documentFormats(s,value){
  if(s.site!=="yt"||!s.context?.documentId||s.issue==="login"||s.issue==="unavailable")return;
  const args=[s.id];
  if(value!==undefined)args.push(value);
  const [out]=await chrome.scripting.executeScript({target:{tabId:tab.id,documentIds:[s.context.documentId]},
    world:"ISOLATED",func:recallFormats,args}).catch(()=>[]);
  return out?.result;
}
function toast(text){
  clearTimeout(timer);$("toast").textContent=text;$("toast").hidden=false;
  timer=setTimeout(()=>$("toast").hidden=true,4500);
}
function switchView(id){
  if(id==="guide")guideReturn=view;
  if(id==="appearance"&&!["guide","appearance"].includes(view))previous=view;
  view=id;
  for(const name of ["panel","tasks","guide","appearance"])$(name).hidden=name!==id;
  $("content").scrollTop=0;
  for(const [name,page] of [["home","panel"],["history","tasks"],["looks","appearance"]])
    $(name).setAttribute("aria-pressed",String(id===page));
  $("home").classList.toggle("on",id==="panel");$("history").classList.toggle("on",id==="tasks");
  if(id==="tasks")refreshJobs();
}
async function status(){
  try{
    const h=await native({op:"ping"});
    ready=h.type==="ready";
    $("location").textContent=h.folder;
    $("status").querySelector("span").textContent="助手已连接";
  }catch(e){
    ready=false;
    $("location").textContent=e.message;
    $("status").querySelector("span").textContent="本机助手未连接";
  }
  $("status").classList.toggle("warn",!ready);
}
function prompt(heading,body,button="",loading=false) {
  $("chooser").hidden=true;
  $("prompt").hidden=false;
  $("promptTitle").textContent=heading;
  $("promptText").textContent=body;
  $("probe").hidden=!button;
  $("probe").textContent=button;
  const visual=document.querySelector(".visual");
  visual.classList.toggle("busy",loading);
  visual.querySelector("use").setAttribute("href",loading?"#reload":"#film");
}
function sourceName(s){
  if(s.type==="record")return "实时保存 · 播放器 "+(s.num+1)+" · "+label(s,"video");
  if(s.type==="player")return s.site==="bili"?join("B 站",s.data.session?"当前浏览器画质":"当前播放器",
    {vip:"大会员",signed:"已登录",guest:"未登录"}[s.data.access]):"YouTube · 当前播放器";
  if(s.type==="page")return s.site==="yt"?"YouTube · 直链解析":s.site==="bili"?"B 站 · 本机公开解析":"当前网页 · 深度解析";
  if(s.type==="embedded")return "嵌入视频 · "+new URL(s.url).hostname;
  return join(s.type==="file"?s.ext.toUpperCase():s.type,s.playing?"正在播放":"",directTitle(s),s.type==="file"?size(s.bytes):"");
}
const pause=ms=>new Promise(ok=>setTimeout(ok,ms));
async function readSite(tabId,frame,ref,signal){
  const target=frame.documentId?{tabId,documentIds:[frame.documentId]}:{tabId,frameIds:[frame.frameId]};
  const request=ref.site==="bili"?{func:biliTracks,args:[ref]}:{func:playerTracks,args:["yt",ref.id]};
  const attempts=ref.site==="yt"?[0,260,550,950]:[0];
  let result;
  for(const delay of attempts){
    if(delay)await pause(delay);
    if(signal?.aborted)return;
    const [out]=await chrome.scripting.executeScript({target,world:"MAIN",...request}).catch(()=>[]);
    if(!out)break;
    result=out.result;
    if(result?.formats?.length||result?.issue&&result.issue!=="pending")break;
  }
  return result;
}
function fillSourceOptions(){
  $("source").replaceChildren(...sources.map((s,i)=>new Option(sourceName(s),i)));
  $("sourceNum").textContent=sources.length>1?sources.length+" 个来源":"";
}
function recordSources(frame){
  const r=frame.result;
  if(!frame.documentId||r.locked)return [];
  return (r.playable||[]).map(v=>({...v,doc:frame.documentId,type:"record",url:r.url,site:sitePage(r.url)?.site}));
}
async function scan(ignoreCache=false){
  const epoch=++seq;
  controller?.abort();controller=null;cache.clear();
  if(ignoreCache)switchView("panel");
  $("sourceBox").hidden=true;
  $("refresh").classList.add("busy");
  prompt("正在查找视频","读取当前标签页的媒体信息…","",true);
  try{
    tab=fixedTab!==undefined?await chrome.tabs.get(fixedTab):(await chrome.tabs.query({active:true,currentWindow:true}))[0];
    const page=urlOf(tab?.url);
    if(!page){prompt("打开视频网页后再试","Edge 内部页面和本地文件不支持扫描。\n你仍可查看下载任务。");return}
    const k="media-"+tab.id;
    const [frames,network]=await Promise.all([
      chrome.scripting.executeScript({target:{tabId:tab.id,allFrames:true},func:scanDocument}).catch(()=>[]),
      chrome.storage.session.get(k).then(d=>d[k]?.list||[])
    ]);
    if(epoch!==seq)return;
    const results=frames.filter(f=>f.result);
    const main=results.find(f=>f.frameId===0)?.result;
    const known=sitePage(page.href);
    let protectedPage=main?.locked;
    const pageSource={type:"page",url:page.href,...known};
    const embedded=[],players=[],playable=[];
    if(known?.site==="bili")prompt("正在读取 B 站可用画质","使用当前网页的播放权限…","",true);
    if(known?.site==="yt")prompt("正在检查 YouTube 播放器","等待当前视频的播放信息…","",true);
    const inspected=await Promise.all(results.filter(f=>!f.result.locked&&sitePage(f.result.url)?.id).slice(0,5).map(async f=>{
      const ref=sitePage(f.result.url);
      const data=await readSite(tab.id,f,ref);
      return {f,ref,data};
    }));
    if(epoch!==seq)return;
    const excluded=new Set();
    for(const {f,ref,data} of inspected){
      if(data?.issue==="drm"||data?.issue==="preview"){
        excluded.add(f.documentId);
        if(f.frameId===0)protectedPage=true;
        continue;
      }
      const context={frameId:f.frameId,documentId:f.documentId};
      if(f.frameId===0)Object.assign(pageSource,{context,issue:data?.issue,access:data?.access});
      if(f.frameId!==0 && ref.url!==pageSource.url)embedded.push({...ref,context,type:"embedded"});
      if(Array.isArray(data?.formats)&&data.formats.length)players.push({...ref,context,type:"player",data});
    }
    for(const f of results)if(!excluded.has(f.documentId))playable.push(...recordSources(f));
    playable.forEach((v,num)=>v.num=num);
    if(epoch!==seq)return;
    const found=new Map(network.map(f=>[f.url,f]));
    for(const {result:r} of results){
      if(r.locked)continue;
      for(const x of r.sources) {
        const parsed=classify(x.url,x.kind==="audio"?"audio/mp4":"video/mp4");
        if(parsed)found.set(parsed.url,{...parsed,...found.get(parsed.url),...x,url:parsed.url});
      }
      for(const x of r.manifests){const f=classify(x);if(f&&!found.has(f.url))found.set(f.url,f)}
    }
    const files=Array.from(found.values()).filter(f=>urlOf(f.url)).sort((a,b)=>Number(!!b.playing)-Number(!!a.playing)||
      Number(b.type!=="file")-Number(a.type!=="file")||Number(!!b.current)-Number(!!a.current)||(b.bytes||0)-(a.bytes||0));
    if(protectedPage){
      prompt("当前内容受保护或仅可试看","请确认当前网页已获得完整播放权。拾流不提供 DRM 视频下载。");return;
    }
    const candidates=[...players,...(known?[pageSource]:[]),...embedded,...files,...(known?[]:[pageSource])];
    sources=candidates.filter((s,i,a)=>i===a.findIndex(x=>x.type===s.type&&x.url===s.url)).concat(playable);
    fillSourceOptions();
    $("sourceBox").hidden=false;
    $("host").textContent=page.hostname.replace(/^www\./,"");
    await choose(0,false,ignoreCache);
  }catch(e){if(epoch===seq)prompt("扫描未完成",e.message,"重新扫描")}
  finally{if(epoch===seq)$("refresh").classList.remove("busy")}
}
async function recoverYouTube(s,signal){
  if(!s.context?.documentId||s.site!=="yt")return false;
  const target={tabId:tab.id,documentIds:[s.context.documentId]};
  const [frame]=await chrome.scripting.executeScript({target,func:scanDocument}).catch(()=>[]);
  if(signal.aborted||!frame?.result||frame.result.locked||sitePage(frame.result.url)?.id!==s.id)return false;
  const data=await readSite(tab.id,s.context,s,signal);
  if(signal.aborted||["drm","login","unavailable"].includes(data?.issue))return false;
  let next;
  if(data?.formats?.some(f=>f.vcodec!=="none")){
    next={...s,type:"player",data};
  }else{
    const playing=recordSources(frame).sort((a,b)=>Number(b.primary)-Number(a.primary)||b.width*b.height-a.width*a.height)[0];
    if(playing)next={...playing,num:0,recovered:true};
  }
  if(!next)return false;
  sources=sources.filter(x=>!(x.type===next.type&&(next.type==="record"?x.doc===next.doc&&x.index===next.index:x.url===next.url)));
  sources.unshift(next);
  fillSourceOptions();
  await choose(0);
  return true;
}
async function choose(index,force=false,ignoreCache=false){
  controller?.abort();
  controller=new AbortController();
  const signal=controller.signal;
  source=sources[index];
  const s=source;
  $("recordOptions").hidden=true;
  title=tab.title||directTitle(s);
  $("title").textContent=title;$("title").title=title;$("duration").textContent=clock(s.duration);
  if(s.type==="file" && !force){
    const f={...s,vcodec:s.kind==="audio"?"none":"",filesize:s.bytes,direct:true};
    show([f]);return;
  }
  if(!ready){
    prompt("需要本机助手","请运行「安装助手.cmd」，再点右上角重新扫描。普通文件直链仍可使用 Edge 下载。","重新扫描");return;
  }
  if(s.type==="player"){
    title=s.data.title||title;$("title").textContent=title;$("title").title=title;
    $("duration").textContent=clock(s.data.duration);
    show(s.data.formats);return;
  }
  if(s.type==="record"){
    $("recordOptions").hidden=false;
    $("fromStart").checked=!!s.recovered||!!s.paused;
    $("retryLink").hidden=s.site!=="yt";
    show([{height:s.height,width:s.width,ext:"webm",format_note:"实时保存",vcodec:"",record:true}]);
    return;
  }
  if(s.type==="page" && !s.site && !force && !cache.has(index)){
    prompt("解析当前网页","如果网页使用分段播放，先播放几秒再重新扫描。也可以让本机助手直接解析这个网址。","解析当前网页");return;
  }
  prompt("正在解析清晰度","正在获取可用画质和音轨，通常需要几秒。","",true);
  try{
    let r=!force&&cache.get(index);
    if(!r&&s.site==="yt"){
      if(force||ignoreCache)await documentFormats(s,null);
      else r=await documentFormats(s);
    }
    if(signal.aborted)return;
    if(!r){
      r=await native({op:"probe",url:s.url,referer:ref(s)},null,signal);
      if(!signal.aborted&&s.site==="yt"&&r.meta?.id===s.id&&r.formats?.length&&r.formats.every(f=>f.url))
        await documentFormats(s,r);
    }
    if(signal.aborted)return;
    cache.set(index,r);
    if(s.type==="page" || s.type==="embedded")title=r.meta?.title||title;
    $("title").textContent=title;$("title").title=title;
    $("duration").textContent=clock(+r.meta?.duration||s.duration);
    show(r.formats);
  }catch(e){
    if(signal.aborted)return;
    if(s.site==="yt"){
      prompt("正在重新检查播放器","确认网页是否已加载可用视频…","",true);
      if(await recoverYouTube(s,signal))return;
    }
    if(!signal.aborted)prompt("暂未找到可用画质",e.message+(sources.some(x=>x.type==="record")?" 也可在来源菜单选择「实时保存」。":""),s.site?"重新扫描":"重试解析");
  }
}
function ref(s){return ["HLS","DASH","file"].includes(s.type)?new URL(tab.url).origin:""}
function show(formats){
  available=normalise(formats);
  if(!available.video.length&&!available.audio.length){prompt("没有可下载的音视频轨","请尝试切换来源，或在播放视频后重新扫描。");return}
  $("prompt").hidden=true;$("chooser").hidden=false;
  for(const k of ["video","audio"])$(k).disabled=!available[k].length;
  render(available.video.length?"video":"audio");
}
function note(f,k){
  const a=k==="audio";
  return join((f.ext||"").toUpperCase(),codec(a?f.acodec:f.vcodec),!a&&f.fps?Math.round(f.fps)+" fps":"",
    f.dynamic_range!=="SDR"?f.dynamic_range:"",f.language,!a&&f.acodec==="none"&&!available.audio.length?"无声":"",
    !a&&f.tbr?Math.round(f.tbr)+" kbps":f.direct?"Edge 直下":"");
}
function estimate(f,a){
  const bytes=x=>x.filesize||x.filesize_approx||(x.tbr||0)*125*(source.data?.duration||0);
  if(!bytes(f) || a&&!bytes(a))return "";
  return (f.filesize && (!a||a.filesize)?"":"≈ ")+size(bytes(f)+(a?bytes(a):0));
}
let groups=[],chosen=0;
function render(k) {
  kind=k;
  const map=new Map();
  for(const f of available[k]){
    const key=k==="video"&&f.tier?"tier-"+f.tier:k==="video"&&f.height?label(f,k):f;
    if(!map.has(key))map.set(key,[]);
    map.get(key).push(f);
  }
  groups=[...map.values()];
  $("advanced").open=false;
  $("qualityLabel").textContent=k==="video"?"清晰度":"音质";
  document.querySelector(".switch").hidden=!available.video.length||!available.audio.length;
  for(const v of ["video","audio"]){
    $(v).classList.toggle("on",k===v);
    $(v).setAttribute("aria-pressed",String(k===v));
  }
  $("qualities").replaceChildren(...groups.map(([f],i)=>{
    const b=node("button","row");
    b.setAttribute("role","radio");
    const desc=node("span","desc");
    const name=node("strong","",label(f,k));
    desc.append(name,node("small","",brief(f,k)));
    b.title=join(label(f,k),note(f,k),f.format_note,f.format_id?"ID "+f.format_id:"");
    b.append(desc,node("span","size",estimate(f,companion(f,available.audio))),node("span","check"));
    b.onclick=()=>pick(i);
    b.onkeydown=e=>{
      if(e.key==="ArrowDown"||e.key==="ArrowUp"){
        e.preventDefault();const n=(i+(e.key==="ArrowDown"?1:-1)+groups.length)%groups.length;
        pick(n);$("qualities").children[n].focus();
      }
    };
    return b;
  }));
  $("qualities").scrollTop=0;pick(0);
}
function brief(f,k){
  if(k==="audio"||f.direct||f.record)return note(f,k);
  return join((f.ext||"").toUpperCase(),codec(f.vcodec),f.fps?Math.round(f.fps)+" fps":"",f.dynamic_range!=="SDR"?f.dynamic_range:"");
}
function pick(i){
  chosen=i;
  const group=groups[i];
  $("formatBox").hidden=group.length<2;
  $("format").replaceChildren(...group.map((f,n)=>new Option(join(note(f,kind),f.format_note,f.format_id?"#"+f.format_id:""),n)));
  [...$("qualities").children].forEach((b,n)=>{b.setAttribute("aria-checked",String(n===i));b.tabIndex=n===i?0:-1});
  selectFormat(0);
}
function selectFormat(n){
  selected=groups[chosen][n];
  paired=companion(selected,available.audio);
  $("audioBox").hidden=!paired||available.audio.length<2;
  $("advanced").hidden=$("audioBox").hidden&&$("formatBox").hidden;
  $("advanced").querySelector("summary").textContent=$("audioBox").hidden?"选择编码":$("formatBox").hidden?"选择音轨":"编码与音轨";
  const row=$("qualities").children[chosen];
  const list=$("qualities");
  const delta=row.getBoundingClientRect().top-list.getBoundingClientRect().top;
  if(delta<0)list.scrollTop+=delta;
  else if(delta+row.offsetHeight>list.clientHeight)list.scrollTop+=delta+row.offsetHeight-list.clientHeight;
  row.querySelector("small").textContent=brief(selected,kind);
  row.title=join(note(selected,kind),selected.format_note,selected.format_id?"ID "+selected.format_id:"");
  if(paired){
    $("track").replaceChildren(...available.audio.map((a,n)=>new Option(join(label(a,"audio"),note(a,"audio")),n)));
    $("track").value=String(available.audio.indexOf(paired));
  }
  summary();
}
function summary(){
  if(selected.record){
    $("notice").textContent=(source.recovered?"直链解析未成功，网页仍可播放。":"")+"按播放器画质实时重编码为 WebM，请保持播放。";
    $("download").querySelector("span").textContent=$("fromStart").checked?"从头实时保存":"从当前位置实时保存";
    return;
  }
  $("notice").textContent=selected.acodec==="none"&&!paired?"仅视频轨，下载后没有声音":!$("advanced").hidden?"":paired?"将自动合并视频和音频":selected.direct?"原文件将保存到 Edge 下载目录":"关闭弹窗后仍会继续下载";
  if(source.site==="bili"&&source.data?.missing)$("notice").textContent="缺少画质时，在 B 站选中该画质并播放，再重新扫描。";
  if(source.site==="bili"&&source.data?.access==="guest")$("notice").textContent="当前网页未识别到登录状态，请在这个标签页登录后重新扫描。";
  if(source.site==="bili"&&source.type==="page")$("notice").textContent=sources.some(x=>x.type==="player"&&x.id===source.id)?
    "此来源仅解析公开画质。会员画质请选「当前浏览器画质」。":"网页暂未返回可用音视频轨，当前只显示本机解析的公开画质。";
  $("download").querySelector("span").textContent="下载 "+label(selected,kind)+(kind==="video"?" 视频":" 音频");
  $("qualities").querySelector('[aria-checked="true"] .size').textContent=estimate(selected,paired);
}
async function download(){
  if(busy)return;
  busy=true;$("download").disabled=true;
  try{
    const f=selected,k=label(f,kind),fileTitle=cleanName(title)+" ["+k+"]";
    let payload={kind,title:fileTitle,url:source.url};
    if(f.record)Object.assign(payload,{op:"record",tabId:tab.id,index:source.index,doc:source.doc,src:source.src,title:fileTitle+" 实时保存",fromStart:$("fromStart").checked});
    else if(f.direct)Object.assign(payload,{op:"direct",ext:f.ext});
    else if(source.type==="player")Object.assign(payload,{op:"pair",site:source.site,ext:f.ext,url:f.url,audioUrl:paired?.url||"",
      backup:f.backups?.[0]||"",audioBackup:paired?.backups?.[0]||""});
    else {
      Object.assign(payload,{op:"grab",format:f.format_id,audio:paired?.format_id||"",referer:ref(source)});
      if(source.site==="yt"&&f.url&&(!paired||paired.url))Object.assign(payload,{track:f,sound:paired});
    }
    await msg("start",{payload,title,subtitle:join(k,note(f,kind))});
    switchView("tasks");
  }catch(e){toast(e.message)}
  finally{busy=false;$("download").disabled=false}
}
function taskRow(t){
  const row=node("div","job"),head=node("div","jobhead"),name=node("strong","",t.file||t.title);
  name.title=t.file||t.title;
  head.append(name);
  if(t.state==="running"){
    const cancel=node("button","text",t.record?"停止并保存":"取消");
    cancel.hidden=!!t.finishing;
    cancel.onclick=async()=>{try{await msg("cancel",{id:t.id});refreshJobs()}catch(e){toast(e.message)}};
    head.append(cancel);
  }else if(t.state==="done"){
    const show=node("button","text","已完成 ↗");
    show.onclick=async()=>{try{if(t.direct)await chrome.downloads.show(t.browserId);else await native({op:"open"})}catch(e){toast(e.message)}};
    head.append(show);
  }else head.append(node("span",t.state==="error"?"error":"",t.state==="error"?"下载失败":"已取消"));
  row.append(head,node("small","",join(t.subtitle,size(t.size))));
  if(t.state==="running"){
    const p=node("progress");p.max=100;if(isFinite(parseFloat(t.percent)))p.value=parseFloat(t.percent);
    row.append(p,node("small","",join(t.stage,t.percent,t.speed!=="Unknown"?t.speed:"",/^\d+:/.test(t.eta)?"剩余 "+t.eta:"")));
  }else if(t.state==="error")row.append(node("p","error",t.message));
  return row;
}
let refreshing=false,lastJobs="";
async function refreshJobs(){
  if(refreshing)return;
  refreshing=true;
  try{
    const rows=await msg("list");
    const count=rows.filter(t=>t.state==="running").length;
    $("count").hidden=!count;$("count").textContent=count;
    if(lastJobs===JSON.stringify(rows))return;
    lastJobs=JSON.stringify(rows);
    $("clear").hidden=!rows.some(t=>t.state!=="running");
    // Preserve focus and pending clicks on a running job when only progress changes.
    const list=$("taskList");
    const old=new Map([...list.children].map(el=>[el.dataset.id,el]));
    for(const [i,t] of rows.entries()){
      let row=old.get(String(t.id));
      if(row?.dataset.state==="running"&&t.state==="running"){
        const next=taskRow(t);
        row.querySelector("button").hidden=!!t.finishing;
        row.querySelector("progress").replaceWith(next.querySelector("progress"));
        row.lastElementChild.textContent=next.lastElementChild.textContent;
      }else{
        row=taskRow(t);
        row.dataset.id=t.id;row.dataset.state=t.state;
      }
      if(row!==list.children[i])list.insertBefore(row,list.children[i]||null);
    }
    while(list.children.length>rows.length)list.lastChild.remove();
    if(!rows.length){
      const empty=node("div","empty");
      const icon=document.querySelector("#prompt .visual").cloneNode(true);
      icon.classList.remove("busy");
      icon.querySelector("use").setAttribute("href","#save");
      empty.append(icon,node("strong","","还没有下载任务"),node("p","","回到当前网页，选择清晰度开始下载。"));
      $("taskList").append(empty);
    }
  }catch(e){toast(e.message)}
  finally{refreshing=false}
}
$("looks").onclick=()=>switchView(view==="appearance"?previous:"appearance");
$("help").onclick=$("status").onclick=()=>switchView(view==="guide"?guideReturn:"guide");
$("home").onclick=()=>switchView("panel");
$("return").onclick=()=>switchView(guideReturn);
$("history").onclick=()=>switchView("tasks");
$("refresh").onclick=async()=>{await status();await scan(true)};
$("probe").onclick=()=>$("probe").textContent==="重新扫描"?$("refresh").click():choose(+$("source").value,true);
$("source").onchange=e=>choose(+e.target.value);
$("fromStart").onchange=summary;
$("retryLink").onclick=()=>{const i=sources.findIndex(x=>x.site==="yt"&&["page","embedded"].includes(x.type));if(i>=0){$("source").value=String(i);choose(i,true)}};
for(const k of ["video","audio"])$(k).onclick=()=>render(k);
$("track").onchange=e=>{paired=available.audio[+e.target.value];summary()};
$("format").onchange=e=>selectFormat(+e.target.value);
$("download").onclick=download;
$("clear").onclick=async()=>{await msg("clear");refreshJobs()};
$("open").onclick=async()=>{try{if(ready)await native({op:"open"});else chrome.downloads.showDefaultFolder()}catch(e){toast(e.message)}};
export function init(tabId){
  fixedTab=tabId;
  refreshJobs();setInterval(refreshJobs,1000);
  prompt("正在查找视频","读取当前标签页的媒体信息…","",true);
  status().then(()=>scan());
}
