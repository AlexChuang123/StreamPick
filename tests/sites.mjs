// Run in a clean, temporary Edge configuration. No existing user's data is loaded.
import {createRequire} from "node:module";
import {join} from "node:path";
import {mkdirSync} from "node:fs";
import assert from "node:assert/strict";
import {root,id} from "./host.mjs";
const {chromium}=createRequire(import.meta.url)("playwright");
const dir=join(root,"extension"),build=join(root,"build");
mkdirSync(build,{recursive:true});
const ctx=await chromium.launchPersistentContext("",{channel:"msedge",headless:true,
  args:["--disable-extensions-except="+dir,"--load-extension="+dir,"--no-first-run"],viewport:{width:400,height:600},deviceScaleFactor:2});
try{
  ctx.setDefaultTimeout(15000);
  const web=ctx.pages()[0]||await ctx.newPage();
  const sw=ctx.serviceWorkers().find(w=>w.url().includes(id))||await ctx.waitForEvent("serviceworker",{predicate:w=>w.url().includes(id)});
  const errors=[];
  const open=async name=>{
    const p=ctx.waitForEvent("page");
    await sw.evaluate(()=>chrome.tabs.create({url:chrome.runtime.getURL("popup.html"),active:false}));
    const ui=await p;
    ui.on("pageerror",e=>errors.push(e.message));
    await ui.locator("#sourceBox:not([hidden]), #prompt:not([hidden]) .visual:not(.busy)").first().waitFor();
    await ui.waitForFunction(()=>!document.querySelector("#refresh").classList.contains("busy"),null,{timeout:42000});
    const report=await ui.evaluate(()=>({src:document.querySelector("#source")?.selectedOptions[0]?.textContent,
      rows:[...document.querySelectorAll(".row strong")].map(r=>r.innerText),msg:document.querySelector("#prompt").hidden?
      document.querySelector("#notice").textContent:document.querySelector("#promptText").textContent,height:document.body.offsetHeight}));
    console.log(name,report);
    await ui.waitForTimeout(250);
    await ui.locator("body").screenshot({path:join(build,name+".png")});
    return {ui,report};
  };
  const bili="https://www.bilibili.com/video/BV1GJ411x7h7/",yt="https://www.youtube.com/watch?v=jNQXAC9IVRw";
  if(process.argv.includes("--live")){
    for(const [link,name] of [[bili,"bili-live"],[yt,"youtube-live"]]){
      await web.goto(link,{waitUntil:"domcontentloaded",timeout:25000});
      await web.waitForTimeout(2800);
      const {ui,report}=await open(name);
      assert.ok(report.rows.length||report.msg);
      await ui.close();
    }
  }else{
    const fake="https://www.bilibili.com/video/BV1test0011/?p=2";
    const apiCalls=[];
    await web.route(fake,r=>r.fulfill({contentType:"text/html;charset=utf-8",body:'<title>分 P 测试</title><script>window.__INITIAL_STATE__={videoData:{title:"分集测试",bvid:"BV1test0011",pages:[{cid:101},{cid:102,part:"第二集"}]}};window.__playinfo__={data:{dash:{video:[{id:127,baseUrl:"https://example.bilivideo.com/101/clip.m4s"}]}}}</script>'}));
    await web.route("https://api.bilibili.com/**",route=>{
      const u=new URL(route.request().url());
      if(u.pathname==="/x/web-interface/nav")return route.fulfill({headers:{"Access-Control-Allow-Origin":"https://www.bilibili.com","Access-Control-Allow-Credentials":"true"},json:{code:0,data:{isLogin:true,vipStatus:1}}});
      apiCalls.push([u.pathname,u.searchParams.get("bvid"),u.searchParams.get("cid")]);
      const video=[120,116,112,80,64].map(q=>({id:q,width:q===120?3840:q===64?1280:1920,
        height:q===120?2160:q===64?720:1080,frameRate:q===116?"60000/1001":"30",codecs:"hev1",bandwidth:q*80000,
        baseUrl:"https://example.bilivideo.com/102/"+q+".m4s",backupUrl:["https://other.bilivideo.cn/102/"+q+".m4s"]}));
      video.push({...video[0],id:127,has_drm:true});
      return route.fulfill({headers:{"Access-Control-Allow-Origin":"https://www.bilibili.com","Access-Control-Allow-Credentials":"true"},
        json:{code:0,data:{accept_quality:[127,120,116,112,80,64],support_formats:video.map(v=>({quality:v.id,new_description:"档位"+v.id})),
        dash:{duration:128,video,audio:[{id:30280,bandwidth:192000,codecs:"mp4a",base_url:"https://example.bilivideo.com/102/audio.m4s"}]}}}});
    });
    await web.goto(fake);
    const b=await open("bili-test");
    assert.deepEqual(apiCalls,[["/x/player/playurl","BV1test0011","102"]]);
    assert.deepEqual(b.report.rows,["4K","1080p 60帧","1080p 高码率","1080p","720p"]);
    assert.match(b.report.src,/当前浏览器/);
    assert.match(b.report.src,/大会员/);
    assert.ok(b.report.height<=600);
    const columns=await b.ui.locator(".row").evaluateAll(rows=>rows.map(row=>{
      const x=s=>row.querySelector(s).getBoundingClientRect();
      return [x("small").left,x(".size").right,row.getBoundingClientRect().right-x(".check").right];
    }));
    assert.ok(columns.every(c=>c[0]===columns[0][0]&&c[1]===columns[0][1]&&c[2]>=10));
    await b.ui.emulateMedia({colorScheme:"dark"});
    await b.ui.waitForTimeout(250);
    await b.ui.locator("body").screenshot({path:join(build,"bili-test-dark.png")});
    await b.ui.locator(".row").nth(2).click();
    assert.match(await b.ui.locator("#download").innerText(),/高码率/);
    await b.ui.close();
    const ep="https://www.bilibili.com/bangumi/play/ep12345";
    await web.route(ep,r=>r.fulfill({contentType:"text/html;charset=utf-8",body:"<title>分集测试</title>"}));
    await web.route("https://api.bilibili.com/pgc/player/web/v2/playurl?*",r=>r.fulfill({
      headers:{"Access-Control-Allow-Origin":"https://www.bilibili.com","Access-Control-Allow-Credentials":"true"},
      json:{code:0,result:{video_info:{ep_id:12345,dash:{video:[{id:120,width:3840,height:2160,codecs:"hev1",
        base_url:"https://example.bilivideo.com/episode.m4s"}],audio:[]}}}}}));
    await web.goto(ep);
    const episode=await open("bili-episode");
    assert.deepEqual(episode.report.rows,["4K"]);await episode.ui.close();
    await web.route(yt,r=>r.fulfill({contentType:"text/html;charset=utf-8",body:'<title>延迟播放页</title><div id="movie_player"></div><script>const old={videoDetails:{videoId:"previous"}};document.getElementById("movie_player").getPlayerResponse=()=>old;setTimeout(()=>window.ytInitialPlayerResponse={videoDetails:{videoId:"jNQXAC9IVRw",lengthSeconds:83},playabilityStatus:{status:"OK"},streamingData:{formats:[{itag:18,width:640,height:360,mimeType:"video/mp4",url:"https://example.googlevideo.com/videoplayback"}]}},750)</script>'}));
    await web.goto(yt);
    const y=await open("youtube-test");
    assert.match(y.report.src,/当前播放器/);assert.deepEqual(y.report.rows,["360p"]);
    await y.ui.close();
    await web.evaluate(()=>{window.ytInitialPlayerResponse.streamingData={adaptiveFormats:[],serverAbrStreamingUrl:"fixture"}});
    await sw.evaluate(async()=>{
      const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
      await chrome.scripting.executeScript({target:{tabId:tab.id},world:"ISOLATED",func:()=>{
        globalThis.__streamPickResolved={id:"jNQXAC9IVRw",time:Date.now(),value:{meta:{id:"jNQXAC9IVRw",title:"本次网页缓存"},
          formats:[{format_id:"18",url:"https://example.googlevideo.com/videoplayback",protocol:"https",ext:"mp4",acodec:"mp4a",vcodec:"avc1",height:720,width:1280}]}};
      }});
    });
    const cached=await open("youtube-cache");
    assert.deepEqual(cached.report.rows,["720p"]);assert.equal(await cached.ui.locator("#title").innerText(),"本次网页缓存");
    await cached.ui.close();
  }
  assert.deepEqual(errors,[]);
}finally{await ctx.close()}
