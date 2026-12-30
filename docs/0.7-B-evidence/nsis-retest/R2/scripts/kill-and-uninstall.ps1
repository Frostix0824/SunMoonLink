$ErrorActionPreference='Continue'
Get-Process SunMoonLink -ErrorAction SilentlyContinue | ForEach-Object { try { $_.Kill() } catch {} }
Start-Sleep -Seconds 2
$u = Start-Process -FilePath 'C:\Program Files\SunMoonLink\Uninstall SunMoonLink.exe' -PassThru
Set-Content -LiteralPath 'C:\sml_retest_R\logs\B2-old-uninstaller-pid.txt' -Value $u.Id -Encoding Ascii