$ev = 'D:\dev\SunMoonLink\docs\0.3-06-evidence'
$sm = 'D:\dev\SunMoonLink\core\build\Release\smcore.exe'
Get-Process smcore -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 1
& $sm --cancel --host 10.126.126.22 2>&1 | Out-Null
Start-Sleep -Seconds 2
Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',"$ev\scripts\ping_along2.ps1",'-Out',"$ev\ping-T1d07.log",'-Seconds','620','-Target','10.126.126.22') -WindowStyle Hidden
Start-Sleep -Seconds 1
$sa = @('--host','10.126.126.22','--appid','1191261554','--width','1280','--height','720','--fps','30','--bitrate','1500','--init-stress','1','--seconds','600')
Start-Process -FilePath $sm -ArgumentList $sa -RedirectStandardOutput "$ev\T1d07-raw.log" -RedirectStandardError "$ev\T1d07-err.log" -WindowStyle Hidden
Start-Sleep -Seconds 20
"smcore=" + [string]((Get-Process smcore -ErrorAction SilentlyContinue).Id) + " now=" + (Get-Date).ToString('HH:mm:ss')
"raw=" + (Get-Item "$ev\T1d07-raw.log" -ErrorAction SilentlyContinue).Length
