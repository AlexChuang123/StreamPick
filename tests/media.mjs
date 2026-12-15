import {execFileSync} from "node:child_process";
import {createReadStream,mkdirSync,existsSync,statSync,writeFileSync} from "node:fs";
import {randomBytes} from "node:crypto";
import {join,basename} from "node:path";
import {createServer} from "node:http";
import {root} from "./host.mjs";
export const dir=join(root,"build","fixture");
export function make() {
  mkdirSync(dir,{recursive:true});
  const ff=(...args)=>execFileSync(join(root,"tools","ffmpeg.exe"),["-hide_banner","-loglevel","error","-y",...args],{windowsHide:true,cwd:dir});
  ff("-f","lavfi","-i","testsrc2=size=640x360:rate=25:duration=4","-f","lavfi","-i","sine=frequency=440:duration=4","-c:v","libopenh264","-b:v","600k","-g","25","-c:a","aac","-movflags","+faststart","sample.mp4");
  ff("-i","sample.mp4","-vf","scale=320:180","-c:v","libopenh264","-b:v","220k","-g","25","-c:a","copy","low.mp4");
  ff("-i","sample.mp4","-i","low.mp4","-map","0:v","-map","0:a","-map","1:v","-map","1:a","-c","copy","-f","hls","-hls_time","1","-hls_list_size","0","-master_pl_name","stream.m3u8","-var_stream_map","v:0,a:0 v:1,a:1","track%v.m3u8");
  writeFileSync(join(dir,"test.key"),randomBytes(16));
  writeFileSync(join(dir,"key-info"),"test.key\ntest.key\n");
  ff("-i","sample.mp4","-c","copy","-f","hls","-hls_time","1","-hls_list_size","0","-hls_key_info_file","key-info","signed.m3u8");
  ff("-i","sample.mp4","-i","low.mp4","-map","0:v","-map","1:v","-map","0:a","-c","copy","-f","dash","-seg_duration","1","-adaptation_sets","id=0,streams=v id=1,streams=a","stream.mpd");
}
export async function server({segmentDelay=0}={}) {
  const s=createServer((q,r)=>{
    let name=basename(new URL(q.url,"http://localhost").pathname);
    if(name==="index.html"){
      r.setHeader("Content-Type","text/html;charset=utf-8");
      return r.end('<meta charset="utf-8"><title>春日漫游 · 下载测试</title><video controls muted autoplay src="sample.mp4"></video><script>fetch("stream.m3u8");fetch("stream.mpd")</script>');
    }
    const file=join(dir,name);
    if(!name||!existsSync(file)||!statSync(file).isFile()){r.writeHead(404);return r.end()}
    const mime={mp4:"video/mp4",mpd:"application/dash+xml",m3u8:"application/vnd.apple.mpegurl",ts:"video/mp2t",m4s:"video/iso.segment"};
    const n=statSync(file).size;
    r.setHeader("Content-Type",mime[name.split(".").at(-1)]||"application/octet-stream");
    r.setHeader("Content-Length",n);r.setHeader("Cache-Control","no-cache");
    const send=()=>{if(!r.destroyed)createReadStream(file).pipe(r)};
    if(segmentDelay&&name.endsWith(".ts"))setTimeout(send,segmentDelay);
    else send();
  });
  await new Promise(ok=>s.listen(0,"127.0.0.1",ok));
  return {s,url:"http://127.0.0.1:"+s.address().port+"/"};
}
