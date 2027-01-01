param([int]$Pre=8,[int]$Dur=235)
$ErrorActionPreference='Continue'
$dir='C:\sml_supp\D'
$log=Join-Path $dir 'orch_run.log'
function Log([string]$m){ "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff') $m" | Out-File -FilePath $log -Append -Encoding utf8 }
Log "ORCH start pid=$PID pre=$Pre dur=$Dur"
Remove-Item (Join-Path $dir 'stop.flag') -ErrorAction SilentlyContinue
foreach($tn in 'SML-SUPP-D90','SML-SUPP-D150'){ Unregister-ScheduledTask -TaskName $tn -Confirm:$false -ErrorAction SilentlyContinue }
Start-Sleep -Seconds $Pre
& pwsh -NoProfile -File (Join-Path $dir 'shot.ps1') -Tag '01_pre' | Out-Null
Log "shot 01_pre"
$sp=Start-Process node -ArgumentList (Join-Path $dir 'sampler.js') -WindowStyle Hidden -PassThru
Log "sampler pid=$($sp.Id)"
Start-Sleep -Seconds 3
$cutAt=(Get-Date).AddSeconds(4)
$pairs=@(@('SML-SUPP-D90',90),@('SML-SUPP-D150',150))
foreach($p in $pairs){
  $tn=$p[0]; $off=[int]$p[1]; $at=$cutAt.AddSeconds($off)
  $act=New-ScheduledTaskAction -Execute 'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -File C:\sml_supp\D\restore_nets.ps1'
  $trg=New-ScheduledTaskTrigger -Once -At $at
  $prn=New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  Register-ScheduledTask -TaskName $tn -Action $act -Trigger $trg -Principal $prn -Force | Out-Null
  Log ("task $tn registered for " + $at.ToString('yyyy-MM-dd HH:mm:ss.fff') + " iso=" + $at.ToUniversalTime().ToString('o'))
}
$wait=($cutAt-(Get-Date)).TotalMilliseconds; if($wait -gt 0){ Start-Sleep -Milliseconds ([int]$wait) }
$cut=Get-Date
try{ Disable-NetAdapter -Name 'WLAN' -Confirm:$false -ErrorAction Stop; Log ("CUT WLAN disabled " + $cut.ToString('yyyy-MM-dd HH:mm:ss.fff') + " iso=" + $cut.ToUniversalTime().ToString('o')) }catch{ Log "CUT ERROR $_" }
$offs=@(8,16,22,26,30,36,44,52,60,70,80,88,94,100,106,112,118,124,130,138,146,154,164,174,184,196,208,220,230)
foreach($o in $offs){
  if($o -ge $Dur){ break }
  $target=$cut.AddSeconds($o); $ms=($target-(Get-Date)).TotalMilliseconds; if($ms -gt 0){ Start-Sleep -Milliseconds ([int]$ms) }
  $tag=('t{0:d3}s' -f $o)
  & pwsh -NoProfile -File (Join-Path $dir 'shot.ps1') -Tag $tag | Out-Null
  Log "shot $tag"
}
$rem=$Dur-((Get-Date)-$cut).TotalSeconds; if($rem -gt 0){ Start-Sleep -Seconds ([int]$rem) }
New-Item -ItemType File -Path (Join-Path $dir 'stop.flag') -Force | Out-Null
Log "stop.flag written"
Start-Sleep -Seconds 2
& pwsh -NoProfile -File (Join-Path $dir 'shot.ps1') -Tag '99_end' | Out-Null
Log "shot 99_end"
foreach($tn in 'SML-SUPP-D90','SML-SUPP-D150'){ try{ $i=Get-ScheduledTaskInfo -TaskName $tn; Log ("TASKINFO $tn lastRun=" + $i.LastRunTime.ToString('yyyy-MM-dd HH:mm:ss.fff') + " lastResult=" + $i.LastTaskResult) }catch{ Log "TASKINFO $tn err $_" } }
Log "ORCH done"
