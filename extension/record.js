// Executed in the isolated world of the one frame chosen by the user.
// No screen, microphone, tab audio or other document is captured.
export async function recordElement(index,token,expected,fromStart=false,pageUrl=""){
  const video=document.querySelectorAll("video")[index];
  if(!video||video.currentSrc!==expected||video.ended||!video.videoWidth||!Number.isFinite(video.duration))return "请先播放点播视频，再重新扫描。";
  if(video.mediaKeys||!video.captureStream||!globalThis.MediaRecorder)return "此播放器不允许实时保存。";
  const yt=/(^|\.)(youtube\.com|youtube-nocookie\.com)$/.test(location.hostname);
  const id=href=>{const url=new URL(href);return url.searchParams.get("v")||url.pathname};
  const changed=()=>video.currentSrc!==expected||video.mediaKeys||!video.isConnected||
    (yt&&(id(location.href)!==id(pageUrl)||video.closest(".ad-showing,.ad-interrupting")));
  if(changed())return "视频已变化或正在播放广告，请重新扫描。";
  const wasPlaying=!video.paused;
  if(fromStart){
    if(!video.seekable.length||video.seekable.start(0)>0.5)return "当前视频无法跳回开头，请从当前位置保存。";
    video.pause();
    try{
      if(video.currentTime>0.04){
        video.currentTime=0;
        const start=Date.now();
        while(video.seeking&&Date.now()-start<5500)await new Promise(ok=>setTimeout(ok,60));
      }
      if(changed()||video.seeking||video.currentTime>0.5)throw Error();
    }catch{
      if(wasPlaying&&!changed())video.play().catch(()=>{});
      return "未能跳回开头，请在网页手动定位后重新扫描。";
    }
  }
  let stream,recorder;
  try{
    stream=video.captureStream();
    if(!stream.getVideoTracks().length)throw Error();
    const audio=stream.getAudioTracks().length>0;
    const mimeType=["vp9","vp8"].map(c=>"video/webm;codecs="+c+(audio?",opus":"")).find(MediaRecorder.isTypeSupported.bind(MediaRecorder));
    if(!mimeType)throw Error();
    recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:Math.min(20000000,Math.max(2500000,video.videoWidth*video.videoHeight*5)),audioBitsPerSecond:160000});
  }catch{
    stream?.getTracks().forEach(t=>t.stop());
    if(fromStart&&wasPlaying&&!changed())video.play().catch(()=>{});
    return "浏览器不允许保存此视频流。请尝试原始文件或网页解析。";
  }
  const port=chrome.runtime.connect({name:token}),events=new AbortController(),signal=events.signal;
  const on=(target,name,fn)=>target.addEventListener(name,fn,{signal});
  const post=m=>{try{port.postMessage(m)}catch{}};
  let chain=Promise.resolve(),end=false,stopped=false,pending=0;
  function release(){
    events.abort();
    stream.getTracks().forEach(t=>t.stop());
  }
  function fail(reason){
    if(end)return;
    end=true;
    post({error:reason});
    if(recorder.state!=="inactive")recorder.stop();
    release();
  }
  function stop(){
    if(stopped||end)return;
    stopped=true;
    if(recorder.state!=="inactive")recorder.stop();
  }
  on(video,"pause",()=>{if(recorder.state==="recording"&&!video.ended)recorder.pause()});
  on(video,"playing",()=>{if(recorder.state==="paused")recorder.resume()});
  on(video,"ended",stop);on(video,"emptied",stop);on(window,"pagehide",stop);
  on(video,"encrypted",()=>fail("检测到内容保护，已停止。"));
  on(video,"timeupdate",()=>{if(changed())stop()});
  on(recorder,"error",()=>fail("浏览器编码失败，请尝试其他视频来源。"));
  on(recorder,"dataavailable",e=>{
    if(end||!e.data.size)return;
    pending+=e.data.size;
    if(pending>32*1024*1024){fail("磁盘写入过慢，请降低播放画质或清理磁盘空间。");return}
    chain=chain.then(async()=>{
      for(let offset=0;offset<e.data.size&&!end;offset+=384*1024){
        const blob=e.data.slice(offset,offset+384*1024);
        const data=await new Promise((ok,bad)=>{
          const reader=new FileReader();
          reader.onload=()=>ok(reader.result.split(",")[1]);reader.onerror=bad;reader.readAsDataURL(blob);
        });
        if(!end)post({data,bytes:blob.size,position:video.currentTime,total:video.duration});
      }
    }).catch(()=>fail("无法读取媒体片段。"));
  });
  on(recorder,"stop",()=>{
    release();
    chain.then(()=>{if(!end){end=true;post({finish:true})}});
  });
  port.onMessage.addListener(m=>{
    if(m.start&&!end&&recorder.state==="inactive"){
      if(changed()){fail("视频已变化，请重新扫描。");return}
      try{
        recorder.start(900);
        if(video.paused)video.play().catch(()=>fail("浏览器未允许自动播放，请先在网页播放。"));
      }catch{fail("无法启动实时保存。")}
    }
    if(m.stop)stop();
    if(m.bytes)pending=Math.max(0,pending-m.bytes);
  });
  port.onDisconnect.addListener(()=>{stop();end=true;release()});
  return null;
}
