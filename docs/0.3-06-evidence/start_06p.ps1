param(
  [Parameter(Mandatory=$true)][string]$Round,
  [Parameter(Mandatory=$true)][string]$Mode,          # off | async | sync | silent | bogus(任意未知值)
  [int]$Seconds = 720,
  [ValidateSet('Release','Debug')][string]$Config = 'Release',
  [string]$Tag = ''
)
# 0.3-06p 起流脚本：唯一变量 = SML_AWRITE_MODE，构建档位由 -Config 决定
# release 允许 off|async（sync 会被拒绝并落回 off）；diagnostic(Debug) 允许三档
$ev = 'D:\dev\SunMoonLink\docs\0.3-06-evidence'
$sm = "D:\dev\SunMoonLink\core\build\$Config\smcore.exe"
$hostIp = '10.126.126.22'
$stamp = (Get-Date).ToString('yyyyMMdd-HHmmss')
if (-not $Tag) { $Tag = $Round }

Get-Process smcore -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 1
& $sm --cancel --host $hostIp 2>&1 | Out-Null
Start-Sleep -Seconds 3

Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',"$ev\scripts\ping_along2.ps1",'-Out',"$ev\ping-$Round.log",'-Seconds',"$($Seconds+50)",'-Target',$hostIp) -WindowStyle Hidden
Start-Sleep -Seconds 1

$env:SML_AUDIO_DUMP = "$ev\$Round.pcm"
$env:SML_AWRITE_MODE = $Mode
if ($Mode -eq 'async') { $env:SML_AWRITE_FILE = "$ev\$Round-awrite.log" } else { Remove-Item Env:\SML_AWRITE_FILE -ErrorAction SilentlyContinue }
$sa = @('--host',$hostIp,'--appid','1191261554','--width','1280','--height','720','--fps','30','--bitrate','1500','--init-stress','1','--seconds',"$Seconds")
Start-Process -FilePath $sm -ArgumentList $sa -RedirectStandardOutput "$ev\$Round-raw.log" -RedirectStandardError "$ev\$Round-err.log" -WindowStyle Hidden
Start-Sleep -Seconds 12
"round=$Round mode=$Mode config=$Config start=$stamp pid=" + [string]((Get-Process smcore -ErrorAction SilentlyContinue).Id) + " now=" + (Get-Date).ToString('HH:mm:ss.fff')
"--- 启动行 ---"
Select-String -Path "$ev\$Round-raw.log" -Pattern 'awrite' | ForEach-Object { $_.Line }
