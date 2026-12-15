<p align="center"><img src="extension/icon128.png" alt="" width="76"></p>

<h1 align="center">拾流 · StreamPick</h1>

<p align="center">在 Microsoft Edge 中发现当前网页的视频，选择画质或音轨，保存到本机。</p>
<p align="center">A video downloader for Microsoft Edge with quality selection and local audio/video merging.</p>

<p align="center">
  <a href="https://github.com/AlexChuang123/StreamPick/releases/latest"><strong>下载 Windows x64 版</strong></a> ·
  <a href="#安装">安装说明</a> ·
  <a href="#常见问题">常见问题</a> ·
  <a href="https://github.com/AlexChuang123/StreamPick/issues">反馈问题</a>
</p>

<p align="center">
  <img src="docs/浅色.png" width="42%" alt="B 站画质列表示例，含 4K、1080p 60 帧和高码率选项">
  &nbsp;
  <img src="docs/深色外观.png" width="44%" alt="深色外观与液态玻璃强度设置">
</p>

<p align="center"><sub>左图使用模拟的 B 站播放数据。实际画质取决于当前视频和网页返回的音视频轨。</sub></p>

## 使用方式

播放视频几秒，按 **Alt + Shift + V** 打开拾流。一个页面有多个视频时，从标题下方选择来源。选好清晰度后点下载，或者切换到「仅音频」。

| 功能 | 能做什么 |
| --- | --- |
| 网页识别 | 从播放器和媒体请求中发现直链、HLS 和 DASH 播放列表。 |
| 画质选择 | 分列 4K、60 帧、高码率等可用档位。相同画质下可选编码和配对音轨。 |
| 本机合并 | 分离的音频和视频交给 FFmpeg 在电脑上合并。普通文件直链由 Edge 下载。 |
| 实时保存 | 在播放器允许捕获时，从开头或当前进度实时编码为 WebM。 |
| 任务管理 | 查看进度、取消下载、停止录制或定位文件。普通下载可关闭面板，保持 Edge 运行即可。 |
| 外观 | 自动、浅色和深色模式。液态玻璃滑杆从透明调至加深色调，默认 40%，可降低透明度。 |

[网页浮层](docs/网页浮层.png) · [深色清晰度列表](docs/深色.png) · [浅色外观设置](docs/外观.png)

## 安装

适用于 **Windows 10 / 11 x64**，需要 Microsoft Edge 和 .NET Framework 4.8。当前通过开发人员模式加载。

1. 在 [Releases](https://github.com/AlexChuang123/StreamPick/releases/latest) 的 **Assets** 下下载文件名以 `Windows-x64.zip` 结尾的完整包。GitHub 自动生成的 Source code 压缩包缺少本机助手和外部工具。
2. 完整解压到准备长期保留的文件夹。双击 `安装助手.cmd`，在当前 Windows 用户下注册本机助手。
3. 在 Edge 地址栏打开 `edge://extensions/`，开启「开发人员模式」，点击「加载解压缩的扩展」，选择解压后的 `StreamPick/extension` 文件夹。
4. 刷新已打开的视频网页，点击工具栏的拾流图标或使用快捷键。若快捷键被占用，请在 `edge://extensions/shortcuts` 中修改。

解压后打开 `开始使用.html` 可以复制扩展目录。升级前先等任务结束，将新版解压到原目录，重新加载扩展并刷新网页。若移动过文件夹，请重新注册助手并加载新路径。

## 常见问题

**B 站有大会员，为什么有些画质没列出？**

先在同一标签页登录并播放，在拾流中选择「B 站 · 当前浏览器画质」。如果缺少某档，在网站播放器中切换到该档、播放几秒，再点拾流右上角的刷新按钮。「本机公开解析」只获取公开画质。会员播放资格不保证存在可保存的完整媒体链接。

**YouTube 提示需要登录怎么办？**

先确认网页能播放，再重新扫描。拾流会检查当前播放器，并短暂复用同一页面已解析的地址。若直链仍要求验证，可在播放器允许捕获时选择「实时保存」。录制需要持续播放，切换页面、刷新或关闭原标签页可能中断任务。

**下载的视频在哪里？**

本机任务默认保存到 Windows 下载目录下的 `StreamPick` 文件夹。普通直链使用 Edge 配置的下载目录。点击「下载任务」中的「已完成」可定位文件。清除任务记录会保留成品。

**如何更新或卸载？**

网站改版后，可在任务结束时运行 `更新解析器.cmd` 更新 yt-dlp。卸载时先在 Edge 中移除扩展，再运行 `卸载助手.cmd`。已下载的文件会保留。

## 权限与隐私

- 网站访问和网络请求权限用于发现媒体。打开拾流时会扫描当前标签页。候选链接及任务记录仅保留在浏览会话中，外观偏好保存在本机。
- B 站查询使用网页已有的登录会话。扩展不导出登录 Cookie。本机助手通过 Edge Native Messaging 通信，按需访问源站和媒体服务。
- 仅保存你有权保存的内容。拾流不解除 DRM，不绕过登录、会员或地区限制，不支持专门的直播录制。可用画质及下载结果受站点策略影响。
- 反馈问题时，请移除账号、Cookie、带签名的媒体地址和本机路径。

## 开发与验证

- [extension](extension) 包含 Manifest V3 扩展、媒体识别逻辑和界面，可以直接加载。
- [native](native) 包含 C# 助手源码。在 Windows PowerShell 中运行 `.\native\build.ps1` 编译。将完整发布包中的 `tools` 文件夹放在仓库根目录下，再运行安装助手。
- [tests](tests) 包含单元测试、本地样片测试、Edge 集成测试和界面测试。使用 Node.js 24，浏览器测试另需 Edge、可解析的 Playwright 模块及已注册的本机助手。

```powershell
node tests/unit.mjs
node tests/native.mjs
node tests/edge.mjs
node tests/sites.mjs
node tests/glass.mjs
```

[完整使用说明](使用说明.txt) · [组件来源、版本及许可证](docs/组件来源.txt)

发布包中的 yt-dlp、FFmpeg、Deno 与 Inter 字体分别适用各自的许可证。项目与 Microsoft、Apple、YouTube 和哔哩哔哩无隶属或背书关系。
