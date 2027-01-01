$log = 'C:\sml_supp\D\restore_events.log'
function Log($m){ "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff') $m" | Out-File -FilePath $log -Append -Encoding UTF8 }
Log "RESTORE start"
$ads = Get-NetAdapter | Where-Object { $_.InterfaceDescription -match 'RZ608|Realtek' }
foreach($a in $ads){ try { Enable-NetAdapter -Name $a.Name -Confirm:$false -ErrorAction Stop; Log "ENABLE ok $($a.Name)" } catch { Log "ENABLE err $($a.Name) $_" } }
Start-Sleep -Milliseconds 800
try { netsh wlan connect name="202 内 5gh" interface="WLAN" | Out-Null; Log "WLAN connect requested" } catch { Log "WLAN connect err $_" }
try { Restart-Service -Name SunshineService -Force -ErrorAction Stop; Log "SERVICE restarted" } catch { Log "SERVICE err $_" }
Start-Sleep -Seconds 3
Get-NetAdapter | Where-Object { $_.InterfaceDescription -match 'RZ608|Realtek' } | ForEach-Object { Log "ADAPTER $($_.Name) status=$($_.Status) speed=$($_.LinkSpeed)" }
Get-NetIPAddress -InterfaceAlias WLAN -AddressFamily IPv4 -ErrorAction SilentlyContinue | ForEach-Object { Log "WLAN IP=$($_.IPAddress)" }
$p = Test-Connection -ComputerName 192.168.31.111 -Count 1 -Quiet -ErrorAction SilentlyContinue; Log "PING FROSTIX=$p"
Get-Service SunshineService | ForEach-Object { Log "SERVICE status=$($_.Status)" }
Log "RESTORE done"
