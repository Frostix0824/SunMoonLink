Get-Process SunMoonLink,smcore -ErrorAction SilentlyContinue | ForEach-Object { try { $_.Kill() } catch {} }
Start-Sleep -Seconds 2
Start-Process -FilePath 'C:\Program Files\SunMoonLink\SunMoonLink.exe' -ArgumentList '--remote-debugging-port=9333'
Start-Sleep -Seconds 8
