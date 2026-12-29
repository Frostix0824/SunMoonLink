$out='C:\sml_b0\TC572-retry\vddctl-elev-test.txt'
"admin=$(([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))" | Out-File $out -Encoding utf8
& pwsh -NoProfile -ExecutionPolicy Bypass -File C:\sml_b0\vddctl.ps1 -Action PING *>> $out
& pwsh -NoProfile -ExecutionPolicy Bypass -File C:\sml_b0\vddctl.ps1 -Action COMMAND -Command CREATEMONITOR *>> $out
