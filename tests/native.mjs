import assert from "node:assert/strict";
import {execFileSync,execFile} from "node:child_process";
import {join} from "node:path";
import {unlinkSync} from "node:fs";
import {root,host} from "./host.mjs";
import {make,server} from "./media.mjs";
make();
const {folder}=await host({op:"ping"});
assert.ok(folder);
for (let bad of [{op:"probe",url:"file:///C:/secret"},{op:"grab",url:"https://example.test/",format:"0 & 1"},{op:"pair",url:"https://bilivideo.com.example.test/a",site:"bili",ext:"mp4"}]) {
  assert.equal((await host(bad)).type,"error");
}
const invalid=await host({op:"grab",url:"https://www.youtube.com/watch?v=ABCDEFG1234",format:"137",
  track:{format_id:"137",url:"https://googlevideo.com.example.test/videoplayback",protocol:"https",ext:"mp4"}});
assert.match(invalid.message,/媒体地址/);
const {s,url}=await server();
try{
  // The same minimal format schema passed to yt-dlp through stdin by Host.Grab.
  for(const [name,protocol] of [["sample.mp4","https"],["track0.m3u8","m3u8_native"]]){
    const input={id:"clip",title:"clip",extractor:"generic",extractor_key:"Generic",webpage_url:"https://example.invalid/",
      formats:[{format_id:"18",url:url+name,ext:"mp4",acodec:"mp4a",vcodec:"avc1",protocol}]};
    const path=join(root,"build","check-"+Date.now()+".mp4");
    await new Promise((resolve,reject)=>{
      const p=execFile(join(root,"tools","yt-dlp.exe"),["--ignore-config","--no-plugin-dirs","--no-playlist","--no-simulate",
        "--match-filter","!is_live & !is_upcoming","-f","18","--ffmpeg-location",join(root,"tools"),"-o",path,"--load-info-json","-"],
        {windowsHide:true,timeout:18000},(err,out,stderr)=>err?reject(Error(stderr)):resolve());
      p.stdin.end(JSON.stringify(input));
    });
    const summary=execFileSync(join(root,"tools","ffprobe.exe"),["-v","error","-show_entries","stream=codec_type","-of","csv=p=0",path],{windowsHide:true,encoding:"utf8"});
    unlinkSync(path);
    assert.match(summary,/audio/);assert.match(summary,/video/);
    console.log("Reused selection",protocol,"OK");
  }
  for(const name of ["sample.mp4","stream.m3u8","stream.mpd","signed.m3u8"]){
    const src=url+name, r=await host({op:"probe",url:src});
    console.log(name,r.meta||r,r.formats?.map(x=>[x.format_id,x.height,x.vcodec,x.acodec]));
    assert.equal(r.type,"result");
    const rows=r.formats, video=rows.filter(x=>x.vcodec!=="none"), audio=rows.find(x=>x.vcodec==="none");
    if(name.startsWith("stream"))assert.deepEqual(video.map(x=>x.height).sort(),[180,360]);
    if(name==="stream.mpd")assert.ok(audio);
    for (const v of [...video,...(audio?[audio]:[])]) {
      const title="StreamPick 测试 "+Date.now(),kind=v.vcodec==="none"?"audio":"video";
      const task=await host({op:"grab",url:src,title,format:v.format_id,audio:v.acodec==="none"?audio?.format_id:"",kind},e=>process.stdout.write((e.percent||e.stage)+" "));
      console.log(task);assert.equal(task.type,"done");
      const out=join(folder,task.file);assert.ok(task.file.startsWith(title));
      try{
        let info=JSON.parse(execFileSync(join(root,"tools","ffprobe.exe"),["-v","error","-show_entries","stream=codec_type,height:format=duration","-of","json",out],{windowsHide:true}));
        assert.ok(info.streams.some(x=>x.codec_type==="audio"));
        if(kind==="video")assert.equal(info.streams.find(x=>x.codec_type==="video").height,v.height||360);
        assert.ok(+info.format.duration>3.8);
      }finally{unlinkSync(out)}
    }
  }
}finally{s.close()}
console.log("Native tests passed");
