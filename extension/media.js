export const HOST="local.streampick.edge";
export const supported=/^(mp4|m4v|webm|mov|flv|mkv|mka|aac|mp3|m4a|ogg|ogv|opus|wav|flac|weba|avi|wmv|3gp|mpeg|mpg|oga)$/i;
const audioExt=/^(mka|aac|m4a|mp3|ogg|opus|wav|flac|weba|oga)$/i;
const byType={"video/mp4":"mp4","video/x-m4v":"m4v","video/webm":"webm","video/quicktime":"mov",
  "video/x-flv":"flv","video/x-matroska":"mkv","audio/mp4":"m4a","audio/aac":"aac","audio/webm":"weba",
  "audio/ogg":"ogg","audio/mpeg":"mp3","audio/wav":"wav","audio/flac":"flac","video/ogg":"ogv"};
export function urlOf(value) {
  if(typeof value!=="string" || value.length>12500)return;
  try {const u=new URL(value); if(/^https?:$/.test(u.protocol)&&!u.username&&!u.password)return u;}catch{}
}
export function sitePage(value) {
  const u=urlOf(value);
  if(!u)return;
  if(/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/.test(u.hostname)){
    const id=u.hostname==="youtu.be"?u.pathname.split("/")[1]:u.pathname==="/watch"?u.searchParams.get("v"):u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]+)/)?.[1];
    if(/^[\w-]{11}$/.test(id||""))return {site:"yt",id,url:"https://www.youtube.com/watch?v="+id};
  }
  if(/(^|\.)bilibili\.com$/.test(u.hostname)){
    const ep=u.pathname.match(/^\/bangumi\/play\/(ep\d+)/)?.[1];
    if(ep)return {site:"bili",id:ep,url:"https://www.bilibili.com/bangumi/play/"+ep};
    const id=u.pathname.match(/^\/video\/(BV[\w]+|av\d+)/i)?.[1] || u.searchParams.get("bvid") ||
      (u.hostname==="player.bilibili.com"&&u.searchParams.has("aid")?"av"+u.searchParams.get("aid"):"");
    const p=u.searchParams.get("p")||u.searchParams.get("page");
    if(id && /^(BV[\w]+|av\d+)$/i.test(id))return {site:"bili",id,part:Number(p)||1,url:"https://www.bilibili.com/video/"+id+"/"+(/^\d+$/.test(p||"")?"?p="+p:"")};
  }
  if(u.hostname==="b23.tv")return {site:"bili",url:u.origin+u.pathname};
}
export function classify(value,contentType="",bytes=0) {
  const u=urlOf(value);
  if(!u)return;
  u.hash="";
  const mime=contentType.split(";")[0].trim().toLowerCase();
  const path=u.pathname.toLowerCase(), ext=path.split(".").pop();
  const base={url:u.href,bytes:+bytes||0};
  if(ext==="m3u8" || /mpegurl/.test(mime))return {...base,type:"HLS"};
  if(ext==="mpd" || mime==="application/dash+xml")return {...base,type:"DASH"};
  if(/(^|\.)googlevideo\.com$/.test(u.hostname) || /\.(?:m4s|m4f|ts|cmfv|cmfa|m4vfrag|vtt|srt|jpg|png|gif|html?)$/.test(path)
    || /(?:^|\/)(?:init(?:ialization)?|segment[-_]?\d+|chunk[-_]?\d+|frag[-_]?\d+|seg[-_]?\d+)\.(mp4|webm|m4a)/.test(path)
    || /^(?:text|image)\//.test(mime) || /(?:iso\.segment|mp2t|json)/.test(mime) || u.searchParams.has("bytestart"))return;
  const fileExt=supported.test(ext)?ext:byType[mime];
  if(!fileExt)return;
  return {...base,type:"file",ext:fileExt,kind:audioExt.test(fileExt)||mime.startsWith("audio/")?"audio":"video"};
}
export function responseSource(e) {
  if(e.tabId<0 || e.method!=="GET" || ![200,206,304].includes(e.statusCode))return;
  const header=name=>e.responseHeaders?.find(h=>h.name.toLowerCase()===name)?.value||"";
  const n=e.statusCode===206 ? header("content-range").split("/")[1] : header("content-length");
  return classify(e.url,header("content-type"),Number(n));
}
export function cleanName(value) {
  return String(value||"").replace(/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/g," ").trim().slice(0,100).replace(/^[. ]+|[. ]+$/g,"").replace(/^(con|aux|prn|nul|com\d|lpt\d)(\.|$)/i,"_$&")||"StreamPick";
}
export function codec(v="") {
  return /^av(c|c3)|h264/i.test(v)?"H.264":/^(hev|hvc|h265)/i.test(v)?"H.265":/^av01|^av1/i.test(v)?"AV1":/^vp0?9/i.test(v)?"VP9":/^mp4a/.test(v)?"AAC":v==="none"?"":String(v).split(".")[0].toUpperCase().slice(0,14);
}
export function size(n) {
  if(!(+n>0))return "";
  const i=Math.min(3,Math.max(0,Math.floor(Math.log2(n)/10)));
  return (n/1024**i).toFixed(i>1?1:0)+" "+["B","KB","MB","GB"][i];
}
export function clock(sec) {
  if(!(sec>=1 && isFinite(sec)))return "";
  const n=Math.floor(sec);
  return [Math.floor(n/3600)||null,Math.floor(n/60)%60,n%60].filter(x=>x!==null).map((x,i)=>i?String(x).padStart(2,"0"):x).join(":");
}
export function normalise(rows) {
  const all=rows.filter(f=>!f.has_drm && f.vcodec!=="images" && (f.vcodec!=="none" || f.acodec!=="none"));
  const audio=all.filter(f=>f.vcodec==="none").sort((a,b)=>(b.abr||b.tbr||0)-(a.abr||a.tbr||0));
  const video=all.filter(f=>f.vcodec!=="none" && !audioExt.test(f.ext)).sort((a,b)=>(b.tier||0)-(a.tier||0)||(b.height||0)-(a.height||0)||(b.fps||0)-(a.fps||0)||
    Number(codec(b.vcodec)==="H.264")-Number(codec(a.vcodec)==="H.264")||(b.tbr||0)-(a.tbr||0));
  for(const a of all)if(!video.includes(a)&&!audio.includes(a))audio.push(a);
  return {video,audio};
}
export function companion(v,audio) {
  if(v.acodec!=="none" || !audio.length)return;
  const preferred=v.ext==="webm"?["webm","weba"]:["m4a","mp4"];
  return audio.find(a=>preferred.includes(a.ext)&&(!a.language||!v.language||a.language===v.language))||audio.find(a=>preferred.includes(a.ext))||audio[0];
}
export function label(f,kind) {
  if(kind==="audio")return Math.round(f.abr||f.tbr||0)?Math.round(f.abr||f.tbr)+" kbps":"原始音质";
  if(f.quality)return f.quality;
  return f.height ? Math.round(Math.min(f.height,f.width||Infinity))+"p" : f.format_note||"原始画质";
}
export function directTitle(s) {
  try{return decodeURIComponent(new URL(s.url).pathname.split("/").pop()).slice(0,90)||new URL(s.url).hostname;}catch{return "媒体文件"}
}
// Runs on demand in the isolated extension world. Return media metadata only.
export function scanDocument() {
  const media=Array.from(document.querySelectorAll("video,audio")).slice(0,40);
  const sources=[];
  for(const el of media){
    if(el.mediaKeys)continue;
    const current=el.currentSrc||el.src;
    for(const url of [current,...Array.from(el.querySelectorAll("source"),e=>e.src)]){
      if(!url || !/^https?:/.test(url))continue;
      sources.push({url:url.slice(0,12501),current:url===current,playing:!el.paused&&url===current,
        duration:el.duration||0,width:url===current?el.videoWidth:0,height:url===current?el.videoHeight:0,
        kind:el.localName==="audio"?"audio":"video"});
    }
  }
  const yt=/(^|\.)(youtube\.com|youtube-nocookie\.com)$/.test(location.hostname);
  const playable=Array.from(document.querySelectorAll("video")).slice(0,30).map((v,index)=>({
    index,width:v.videoWidth,height:v.videoHeight,duration:v.duration,src:v.currentSrc,paused:v.paused,primary:v.matches(".html5-main-video"),
    ok:v.captureStream&&(!v.paused||yt)&&!v.ended&&v.videoWidth>0&&!v.mediaKeys&&Number.isFinite(v.duration)&&v.duration>0&&!!v.currentSrc&&v.currentSrc.length<12500&&
      (!yt||(!v.closest(".ad-showing,.ad-interrupting")&&v.getBoundingClientRect().width>0))
  })).filter(v=>v.ok);
  return {url:location.href,hasVideo:!!media.length,locked:media.some(e=>!!e.mediaKeys),sources,playable,
    manifests:performance.getEntriesByType("resource").map(x=>x.name).filter(v=>/\.(m3u8|mpd)(?:\?|$)/i.test(v)).slice(-32)};
}
// Read only media options matching this video. A SPA can expose the response
// for the previous video on one player object and the current one on another.
export function playerTracks(site,id) {
  if(site!=="yt"||!/(^|\.)(youtube\.com|youtube-nocookie\.com)$/.test(location.hostname))return;
  if(document.querySelector("video")?.mediaKeys)return;
  const player=document.getElementById("movie_player");
  const get=fn=>{try{return fn()}catch{}};
  const sources=[get(()=>player?.getPlayerResponse?.()),get(()=>document.querySelector("ytd-watch-flexy")?.playerData),
    get(()=>document.querySelector("ytd-player")?.getPlayer?.()?.getPlayerResponse?.()),window.ytInitialPlayerResponse];
  const current=sources.filter(r=>r?.videoDetails?.videoId===id);
  if(!current.length)return;
  const good=current.filter(r=>r?.playabilityStatus?.status==="OK"&&!r.videoDetails.isLive);
  if(!good.length)return {formats:[],issue:current[0].playabilityStatus?.status==="LOGIN_REQUIRED"?"login":"unavailable"};
  if(good[0].streamingData?.drmFamilies?.length)return {formats:[],issue:"drm"};
  const meta=good[0].videoDetails;
  const formats=new Map();
  let streaming=false;
  for(const resp of good){
    const data=resp.streamingData||{};
    if(data.drmFamilies?.length)continue;
    streaming=streaming||!!data.serverAbrStreamingUrl;
    for(const f of [...(data.formats||[]),...(data.adaptiveFormats||[])].slice(0,240)){
      if(!f?.url||f.url.length>12500||f.drmFamilies?.length||f.drmTrackType||f.cipher||f.signatureCipher||f.isDrc||f.isSabr)continue;
      const url=get(()=>new URL(f.url));
      if(!url||!/(^|\.)googlevideo\.com$/.test(url.hostname)||url.protocol!=="https:"||url.username||url.password||url.port)continue;
      const expire=Number(url.searchParams.get("expire"));
      if(expire>0&&expire<Date.now()/1000+15)continue;
      const mime=String(f.mimeType||"");
      if(!/^(?:audio|video)\/(?:mp4|webm)/.test(mime))continue;
      const v=mime.startsWith("video"),c=mime.match(/codecs="([^"]+)"/)?.[1]?.split(/,\s*/)||[];
      const key=String(f.itag)+"-"+(f.audioTrack?.id||"");
      if(formats.has(key))continue;
      formats.set(key,{url:url.href,format_id:String(f.itag),height:+f.height,width:+f.width,fps:+f.fps,filesize:+f.contentLength,tbr:+f.bitrate/1000,
        ext:mime.includes("webm")?"webm":v?"mp4":"m4a",vcodec:v?c[0]:"none",acodec:v?c[1]||"none":c[0],language:String(f.audioTrack?.displayName||"").slice(0,24)});
    }
  }
  return {formats:[...formats.values()],duration:+meta.lengthSeconds,title:String(meta.title||"").slice(0,180),
    issue:formats.size?"":streaming?"stream":"pending",playable:true};
}
