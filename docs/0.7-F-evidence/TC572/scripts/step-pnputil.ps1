pnputil.exe /enum-drivers > C:\sml_07f\logs\T-05-pnputil-drivers.txt 2>&1
Get-Process SunMoonLink,smcore -ErrorAction SilentlyContinue | ForEach-Object { try { $_.Kill() } catch {} }
foreach($d in @('C:\Program Files\SunMoonLink','C:\ProgramData\SunMoonLink','C:\Users\L\AppData\Roaming\SunMoonLink','C:\Users\L\AppData\Local\SunMoonLink')){ if(Test-Path -LiteralPath $d){ Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue } }
Set-Content -LiteralPath 'C:\sml_07f\logs\clean-done.marker' -Value 'done' -Encoding ascii
