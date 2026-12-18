param(
  [Parameter(Mandatory=$true)][string]$Round,
  [Parameter(Mandatory=$true)][ValidateSet('sync','silent','async')][string]$Mode,
  [int]$Seconds = 900
)
# 0.3-06o 第 1 步起流脚本：唯一变量 = SML_AWRITE_MODE
# 用法：powershell -File start_06o.ps1 -Round T1e01B -Mode silent -Seconds 900
$ev = 'D:\dev\SunMoonLink\docs\0.3-06-evidence'
$sm = 'D:\dev\SunMoonLink\core\build\Release\smcore.exe'
$hostIp = '10.126.126.22'
$stamp = (Get-Date).ToString('yyyyMMdd-HHmmss')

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
Start-Sleep -Seconds 25
"round=$Round mode=$Mode start=$stamp " + "pid=" + [string]((Get-Process smcore -ErrorAction SilentlyContinue).Id) + " now=" + (Get-Date).ToString('HH:mm:ss.fff')
