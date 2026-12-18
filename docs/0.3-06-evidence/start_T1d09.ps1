$ev = 'D:\dev\SunMoonLink\docs\0.3-06-evidence'
$sm = 'D:\dev\SunMoonLink\core\build\Release\smcore.exe'
Get-Process smcore -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 1
& $sm --cancel --host 10.126.126.22 2>&1 | Out-Null
Start-Sleep -Seconds 3
Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',"$ev\scripts\ping_along2.ps1",'-Out',"$ev\ping-T1d09.log",'-Seconds','700','-Target','10.126.126.22') -WindowStyle Hidden
Start-Sleep -Seconds 1
$env:SML_AUDIO_DUMP = "$ev\T1d09.pcm"
$sa = @('--host','10.126.126.22','--appid','1191261554','--width','1920','--height','1080','--fps','30','--bitrate','4000','--init-stress','1','--seconds','600')
Start-Process -FilePath $sm -ArgumentList $sa -RedirectStandardOutput "$ev\T1d09-raw.log" -RedirectStandardError "$ev\T1d09-err.log" -WindowStyle Hidden
Start-Sleep -Seconds 40
"smcore=" + [string]((Get-Process smcore -ErrorAction SilentlyContinue).Id) + " now=" + (Get-Date).ToString('HH:mm:ss')
