$root='C:\Users\Administrator\Desktop\0.4D-A'
$out="$root\runs"
New-Item -ItemType Directory -Force $out | Out-Null
$loop="$root\wasapiloopdev.exe"
$playat='C:\Users\Administrator\Desktop\0.4A-A\playat.exe'
$wav='C:\Users\Administrator\Desktop\0.4B-A\tone1k_20s.wav'
$sun='C:\Program Files\SunMoonLink\config\sunshine.log'
function Tail([string]$path,[int]$n) {
  try { $fs=[System.IO.File]::Open($path,'Open','Read','ReadWrite'); try { $len=$fs.Length; $start=[Math]::Max(0,$len-$n); $fs.Seek($start,'Begin')|Out-Null; $buf=New-Object byte[] ($len-$start); $fs.Read($buf,0,$buf.Length)|Out-Null; return [System.Text.Encoding]::UTF8.GetString($buf) } finally { $fs.Dispose() } } catch { return '' }
}
Remove-Item -LiteralPath "$root\stop.flag" -ErrorAction SilentlyContinue
$was=$false; $idx=0
Add-Content "$root\autocap.log" "$(Get-Date -Format o) WATCH-START"
while(-not (Test-Path -LiteralPath "$root\stop.flag")){
  $t=Tail $sun 65536
  $ic=$t.LastIndexOf('CLIENT CONNECTED'); $id=$t.LastIndexOf('CLIENT DISCONNECTED')
  $conn=($ic -gt $id -and $ic -ge 0)
  if($conn -and -not $was){
    $was=$true; $idx++
    $tag=('{0:d2}_{1}' -f $idx,(Get-Date -Format 'HHmmss'))
    $d="$out\$tag"; New-Item -ItemType Directory -Force $d | Out-Null
    Set-Content -LiteralPath "$root\current_tag.txt" -Value $tag -Encoding ascii
    Add-Content "$root\autocap.log" "$(Get-Date -Format o) CONN-UP tag=$tag"
    Start-Sleep -Milliseconds 2500
    $pl="$d\play.playlog.txt"; $pa=$playat; $w=$wav
    $job=Start-Job -ScriptBlock { param($pa,$w,$pl) & $pa $w 200 -1 $pl } -ArgumentList $pa,$w,$pl
    & $loop 7 "$d\phys.f32" '主板音响' *> "$d\loop_phys.log"
    Start-Sleep -Milliseconds 200
    & $loop 2 "$d\default.f32" 'default' *> "$d\loop_default.log"
    Wait-Job $job -Timeout 30 | Out-Null; Remove-Job $job -Force -ErrorAction SilentlyContinue
    try { Copy-Item -LiteralPath $sun -Destination "$d\sunshine.log" -Force -ErrorAction Stop } catch { Add-Content "$root\autocap.log" "copy-log-fail $($_.Exception.Message)" }
    Add-Content "$root\autocap.log" "$(Get-Date -Format o) CAPTURE-DONE tag=$tag"
  }
  if(-not $conn -and $was){ $was=$false; Add-Content "$root\autocap.log" "$(Get-Date -Format o) CONN-DOWN" }
  Start-Sleep -Milliseconds 200
}
Add-Content "$root\autocap.log" "$(Get-Date -Format o) WATCH-STOP"
