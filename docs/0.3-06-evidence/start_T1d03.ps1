$ev = 'D:\dev\SunMoonLink\docs\0.3-06-evidence'
$sm = 'D:\dev\SunMoonLink\core\build\Release\smcore.exe'
# 清场：任何残留 smcore 先结束，再 cancel，避免两个客户端重叠导致会话被顶掉
Get-Process smcore -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 1
& $sm --cancel --host 10.126.126.22 2>&1 | Out-Null
Start-Sleep -Seconds 2
Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File', (Join-Path $ev 'scripts\ping_along2.ps1'), '-Out', (Join-Path $ev 'ping-T1d03.log'), '-Seconds', '900', '-Target', '10.126.126.22') -WindowStyle Hidden
Start-Sleep -Seconds 1
Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File', (Join-Path $ev 'run_sess.ps1'), '-Name', 'T1d03', '-Seconds', '900') -WindowStyle Hidden
Start-Sleep -Seconds 12
"smcore: " + ((Get-Process smcore -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Id)@$($_.StartTime.ToString('HH:mm:ss'))" }) -join ',')
"ping tail:"; Get-Content (Join-Path $ev 'ping-T1d03.log') -Tail 3 -ErrorAction SilentlyContinue
"raw size: " + (Get-Item (Join-Path $ev 'T1d03-raw.log') -ErrorAction SilentlyContinue).Length
