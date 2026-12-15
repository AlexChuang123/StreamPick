using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using Map = System.Collections.Generic.Dictionary<string,object>;

static class Host {
    const string Origin = "chrome-extension://hfecomdkgngoapkpjkigbagkpblndcjb/";
    static readonly string Tools = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, @"..\tools"));
    static readonly Stream Input = Console.OpenStandardInput(), Output = Console.OpenStandardOutput();
    static readonly Encoding Utf = new UTF8Encoding(false);
    static readonly Regex FormatId = new Regex(@"^[a-zA-Z0-9_.:-]{1,96}$");
    static readonly Regex AllowedExt = new Regex(@"^\.(mp4|m4a|webm|mov|flv|mkv|mka|opus|ogg|ogv|mp3|wav|aac|flac|weba|ts|m4v|3gp|avi|wmv|mpeg|mpg|asf|alac|oga|m2ts)$",RegexOptions.IgnoreCase);
    static string Work;
    static IntPtr Job;
    static volatile HttpWebRequest request;
    [DllImport("kernel32.dll")] static extern IntPtr CreateJobObject(IntPtr attr, string name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int type, IntPtr data, uint length);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("shell32.dll")] static extern int SHGetKnownFolderPath(ref Guid id, uint flags, IntPtr token, out IntPtr path);

    static string Downloads() {
        var id = new Guid("374DE290-123F-4565-9164-39C4925E467B");
        IntPtr ptr;
        string folder;
        if (SHGetKnownFolderPath(ref id, 0, IntPtr.Zero, out ptr) == 0) {
            folder = Marshal.PtrToStringUni(ptr);
            Marshal.FreeCoTaskMem(ptr);
        } else folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
        return Path.Combine(folder, "StreamPick");
    }
    static void AttachJob() {
        // JOBOBJECT_EXTENDED_LIMIT_INFORMATION on x64. Terminate children when the port is closed.
        Job = CreateJobObject(IntPtr.Zero,null);
        var p = Marshal.AllocHGlobal(144);
        try {
            Marshal.Copy(new byte[144],0,p,144);
            Marshal.WriteInt32(p,16,0x2000);
            if (Job==IntPtr.Zero || !SetInformationJobObject(Job,9,p,144))
                throw new Exception("系统无法建立下载进程组。");
        } finally { Marshal.FreeHGlobal(p); }
    }
    static void Cancel() {
        try {TerminateJobObject(Job,1);} catch {}
        try {if(request!=null)request.Abort();} catch {}
        for(int n=0;Work!=null && n<8;n++) {
            try {if(Directory.Exists(Work))Directory.Delete(Work,true);break;} catch {Thread.Sleep(100);}
        }
        Environment.Exit(0);
    }
    static byte[] Read(int count) {
        if(count < 1 || count > 786432) throw new Exception("请求大小无效");
        byte[] data=new byte[count];
        for (int i=0,n; i<count; i+=n) {
            n=Input.Read(data,i,count-i);
            if (n==0) throw new EndOfStreamException();
        }
        return data;
    }
    static void Send(object data) {
        lock(Output) {
            byte[] bytes = Utf.GetBytes(new JavaScriptSerializer().Serialize(data));
            if (bytes.Length > 1000000) throw new Exception("清晰度列表过长，请尝试单独的播放源。");
            Output.Write(BitConverter.GetBytes(bytes.Length),0,4);
            Output.Write(bytes,0,bytes.Length);
            Output.Flush();
        }
    }
    static string S(Map m,string key) {
        object v;
        return m.TryGetValue(key,out v) && v!=null ? v.ToString() : "";
    }
    static Uri Url(string s) {
        Uri u;
        if (s.Length > 12500 || Regex.IsMatch(s,@"[\x00-\x20""\\]") || !Uri.TryCreate(s,UriKind.Absolute,out u)
            || !(u.Scheme=="https" || u.Scheme=="http") || u.UserInfo.Length>0 || u.Host.Length==0)
            throw new Exception("只支持有效的 HTTP 或 HTTPS 视频地址。");
        return u;
    }
    static bool Domain(Uri u,string domain) {
        return u.Host==domain || u.Host.EndsWith("."+domain,StringComparison.OrdinalIgnoreCase);
    }
    static string Quote(string s) {
        // Pass every argument through CreateProcess without invoking a shell.
        return "\"" + Regex.Replace(s, @"(\\*)(""|$)",m=>m.Groups[1].Value+m.Groups[1].Value+(m.Groups[2].Value==""?"":"\\\"")) + "\"";
    }
    static string HumanError(string message) {
        if (Regex.IsMatch(message,"not a bot|confirm you|sign in|login required|use --cookies|requires authentication",RegexOptions.IgnoreCase))
            return "网站要求本机解析器验证身份，这不代表网页已退出登录。请在网页播放视频后重新扫描。";
        if (Regex.IsMatch(message,"DRM|protected by|encrypted with",RegexOptions.IgnoreCase))
            return "视频受 DRM 保护，无法下载。";
        if (Regex.IsMatch(message,"403|410 Gone|Forbidden|expired",RegexOptions.IgnoreCase))
            return "播放链接被拒绝或已过期，请刷新视频页，播放后再试。";
        if (Regex.IsMatch(message,"Unsupported URL|No video formats|not a valid URL",RegexOptions.IgnoreCase))
            return "暂未解析到视频。请先播放，再从视频来源中选择 MP4、HLS 或 DASH。";
        if (Regex.IsMatch(message,"Requested format is not available",RegexOptions.IgnoreCase))
            return "这档画质已不可用，请重新解析后选择其他画质。";
        if (Regex.IsMatch(message,"timed out|timeout|Unable to download|connection refused|Network is unreachable",RegexOptions.IgnoreCase))
            return "连接视频站点失败，请检查本机网络后重试。";
        message=Regex.Replace(message,@"https?://\S+","[网址]");
        message=Regex.Replace(message,@"[\x00-\x1f]+"," ").Trim();
        return message.Length==0 ? "没有取得可用视频。" : message.Substring(0,Math.Min(message.Length,280));
    }
    static void Run(string exe,List<string> args,Action<string> output,int seconds,string stdin=null) {
        var start=new ProcessStartInfo(Path.Combine(Tools,exe+".exe"),string.Join(" ",args.Select(Quote))) {
            UseShellExecute=false, CreateNoWindow=true, WorkingDirectory=Tools, RedirectStandardOutput=true,
            RedirectStandardError=true, RedirectStandardInput=true, StandardOutputEncoding=Utf, StandardErrorEncoding=Utf
        };
        start.EnvironmentVariables["PYTHONIOENCODING"]="utf-8";
        start.EnvironmentVariables["DENO_NO_UPDATE_CHECK"]="1";
        start.EnvironmentVariables["PATH"]=Tools+";"+Environment.SystemDirectory+";"+Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        string error="";
        Exception parseFailure=null;
        using(var p=new Process{ StartInfo=start }) {
            p.OutputDataReceived+=(sender,e)=>{ if(e.Data!=null && parseFailure==null) try{output(e.Data);}catch(Exception x){parseFailure=x;} };
            p.ErrorDataReceived+=(sender,e)=>{ if(!String.IsNullOrWhiteSpace(e.Data)) error=e.Data; };
            p.Start();
            if(!AssignProcessToJobObject(Job,p.Handle) && !p.HasExited) {
                p.Kill();
                throw new Exception("无法管理下载进程。");
            }
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
            if(stdin!=null){
                var bytes=Utf.GetBytes(stdin);
                p.StandardInput.BaseStream.Write(bytes,0,bytes.Length);
            }
            p.StandardInput.Close();
            if(!p.WaitForExit(seconds*1000)) {
                try {TerminateJobObject(Job,1);}catch{}
                throw new Exception("操作超时，请检查网络或更换视频来源。");
            }
            p.WaitForExit();
            if(parseFailure!=null) throw parseFailure;
            if(p.ExitCode!=0) throw new Exception(HumanError(error));
        }
    }
    static List<string> Common(Map m) {
        var args=new List<string>{"--ignore-config","--no-plugin-dirs","--no-remote-components","--no-cache-dir",
            "--no-playlist","--playlist-items","1","--encoding","utf-8","--no-color","--no-js-runtimes","--js-runtimes",
            "deno:"+Path.Combine(Tools,"deno.exe"),"--ffmpeg-location",Tools,"--socket-timeout","15",
            "--retries","2","--extractor-retries","1","--fragment-retries","3","--abort-on-unavailable-fragments",
            "--match-filter","!is_live & !is_upcoming","--windows-filenames"};
        if(S(m,"referer")!="") args.AddRange(new[]{"--referer",Url(S(m,"referer")).GetLeftPart(UriPartial.Authority)+"/"});
        return args;
    }
    static bool ReusableTrack(Map f) {
        string mode=S(f,"protocol");
        Uri u;
        try {u=Url(S(f,"url"));} catch {return false;}
        if(u.Scheme!="https"||!u.IsDefaultPort||!Domain(u,"googlevideo.com"))return false;
        if(mode=="https")return u.AbsolutePath=="/videoplayback" && !Regex.IsMatch(u.Query,@"[?&]range=",RegexOptions.IgnoreCase);
        return (mode=="m3u8_native"||mode=="m3u8") && u.AbsolutePath.StartsWith("/api/manifest/hls",StringComparison.OrdinalIgnoreCase);
    }
    static void Inspect(Map m) {
        var json=new JavaScriptSerializer {MaxJsonLength=8388608};
        var args=Common(m);
        var page=Url(S(m,"url"));
        bool youtube=Domain(page,"youtube.com")||Domain(page,"youtu.be")||Domain(page,"youtube-nocookie.com");
        // Return only complete, direct media links from the successful YouTube probe.
        // The popup holds these in memory, so choosing a format doesn't require a second extraction.
        string fields="format_id,width,height,ext,filesize,filesize_approx,tbr,abr,fps,format_note,language,acodec,vcodec,has_drm,dynamic_range,protocol";
        if(youtube)fields+=",url";
        args.AddRange(new[]{"--simulate","--print","META%(.{id,title,duration,live_status})j",
            "--print","ROWS%(formats.:.{"+fields+"})j","--",page.AbsoluteUri});
        Map meta=null;
        Map[] rows=null;
        Run("yt-dlp",args,line=>{
            if(line.StartsWith("META") && meta==null) meta=json.Deserialize<Map>(line.Substring(4));
            if(line.StartsWith("ROWS") && rows==null && line[4]=='[') rows=json.Deserialize<Map[]>(line.Substring(4));
        },85);
        if(meta==null) throw new Exception("未发现可下载的点播内容，暂不录制直播。");
        if(rows==null) rows=new Map[0];
        var formats=rows.Where(f=>FormatId.IsMatch(S(f,"format_id")) &&
            (S(f,"has_drm")=="" || S(f,"has_drm")=="False") && AllowedExt.IsMatch("."+S(f,"ext"))
            && !(S(f,"acodec")=="none" && S(f,"vcodec")=="none")).ToArray();
        if(rows.Length>0 && formats.Length==0) throw new Exception("没有可用的未受保护音视频轨。");
        int budget=650000;
        foreach(Map f in formats) {
            int cost=Utf.GetByteCount(json.Serialize(S(f,"url")));
            if(!youtube || cost>budget || !ReusableTrack(f))f.Remove("url");
            else budget-=cost;
        }
        Send(new {type="result",meta,formats});
    }
    static Map SelectedTrack(Map m,string key,string format) {
        Map track=m.ContainsKey(key)?m[key] as Map:null;
        if(track==null||!ReusableTrack(track)||!AllowedExt.IsMatch("."+S(track,"ext"))||S(track,"format_id")!=format)
            throw new Exception("媒体地址失效，请重新扫描。");
        // Reconstruct a minimal yt-dlp format. Do not trust filenames, headers,
        // downloader options or postprocessor fields from a browser message.
        var clean=new Map();
        foreach(string field in new[]{"format_id","url","protocol","ext","vcodec","acodec"})
            if(S(track,field)!="")clean[field]=S(track,field);
        return clean;
    }
    static string Grab(Map m) {
        string fmt=S(m,"format"),audio=S(m,"audio");
        if(!FormatId.IsMatch(fmt) || (audio!="" && !FormatId.IsMatch(audio))) throw new Exception("无效的画质编号。");
        var args=Common(m);
        args.AddRange(new[]{"--no-simulate","--no-overwrites","--newline","--progress","--progress-delta","0.5",
            "--progress-template","download:SP|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s|%(info.format_id)s",
            "--print","after_move:FILE%(filepath)s","-N","4","--merge-output-format","mp4/mkv",
            "-f",fmt+(audio==""?"":"+"+audio),"-P",Work,"-o","clip.%(ext)s"});
        var page=Url(S(m,"url"));
        string stdin=null;
        if(m.ContainsKey("track") && Domain(page,"youtube.com")) {
            var formats=new List<Map>{SelectedTrack(m,"track",fmt)};
            if(audio!="")formats.Add(SelectedTrack(m,"sound",audio));
            stdin=new JavaScriptSerializer().Serialize(new {id="clip",title="clip",webpage_url=page.AbsoluteUri,
                extractor="generic",extractor_key="Generic",formats});
            args.AddRange(new[]{"--load-info-json","-"});
        } else args.AddRange(new[]{"--",page.AbsoluteUri});
        string result=null;
        Run("yt-dlp",args,line=>{
            if(line.StartsWith("FILE")) result=line.Substring(4);
            if(line.StartsWith("SP|")) {
                var part=line.Split('|');
                if(part.Length>=5) Send(new {type="progress",percent=part[1].Trim(),speed=part[2].Trim(),
                    eta=part[3].Trim(),stage=part[4]==audio?"下载音轨":"正在下载"});
            }
        },86400,stdin);
        if(result==null) throw new Exception("没有生成文件。请检查画质是否依然可用。");
        return result;
    }

    static void GetTrack(string url, string path, bool bili, string stage) {
        Uri current=Url(url);
        for(int i=0;i<4;i++) {
            bool allowed=bili ? Domain(current,"bilivideo.com") || Domain(current,"bilivideo.cn") || Domain(current,"bilibili.com")
                              : Domain(current,"googlevideo.com");
            if(!allowed || !current.IsDefaultPort || current.Scheme!="https") throw new Exception("播放器地址不在支持的范围内。");
            var req=(HttpWebRequest)WebRequest.Create(current);
            request=req;
            req.Referer=bili ? "https://www.bilibili.com/" : "https://www.youtube.com/";
            req.UserAgent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0";
            req.Timeout=25000;
            req.ReadWriteTimeout=35000;
            req.AllowAutoRedirect=false;
            using(var res=(HttpWebResponse)req.GetResponse()) {
                if ((int)res.StatusCode>=300 && (int)res.StatusCode<400) {
                    current=new Uri(current,res.Headers["Location"]);
                    continue;
                }
                bool fullRange=res.StatusCode==HttpStatusCode.PartialContent && res.ContentLength>0 &&
                    res.Headers["Content-Range"]=="bytes 0-"+(res.ContentLength-1)+"/"+res.ContentLength;
                if((res.StatusCode!=HttpStatusCode.OK&&!fullRange) || res.ContentType.StartsWith("text/")) throw new Exception("播放器未返回完整媒体，请刷新重试。");
                long total=res.ContentLength, n=0;
                byte[] buf=new byte[131072];
                var clock=Stopwatch.StartNew();
                long next=0;
                using(var stream=res.GetResponseStream())
                using(var file=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                    int r;
                    while ((r=stream.Read(buf,0,buf.Length))>0) {
                        file.Write(buf,0,r);
                        n+=r;
                        if(clock.ElapsedMilliseconds>=next) {
                            next=clock.ElapsedMilliseconds+450;
                            Send(new {type="progress",stage,percent=total>0?((double)n*100/total).ToString("0.0",System.Globalization.CultureInfo.InvariantCulture)+"%":"",
                                speed=String.Format("{0:0.0} MB/s",n/1048576.0/Math.Max(0.1,clock.Elapsed.TotalSeconds))});
                        }
                    }
                }
                if(n==0 || (total>=0 && total!=n)) throw new Exception("媒体接收不完整，请重新下载。");
                return;
            }
        }
        throw new Exception("播放链接重定向次数过多。");
    }
    static void ReadTrack(Map m,string field,string alternate,string path,bool bili,string stage) {
        try {GetTrack(S(m,field),path,bili,stage);}
        catch(Exception err) {
            if(!bili||S(m,alternate)==""||!(err is WebException || err is IOException))throw;
            if(File.Exists(path))File.Delete(path);
            Send(new {type="progress",stage="切换到备用媒体地址"});
            GetTrack(S(m,alternate),path,bili,stage);
        }
    }
    static string Pair(Map m) {
        bool bili=S(m,"site")=="bili", pair=S(m,"audioUrl")!="";
        string ext="."+S(m,"ext");
        if (!AllowedExt.IsMatch(ext)) throw new Exception("媒体格式无效。");
        string first=Path.Combine(Work,"track"+ext);
        string second=Path.Combine(Work,"audio.bin");
        ReadTrack(m,"url","backup",first,bili,"正在下载");
        if(!pair) return first;
        ReadTrack(m,"audioUrl","audioBackup",second,bili,"下载音轨");
        Send(new {type="progress",stage="合并音视频"});
        string output=Path.Combine(Work,ext==".webm"? "clip.mkv":"clip.mp4");
        Run("ffmpeg", new List<string>{"-nostdin","-hide_banner","-loglevel","error","-n",
            "-protocol_whitelist","file","-i",first,
            "-protocol_whitelist","file","-i",second,"-map","0:v:0","-map","1:a:0",
            "-c","copy",output},s=>{},3600);
        return output;
    }
    static string Record() {
        string raw=Path.Combine(Work,"input.webm"),dest=Path.Combine(Work,"clip.webm");
        var json=new JavaScriptSerializer();
        using(var output=new FileStream(raw,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
            Send(new {type="ready"});
            while(true) {
                var frame=json.Deserialize<Map>(Utf.GetString(Read(BitConverter.ToInt32(Read(4),0))));
                if(S(frame,"op")=="finish")break;
                if(S(frame,"op")!="chunk")throw new Exception("实时保存已停止。");
                var bytes=Convert.FromBase64String(S(frame,"data"));
                output.Write(bytes,0,bytes.Length);
                Send(new {type="ack",bytes=output.Length});
            }
            if(output.Length==0)throw new Exception("未收到媒体，请先播放视频再开始实时保存。");
        }
        Send(new {type="progress",stage="正在整理文件"});
        Run("ffmpeg",new List<string>{"-nostdin","-hide_banner","-loglevel","error","-n","-protocol_whitelist","file",
            "-f","matroska","-i",raw,"-map","0:v:0","-map","0:a:0?","-c","copy",dest},s=>{},3600);
        return dest;
    }
    static void Publish(string file,Map m) {
        file=Path.GetFullPath(file);
        string ext=Path.GetExtension(file);
        if(!String.Equals(Path.GetDirectoryName(file),Work,StringComparison.OrdinalIgnoreCase) ||
            !AllowedExt.IsMatch(ext) || !File.Exists(file) || new FileInfo(file).Length==0)
            throw new Exception("没有找到完整的音视频文件。");
        Send(new {type="progress",stage="校验文件"});
        bool video=false,audio=false;
        Run("ffprobe",new List<string>{"-v","error","-protocol_whitelist","file","-show_entries","stream=codec_type","-of","csv=p=0",file},
            s=>{if(s.StartsWith("video")) video=true; if(s.StartsWith("audio")) audio=true;},90);
        if((S(m,"kind")=="audio" && !audio) || (S(m,"kind")=="video" && !video) ||
            ((S(m,"audio")!="" || S(m,"audioUrl")!="") && !audio) || (!audio && !video))
            throw new Exception("保存结果缺少所选的音轨或视频轨，请换一个来源。");
        string name=Regex.Replace(S(m,"title"),@"[<>:""/\\|?*\x00-\x1f\u202a-\u202e\u2066-\u2069%]"," ").Trim(' ','.');
        if(name.Length>92) name=name.Substring(0,92).TrimEnd(' ','.');
        if(name.Length==0) name="StreamPick";
        if(Regex.IsMatch(name,@"^(con|prn|aux|nul|com\d|lpt\d)(\.|$)",RegexOptions.IgnoreCase)) name="_"+name;
        string dest=null;
        for(int i=0;i<1000;i++) {
            dest=Path.Combine(Downloads(),name+(i==0?"":" ("+i+")")+ext);
            try {File.Move(file,dest);break;}
            catch(IOException) { if(!File.Exists(dest)||i==999) throw; }
        }
        Send(new {type="done",file=Path.GetFileName(dest),size=new FileInfo(dest).Length});
    }
    static int Setup(bool remove) {
        const string name="local.streampick.edge";
        string subkey=@"Software\Microsoft\Edge\NativeMessagingHosts\"+name;
        string dir=AppDomain.CurrentDomain.BaseDirectory;
        string path=Path.Combine(dir,name+".json");
        string extension=Path.GetFullPath(Path.Combine(dir,@"..\extension"));
        string current=Microsoft.Win32.Registry.GetValue(@"HKEY_CURRENT_USER\"+subkey,"","") as string;
        if(remove) {
            if (String.Equals(current,path,StringComparison.OrdinalIgnoreCase)) {
                Microsoft.Win32.Registry.CurrentUser.DeleteSubKey(subkey,false);
                File.Delete(path);
                Console.WriteLine("已取消本机助手注册。请在 Edge 的扩展管理页移除拾流。下载的文件会保留。");
            } else Console.WriteLine("本目录没有注册的助手，无需卸载。");
            return 0;
        }
        foreach(var tool in new[]{"yt-dlp","ffmpeg","ffprobe","deno"})
            if(!File.Exists(Path.Combine(Tools,tool+".exe"))) throw new Exception("缺少 "+tool+"，请完整解压安装包。");
        if(!File.Exists(Path.Combine(extension,"manifest.json"))) throw new Exception("找不到 extension 目录。");
        var conf=new {name,description="StreamPick native video helper",path=Path.Combine(dir,"StreamPick.exe"),
                      type="stdio",allowed_origins=new[]{Origin}};
        File.WriteAllText(path,new JavaScriptSerializer().Serialize(conf),Utf);
        using(var k=Microsoft.Win32.Registry.CurrentUser.CreateSubKey(subkey)) k.SetValue("",path);
        Console.WriteLine("拾流本机助手已就绪。请勿移动或删除此目录。");
        Console.WriteLine("在 Edge 地址栏打开 edge://extensions/ ，开启开发人员模式，选择加载解压缩的扩展。");
        Console.WriteLine("选择文件夹  "+extension);
        Console.WriteLine("打开视频，按 Alt + Shift + V 选择清晰度。");
        return 0;
    }
    static void Main(string[] argv) {
        if(argv.Length==1 && (argv[0]=="--register" || argv[0]=="--unregister")) {
            try {Environment.ExitCode=Setup(argv[0]=="--unregister");}
            catch(Exception e){Console.Error.WriteLine(e.Message); Environment.ExitCode=1;}
            return;
        }
        if(argv.Length==0 || argv[0]!=Origin) return;
        try {
            var m=new JavaScriptSerializer().Deserialize<Map>(Utf.GetString(Read(BitConverter.ToInt32(Read(4),0))));
            string op=S(m,"op");
            if(op=="open") {
                Directory.CreateDirectory(Downloads());
                Process.Start(new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe"),Quote(Downloads())){UseShellExecute=false});
                Send(new {type="done"});return;
            }
            foreach(string file in new[]{"yt-dlp","ffmpeg","ffprobe","deno"})
                if(!File.Exists(Path.Combine(Tools,file+".exe"))) throw new Exception("缺少 "+file+"，请重新解压完整安装包。");
            if(op=="ping") {Send(new {type="ready",folder=Downloads(),version="1.1.0"});return;}
            AttachJob();
            if(op!="record") {
                var monitor=new Thread(()=>{try{Input.ReadByte();}catch{} Cancel();});
                monitor.IsBackground=true;
                monitor.Start();
            }
            ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
            if(op=="probe") { Inspect(m);return; }
            if(op!="grab" && op!="pair" && op!="record") throw new Exception("不支持的操作");
            Work=Path.Combine(Downloads(),".part-"+Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(Work);
            Publish(op=="grab"?Grab(m):op=="record"?Record():Pair(m),m);
        } catch(Exception e) {
            try{ Send(new {type="error",message=HumanError(e.Message)}); }catch{}
        } finally {
            if(Work!=null) try { Directory.Delete(Work,true); } catch{}
        }
    }
}
