// Self-contained script executed on demand in the current Bilibili player.
// The browser attaches its first-party session to Bilibili's own API. No account
// cookie, session identifier, request headers or API response leave this frame.
export async function biliTracks(ref) {
  const loc=new URL(location.href);
  if(loc.protocol!=="https:"||!["www.bilibili.com","m.bilibili.com","player.bilibili.com","bilibili.com"].includes(loc.hostname))return;
  const episode=/^ep\d+$/.test(ref.id);
  const id=loc.pathname.match(/^\/(?:video|bangumi\/play)\/(BV[\w]+|av\d+|ep\d+)/i)?.[1]||
    loc.searchParams.get("bvid")||(loc.searchParams.get("aid")?"av"+loc.searchParams.get("aid"):"");
  const part=Number(loc.searchParams.get("p")||loc.searchParams.get("page")||1);
  if(!id||id!==ref.id||!Number.isInteger(part)||part<1||part>10000||part!==(ref.part||1))return;
  const digits=v=>/^[1-9]\d{0,19}$/.test(String(v))?String(v):"";
  const same=v=>v && (id===v.bvid || id==="av"+digits(v.aid));
  const state=window.__INITIAL_STATE__||{}, video=state.videoData;
  const getCid=v=>digits(v?.pages?.[part-1]?.cid)||(part===1?digits(v?.cid):"");
  const query=id.startsWith("av")?{aid:id.slice(2)}:{bvid:id};
  const api=async (path,params,timeout=3600)=>{
    try{
      const url=new URL(path,"https://api.bilibili.com");
      if(url.origin!=="https://api.bilibili.com"||url.username||url.password)return;
      if(params)url.search=new URLSearchParams(params).toString();
      const res=await fetch(url.href,{method:"GET",credentials:"include",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(timeout)});
      if(res.ok)return await res.json();
    }catch{}
  };
  // A page transition may have left stale global state. Bound all lookups to
  // the current video and part rather than guessing a CID from a recent request.
  let cid="",pageTitle="";
  if(!episode){
    let v=same(video)?video:null;
    if(!v || !getCid(v)){
      const lookup=await api("/x/web-interface/view",query);
      if(lookup?.code===0&&same(lookup.data))v=lookup.data;
    }
    cid=getCid(v);
    if(!cid&&loc.hostname==="player.bilibili.com")cid=digits(loc.searchParams.get("cid"));
    if(!cid&&part===1&&same(state))cid=digits(state.cid);
    if(!cid)return {issue:"part",formats:[]};
    pageTitle=[v?.title,v?.pages?.length>1?"P"+part+" "+(v.pages[part-1]?.part||""):""].filter(Boolean).join(" · ").slice(0,180);
  }
  const playableInfo=x=>x?.result?.video_info||x?.data?.video_info||x?.data?.result?.video_info||x?.raw?.data?.video_info||
    x?.data?.dash&&x.data||x?.result?.dash&&x.result||x?.dash&&x;
  const flagged=v=>v===true||Number(v)>0||(typeof v==="string"&&/^(true|widevine|fairplay|playready)$/i.test(v));
  const protectedInfo=x=>[x?.is_drm,x?.drm_tech_type,x?.drm_type,x?.has_drm,x?.drm].some(flagged)||!!x?.contentProtection;
  const trial=x=>flagged(x?.is_preview)||flagged(x?.isPreview)||flagged(x?.is_trial);
  // Retry only the site's own read-only play request for the same part. The
  // original URL stays in the page, including parameters set by its player.
  const recent=performance.getEntriesByType("resource").reverse().find(entry=>{
    if(!entry.name.startsWith("https://api.bilibili.com/x/player/wbi/playurl?")||!cid)return false;
    const u=new URL(entry.name);
    if(u.searchParams.get("cid")!==cid)return false;
    if(query.bvid&&u.searchParams.has("bvid")&&u.searchParams.get("bvid")!==query.bvid)return false;
    return !query.aid||!u.searchParams.has("avid")||u.searchParams.get("avid")===query.aid;
  });
  const params={qn:127,fnver:0,fnval:4048,fourk:1};
  // Inspect only the login and membership flags, never user details.
  const account=window.top===window?api("/x/web-interface/nav",{},2200).then(r=>{
    const d=r?.data;
    if(d?.isLogin===false || r?.code===-101)return "guest";
    if(d?.isLogin!==true)return "";
    return Number(d.vipStatus??d.vip?.status)===1?"vip":"signed";
  }):Promise.resolve("");
  let response;
  if(episode)response=await api("/pgc/player/web/v2/playurl",{ep_id:id.slice(2),...params});
  else response=await api("/x/player/playurl",{...(query.aid?{avid:query.aid}:query),cid,...params});
  if(location.href!==loc.href)return {issue:"changed",formats:[]};
  const info=response?.code===0?playableInfo(response):null;
  const stored=episode?playableInfo(window.playurlSSRData):playableInfo(window.__playinfo__);
  const matches=x=>{
    if(!x?.dash || !Array.isArray(x.dash.video))return false;
    if(episode)return digits(x.ep_id||x.epid||state.epInfo?.id)===id.slice(2);
    if(digits(x.cid))return digits(x.cid)===cid;
    return x.dash.video.some(f=>String(f.baseUrl||f.base_url||"").includes("/"+cid+"/"));
  };
  const initial=matches(stored)?stored:null;
  const entries=[info,initial].filter(Boolean);
  const access=await account;
  const guards=[response?.result,response?.data,...entries];
  if(guards.some(protectedInfo)||document.querySelector("video")?.mediaKeys)return {issue:"drm",formats:[]};
  if(guards.some(trial))return {issue:"preview",formats:[]};
  if(recent && access!=="guest" && (!info?.dash?.video?.length||
    info.support_formats?.some?.(q=>q.quality>80&&!info.dash.video.some(f=>f.id===q.quality))||
    !info.dash.video.some(f=>f.id>80))){
    const latest=await api(recent.name,null,2800);
    const extra=latest?.code===0&&playableInfo(latest);
    if(extra?.dash && !protectedInfo(extra)&&!trial(extra))entries.unshift(extra);
  }
  if(location.href!==loc.href)return {issue:"changed",formats:[]};
  const safe=raw=>{
    if(typeof raw!=="string"||raw.length>12500)return;
    try{
      const url=new URL(raw.startsWith("//")?"https:"+raw:raw);
      if(!/(^|\.)(bilivideo\.(com|cn)|bilibili\.com)$/.test(url.hostname)||url.username||url.password||url.port||!/^https?:$/.test(url.protocol))return;
      url.protocol="https:";
      const expiry=Number(url.searchParams.get("deadline"));
      if(expiry>0 && expiry<Date.now()/1000+10)return;
      return url.href;
    }catch{}
  };
  const formats=new Map(),qualityNames=new Map();
  let duration=0;
  const tiers={127:"8K",126:"杜比视界",125:"HDR",120:"4K",116:"1080p 60帧",112:"1080p 高码率",100:"智能修复",80:"1080p",74:"720p 60帧",64:"720p",32:"480p",16:"360p"};
  for(const item of entries){
    const dash=item.dash;
    if(!dash||protectedInfo(dash))continue;
    if(cid&&digits(item.cid)&&digits(item.cid)!==cid)continue;
    if(episode && digits(item.ep_id||item.epid) && digits(item.ep_id||item.epid)!==id.slice(2))continue;
    for(const f of Array.isArray(item.support_formats)?item.support_formats:[]){
      const name=String(f.new_description||f.display_desc||f.format_description||"").slice(0,36);
      if(name)qualityNames.set(Number(f.quality),name);
    }
    duration=duration||Number(dash.duration)||Number(item.timelength||0)/1000;
    for(const kind of ["video","audio"]){
      const rows=Array.isArray(dash[kind])?dash[kind].slice(0,120):[];
      const v=kind==="video";
      for(const f of rows){
        if(!f||protectedInfo(f)||f.drm_info||!digits(f.id))continue;
        const alt=f.backupUrl||f.backup_url;
        const candidates=[f.baseUrl||f.base_url,...(Array.isArray(alt)?alt.slice(0,6):[])];
        const urls=[...new Set(candidates.map(safe).filter(Boolean))];
        if(!urls.length)continue;
        const qn=Number(f.id),codec=String(f.codecs||"").slice(0,50);
        const key=kind+"-"+qn+"-"+codec;
        if(formats.has(key))continue;
        const rate=String(f.frameRate||f.frame_rate||0).split("/");
        const name=qualityNames.get(qn);
        formats.set(key,{url:urls[0],backups:urls.slice(1,3),format_id:String(qn),height:Number(f.height)||0,width:Number(f.width)||0,
          tier:v?qn:0,quality:v?(tiers[qn]||name||""):"",format_note:v?name||tiers[qn]:"",fps:+rate[0]/(+rate[1]||1)||0,
          ext:v?"mp4":"m4a",tbr:Number(f.bandwidth||0)/1000,vcodec:v?codec:"none",acodec:v?"none":codec});
      }
    }
  }
  const rows=[...formats.values()];
  // Never advertise all accept_quality entries as available. Some are only menu labels.
  const knownTiers=rows.filter(f=>f.tier).map(f=>f.tier);
  if(!knownTiers.length)return {formats:[],access,issue:response?.code===-101?"login":"empty"};
  return {formats:rows,title:pageTitle,duration,access,session:!!info?.dash||!!recent,missing:[...qualityNames.keys()].some(q=>q>80&&!knownTiers.includes(q))};
}
