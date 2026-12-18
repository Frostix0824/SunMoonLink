$ev = 'D:\dev\SunMoonLink\docs\0.3-06-evidence'
Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File', (Join-Path $ev 'run_sess.ps1'), '-Name', 'T1d01', '-Seconds', '900') -WindowStyle Hidden
Start-Sleep -Seconds 3
Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File', (Join-Path $ev 'ping_along.ps1'), '-Out', (Join-Path $ev 'ping-T1d01.log'), '-Seconds', '900', '-Target', '10.126.126.22') -WindowStyle Hidden
Start-Sleep -Seconds 8
Get-Process smcore -ErrorAction SilentlyContinue | Select-Object Id,StartTime | Format-Table -AutoSize | Out-String
if (Test-Path (Join-Path $ev 'T1d01-raw.log')) { Get-Content (Join-Path $ev 'T1d01-raw.log') -TotalCount 25 }
