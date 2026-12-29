$wd='C:\Users\L\c16-verify'
$exe='C:\Program Files\SunMoonLink\tools\vdd-assistant\VddAssistant.exe'
$pn = (& pnputil /enum-devices /instanceid 'ROOT\DISPLAY\0003' 2>&1 | Out-String)
$pn | Out-File "$wd\final_pnputil.txt" -Encoding utf8
"=== service ===" | Out-File "$wd\final_env.txt" -Encoding utf8
"Assistant=$((Get-Service SMLVddAssistant).Status) Host=$((Get-Service SunshineService).Status)" | Out-File "$wd\final_env.txt" -Append -Encoding utf8
"exe_len=$((Get-Item $exe).Length) exe_sha=$((Get-FileHash $exe -Algorithm SHA256).Hash)" | Out-File "$wd\final_env.txt" -Append -Encoding utf8
"snapshot_exists=$(Test-Path 'C:\ProgramData\SunMoonLink\VddAssistant\session-snapshot.txt')" | Out-File "$wd\final_env.txt" -Append -Encoding utf8
"pending_flag_exists=$(Test-Path 'C:\ProgramData\SunMoonLink\VddAssistant\pending-replay.flag')" | Out-File "$wd\final_env.txt" -Append -Encoding utf8
$conf = Get-Content 'C:\Program Files\SunMoonLink\config\sunshine.conf' -Encoding UTF8
$oc = @($conf | Where-Object { $_ -match '^\s*output_name\s*=' })
"output_name_lines=$($oc.Count)" | Out-File "$wd\final_env.txt" -Append -Encoding utf8
"=== reg ===" | Out-File "$wd\final_env.txt" -Append -Encoding utf8
Get-ItemProperty 'HKLM:\SOFTWARE\SunMoonLink\Vdd' | Format-List | Out-String | Out-File "$wd\final_env.txt" -Append -Encoding utf8
