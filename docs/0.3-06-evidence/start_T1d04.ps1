$ev = 'D:\dev\SunMoonLink\docs\0.3-06-evidence'
$sm = 'D:\dev\SunMoonLink\core\build\Release\smcore.exe'
Get-Process smcore -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
& $sm --cancel --host 10.126.126.22 2>&1 | Out-Null
Start-Sleep -Seconds 3
Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',(Join-Path $ev 'scripts\ping_along2.ps1'),'-Out',(Join-Path $ev 'ping-T1d04.log'),'-Seconds','900','-Target','10.126.126.22') -WindowStyle Hidden
Start-Sleep -Seconds 1
Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',(Join-Path $ev 'run_sess.ps1'),'-Name','T1d04','-Seconds','900') -WindowStyle Hidden
Start-Sleep -Seconds 40
"smcore: " + ((Get-Process smcore -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Id)@$($_.StartTime.ToString('HH:mm:ss'))" }) -join ',')
"raw=" + (Get-Item (Join-Path $ev 'T1d04-raw.log') -ErrorAction SilentlyContinue).Length
"ping ok/lost: " + ((Get-Content (Join-Path $ev 'ping-T1d04.log') | Where-Object { $_ -match ' ok ' }).Count) + "/" + ((Get-Content (Join-Path $ev 'ping-T1d04.log') | Where-Object { $_ -match ' lost ' }).Count)
"now=" + (Get-Date).ToString('HH:mm:ss')
