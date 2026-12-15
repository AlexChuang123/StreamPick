import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";

export const root = fileURLToPath(new URL("../", import.meta.url));
const key=JSON.parse(readFileSync(join(root,"extension/manifest.json"))).key;
export const id=createHash("sha256").update(Buffer.from(key,"base64")).digest("hex").slice(0,32).replace(/./g,x=>"abcdefghijklmnop"[parseInt(x,16)]);
export function host(data,progress=()=>{}) {
  return new Promise((resolve,reject)=>{
    const p=spawn(join(root,"native/StreamPick.exe"),["chrome-extension://"+id+"/"],{windowsHide:true});
    p.stderr.on("data",b=>console.error(b.toString()));
    p.on("error",reject);
    let pending=Buffer.alloc(0),last;
    p.stdout.on("data",buf=>{
      pending=Buffer.concat([pending,buf]);
      while(pending.length>=4 && pending.length>=4+pending.readUInt32LE(0)){
        let n=pending.readUInt32LE(0);
        last=JSON.parse(pending.subarray(4,4+n).toString());
        pending=pending.subarray(4+n);
        if(last.type==="progress")progress(last);
      }
    });
    const msg=Buffer.from(JSON.stringify(data));
    const header=Buffer.alloc(4);header.writeUInt32LE(msg.length);
    p.stdin.write(Buffer.concat([header,msg]));
    p.on("close",code=>last?resolve(last):reject(Error("No host response, code "+code)));
  });
}
