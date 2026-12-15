import {HOST} from "./media.js";
export function native(params,onProgress,signal) {
  return new Promise((resolve,reject)=>{
    const port=chrome.runtime.connectNative(HOST);
    let finished=false;
    function abort(){
      if(finished)return;
      finished=true;
      try{port.postMessage({op:"cancel"})}catch{}
      reject(Error("已取消"));
    }
    port.onDisconnect.addListener(()=>{
      const hint=chrome.runtime.lastError?.message||"";
      signal?.removeEventListener("abort",abort);
      if(!finished)reject(Error(/not found|forbidden|specified native|failed to start/i.test(hint)
        ?"本机助手未连接，请运行安装包中的「安装助手.cmd」。"
        :"本机助手连接中断，请检查安装目录和工具文件。"));
    });
    port.onMessage.addListener(m=>{
      if(finished)return;
      if(m.type==="progress"){onProgress?.(m);return}
      finished=true;
      if(m.type==="error")reject(Error(m.message));else resolve(m);
    });
    signal?.addEventListener("abort",abort,{once:true});
    port.postMessage(params);
  });
}
