param(
  [Parameter(Mandatory=$true)][string]$Round,
  [string]$Mode = 'off',                                    # SML_AWRITE_MODE
  [string]$Inject = 'off',                                  # SML_AUDIO_LOSS_INJECT
  [int]$Seconds = 600,
  [ValidateSet('Release','Debug')][string]$Config = 'Release',
  [string]$Tag = ''
)
# 0.3-06s 起流脚本：唯一变量 = SML_AUDIO_LOSS_INJECT（丢包注入，仅 Debug/diagnostic 生效）
# Inject 取值：off | uniform:everyN:<N> | uniform:rate:<pct> | burst:<startMs>:<durMs>:<count>
# Release 下非 off 会被拒绝并打拒绝行（本脚本照样打印启动行，供取证）
$ev = 'D:\dev\SunMoonLink\docs\0.3-06-evidence'
$sm = "D:\dev\SunMoonLink\core\build\$Config\smcore.exe"
$hostIp = '10.126.126.22'
$stamp = (Get-Date).ToString('yyyyMMdd-HHmmss')
if (-not $Tag) { $Tag = $Round }

Get-Process smcore -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 1
# 主机 HTTP/TLS 首次请求偶发空响应（已知现象，非本卡变量）：--cancel 兼作预热，打不通就重试
for ($i = 0; $i -lt 6; $i++) {
  $out = (& $sm --cancel --host $hostIp 2>&1 | Out-String)
  if ($out -match 'status=200' -or $out -match '取消') { break }
  Start-Sleep -Seconds 3
}
Start-Sleep -Seconds 3
# 主机 HTTP 空闲后的第一个请求常被吞掉（本机实测：首读 0 字节，第二次才回 200）。
# 这里先用裸 socket 预热到有响应，再交给 smcore。
function Warm-Http([string]$ip, [int]$port) {
  try {
    $c = New-Object Net.Sockets.TcpClient
    $c.Connect($ip, $port)
    $s = $c.GetStream()
    $req = "GET /serverinfo HTTP/1.1`r`nHost: ${ip}:${port}`r`nUser-Agent: warmup`r`nConnection: close`r`n`r`n"
    $b = [Text.Encoding]::ASCII.GetBytes($req)
    $s.Write($b, 0, $b.Length); $s.Flush()
    $c.ReceiveTimeout = 4000
    $buf = New-Object byte[] 2048
    $n = 0
    try { $n = $s.Read($buf, 0, 2048) } catch { $n = -1 }
    $c.Close()
    return $n
  } catch { return -1 }
}
$warmTries = 0; $warmOk = 0
for ($i = 0; $i -lt 6; $i++) {
  $warmTries++
  if ((Warm-Http $hostIp 47989) -gt 0) { $warmOk++; break }
  Start-Sleep -Milliseconds 800
}

Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',"$ev\scripts\ping_along2.ps1",'-Out',"$ev\ping-$Round.log",'-Seconds',"$($Seconds+50)",'-Target',$hostIp) -WindowStyle Hidden
Start-Sleep -Seconds 1

$env:SML_AUDIO_DUMP = "$ev\$Round.pcm"
$env:SML_AWRITE_MODE = $Mode
$env:SML_AUDIO_LOSS_INJECT = $Inject
if ($Mode -eq 'async') { $env:SML_AWRITE_FILE = "$ev\$Round-awrite.log" } else { Remove-Item Env:\SML_AWRITE_FILE -ErrorAction SilentlyContinue }
$sa = @('--host',$hostIp,'--appid','1191261554','--width','1280','--height','720','--fps','30','--bitrate','1500','--init-stress','1','--seconds',"$Seconds")
# 起流也重试：serverinfo 空响应会直接失败，最多试 4 次
for ($k = 0; $k -lt 4; $k++) {
  Start-Process -FilePath $sm -ArgumentList $sa -RedirectStandardOutput "$ev\$Round-raw.log" -RedirectStandardError "$ev\$Round-err.log" -WindowStyle Hidden
  Start-Sleep -Seconds 14
  $log = ''
  try { $log = Get-Content "$ev\$Round-raw.log" -Raw -ErrorAction SilentlyContinue } catch { }
  if ($log -and ($log -notmatch '连不上|没有给出 RTSP 会话|未开始')) { break }
  Get-Process smcore -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 5
}
"round=$Round awrite=$Mode inject=$Inject config=$Config start=$stamp warmup=$warmTries/ok$warmOk pid=" + [string]((Get-Process smcore -ErrorAction SilentlyContinue).Id) + " now=" + (Get-Date).ToString('HH:mm:ss.fff')
"--- 启动行 ---"
# smcore 的 stdout 重定向到文件后是块缓冲，启动行可能要几十秒才刷出来；这里最多等 90 秒
$need = @('AUDIO awrite mode=', 'AUDIO lossinject mode=')
for ($i = 0; $i -lt 18; $i++) {
  $hit = @(Select-String -Path "$ev\$Round-raw.log" -Pattern 'AUDIO awrite mode=|AUDIO lossinject' -ErrorAction SilentlyContinue)
  $ok = 0
  foreach ($n in $need) { if ($hit | Where-Object { $_.Line -like "*$n*" }) { $ok++ } }
  if ($ok -eq $need.Count) { break }
  Start-Sleep -Seconds 5
}
Select-String -Path "$ev\$Round-raw.log" -Pattern 'AUDIO awrite mode=|AUDIO lossinject' | ForEach-Object { $_.Line }
