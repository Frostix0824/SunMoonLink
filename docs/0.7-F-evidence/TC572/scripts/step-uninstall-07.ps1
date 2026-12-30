Get-Process SunMoonLink,smcore -ErrorAction SilentlyContinue | ForEach-Object { try { $_.Kill() } catch {} }
Start-Sleep -Seconds 2
Remove-Item -LiteralPath 'C:\sml_07f\logs\uninstall-done.marker' -ErrorAction SilentlyContinue
$u = 'C:\Program Files\SunMoonLink\Uninstall SunMoonLink.exe'
if (Test-Path -LiteralPath $u) {
  $p = Start-Process -FilePath $u -ArgumentList '/S' -PassThru
  $p.WaitForExit(120000) | Out-Null
}
Start-Sleep -Seconds 10
Set-Content -LiteralPath 'C:\sml_07f\logs\uninstall-done.marker' -Value 'done' -Encoding ascii
