$ev = 'D:\dev\SunMoonLink\docs\0.3-06-evidence'
Start-Sleep -Seconds 3
Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File', (Join-Path $ev 'run_sess.ps1'), '-Name', 'T1d02', '-Seconds', '900') -WindowStyle Hidden
Start-Sleep -Seconds 2
Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File', (Join-Path $ev 'scripts\ping_along.ps1'), '-Out', (Join-Path $ev 'ping-T1d02.log'), '-Seconds', '900', '-Target', '10.126.126.22') -WindowStyle Hidden
Start-Sleep -Seconds 10
"smcore: " + ((Get-Process smcore -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Id)@$($_.StartTime.ToString('HH:mm:ss'))" }) -join ',')
"pingfile: " + (Test-Path (Join-Path $ev 'ping-T1d02.log'))
if (Test-Path (Join-Path $ev 'ping-T1d02.log')) { Get-Content (Join-Path $ev 'ping-T1d02.log') -Tail 3 }
