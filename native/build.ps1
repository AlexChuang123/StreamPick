$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
Push-Location $PSScriptRoot
try {
    & $compiler /nologo /target:exe /platform:x64 /optimize+ /reference:System.Web.Extensions.dll /out:StreamPick.exe Host.cs
    if ($LASTEXITCODE) { throw "本机助手编译失败" }
} finally { Pop-Location }
