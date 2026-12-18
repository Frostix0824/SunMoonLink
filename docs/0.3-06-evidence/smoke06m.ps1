$ev = 'D:\dev\SunMoonLink\docs\0.3-06-evidence'
$sm = 'D:\dev\SunMoonLink\core\build\Release\smcore.exe'
Get-Process smcore -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 1
& $sm --cancel --host 10.126.126.22 2>&1 | Out-Null
Start-Sleep -Seconds 2
$env:SML_AUDIO_TRIM_TEST = '1'
$sa = @('--host','10.126.126.22','--appid','1191261554','--width','1280','--height','720','--fps','30','--bitrate','1500','--init-stress','1','--seconds','70')
Start-Process -FilePath $sm -ArgumentList $sa -RedirectStandardOutput "$ev\smoke06m.txt" -RedirectStandardError "$ev\smoke06m-err.txt" -WindowStyle Hidden
Start-Sleep -Seconds 75
"smcore=" + [string]((Get-Process smcore -ErrorAction SilentlyContinue).Id)
