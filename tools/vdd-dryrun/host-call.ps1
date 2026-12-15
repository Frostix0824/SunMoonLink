<#
  0.3-42 小工具：带客户端证书调 host 的 /sml/vdd/* 接口（Windows 自带 curl 是 schannel，喂 PEM 私钥会 SEC_E_INTERNAL_ERROR，所以走 openssl s_client）

    .\host-call.ps1 -Path /sml/vdd/status
    .\host-call.ps1 -Path /sml/vdd/prepare -Method POST -Body '{"mode":"dryrun"}'
    .\host-call.ps1 -Path /sml/vdd/clear-manual -Method POST -Body '{"reason":"收尾"}'
#>
param(
  [Parameter(Mandatory = $true)][string]$Path,
  [string]$Method = 'GET',
  [string]$Body = '',
  [int]$Port = 47984,
  [string]$CertPath = 'C:\Users\26736\AppData\Local\SunMoonLink\client.crt',
  [string]$KeyPath = 'C:\Users\26736\AppData\Local\SunMoonLink\client.key',
  [string]$OpenSsl = 'D:\dev_fork\toolchain\msys64\ucrt64\bin\openssl.exe',
  [hashtable]$Headers = @{}
)
$ErrorActionPreference = 'Stop'
$len = [Text.Encoding]::UTF8.GetByteCount($Body)
$extra = ''
foreach ($k in $Headers.Keys) { $extra += "$k`: $($Headers[$k])`r`n" }
$req = "$Method $Path HTTP/1.1`r`nHost: 127.0.0.1`r`nContent-Type: application/json`r`nContent-Length: $len`r`nConnection: close`r`n$extra`r`n$Body"
$raw = ($req | & $OpenSsl s_client -quiet -connect "127.0.0.1:$Port" -cert $CertPath -key $KeyPath -servername 127.0.0.1 2>$null | Out-String)
$idx = $raw.IndexOf("`r`n`r`n")
if ($idx -lt 0) { $raw.Trim(); exit 1 }
$head = ($raw.Substring(0, $idx) -split "`r`n")[0]
$text = $raw.Substring($idx + 4).Trim()
($head + ' ' + $text)
