# 0.3-41 原型：编译虚拟显示特权助手（.NET Framework 4.8，csc 自带，无需额外运行时）
$ErrorActionPreference = 'Stop'
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$src = Join-Path $PSScriptRoot 'VddAssistant.cs'
$out = Join-Path $PSScriptRoot 'VddAssistant.exe'

& $csc /nologo /target:exe /platform:anycpu /optimize+ `
  /out:$out `
  /r:System.dll /r:System.Core.dll /r:System.ServiceProcess.dll /r:System.Security.dll `
  $src

if ($LASTEXITCODE -ne 0) { throw "csc 失败: $LASTEXITCODE" }
Get-Item $out | Select-Object FullName, Length, LastWriteTime
(Get-FileHash $out -Algorithm SHA256).Hash
