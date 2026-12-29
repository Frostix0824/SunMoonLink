$ErrorActionPreference = 'Continue'
$script:isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $script:isAdmin) {
  $psSelf = (Get-Command pwsh).Source
  $proc = Start-Process -FilePath $psSelf -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',$PSCommandPath) -Verb RunAs -PassThru -Wait
  if (Test-Path 'C:\sml_b0\TC572-retry\R3-c-retest.log') { Get-Content 'C:\sml_b0\TC572-retry\R3-c-retest.log' -Raw -Encoding UTF8 }
  exit $proc.ExitCode
}
$sys = "$env:SystemRoot\System32"
$outDir = 'C:\sml_b0\TC572-retry'; $shots = Join-Path $outDir 'shots'
$out = [System.Collections.Generic.List[string]]::new()
function W([string]$s) { $out.Add($s); Write-Output $s }
$logPath = 'C:\Program Files\SunMoonLink\config\sunshine.log'
$tok = (Get-Content 'C:\Program Files\SunMoonLink\config\local-auth.token' -Raw).Trim()
$cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new('C:\sml_b0\b0client.pfx', 'b0test')
$uuid = 'FA5935BE-81C2-4E6A-9F73-780102603A0E'
function Decode($content) { if ($content -is [byte[]]) { return [Text.Encoding]::UTF8.GetString($content) } else { return [string]$content } }
function Get-LogCount { return (Get-Content -LiteralPath $logPath -Encoding UTF8).Count }
function Get-LogSince([int]$n) { return @(Get-Content -LiteralPath $logPath -Encoding UTF8 | Select-Object -Skip $n) }
function ApiJson([string]$path) { $r = & "$sys\curl.exe" -sk -m 8 -H "X-Sunshine-Local-Token: $tok" "https://127.0.0.1:47990$path"; try { return ($r | ConvertFrom-Json) } catch { return $null } }
function Screens([string]$tag, [string]$shot = '') {
  $json = Join-Path $outDir ("screens-R3-$tag.json")
  $a = @('-NoProfile','-ExecutionPolicy','Bypass','-File','C:\sml_b0\screens.ps1','-OutJson',$json)
  if ($shot) { $a += @('-ShotPath',$shot) }
  & "$sys\WindowsPowerShell\v1.0\powershell.exe" @a | Out-Null
  return (Get-Content -LiteralPath $json -Raw -Encoding UTF8 | ConvertFrom-Json)
}
function SaveJson($obj, [string]$name) { $obj | ConvertTo-Json -Depth 10 | Out-File -LiteralPath (Join-Path $outDir $name) -Encoding utf8 }
function DoLaunch([string]$tag) {
  $script:rikeyid++
  $u = "https://127.0.0.1:47984/launch?uniqueid=$uuid&appid=1191261554&rikey=00112233445566778899aabbccddeeff&rikeyid=$script:rikeyid&localAudioPlayMode=0&mode=1920x1080x60&clientname=$tag&sops=1&surroundAudioInfo=196610&useVdd=1"
  try { $r = Invoke-WebRequest -Uri $u -Certificate $cert -SkipCertificateCheck -TimeoutSec 120 -SkipHttpErrorCheck; return "HTTP $($r.StatusCode) :: $(Decode $r.Content)" } catch { return "EXC: $($_.Exception.Message)" }
}
function DoCancel([string]$tag) {
  $u = "https://127.0.0.1:47984/cancel?uniqueid=$uuid"
  try { $r = Invoke-WebRequest -Uri $u -Certificate $cert -SkipCertificateCheck -TimeoutSec 30 -SkipHttpErrorCheck; return "HTTP $($r.StatusCode) :: $(Decode $r.Content)" } catch { return "EXC: $($_.Exception.Message)" }
}
function VddCmd([string]$cmd) {
  $psExe = (Get-Command pwsh).Source
  $o = & $psExe -NoProfile -ExecutionPolicy Bypass -File 'C:\sml_b0\vddctl.ps1' -Action COMMAND -Command $cmd 2>&1 | Out-String
  return $o.Trim()
}
$rikeyid = 51000
W "=== TC572 0.7-B0-R c retest (external pre-existing Zako monitor) @ $(Get-Date -Format o) elevated=$script:isAdmin ==="
$stExt = ApiJson '/api/vdd/status'; W "C1 pre-existing external vdd_status: $($stExt | ConvertTo-Json -Compress)"; SaveJson $stExt 'R3-C1-vddstatus.json'
$scrExt = Screens 'C1-external-created' (Join-Path $shots 'R3-C1-external.jpg')
W "C1 screens: $($scrExt | ConvertTo-Json -Depth 5 -Compress)"
if (-not $stExt.monitor_active) { W 'ABORT: external monitor not active'; $out -join "`n" | Out-File (Join-Path $outDir 'R3-c-retest.log') -Encoding utf8; exit 9 }
$n3 = Get-LogCount
$respExt = DoLaunch 'B0R-Preexisting'
W "launch with pre-existing Zako monitor resp: $respExt"
Start-Sleep -Seconds 3
foreach ($l in (Get-LogSince $n3)) { W $l }
$stExt2 = ApiJson '/api/vdd/status'; W "C2 after launch attempt vdd_status: $($stExt2 | ConvertTo-Json -Compress)"; SaveJson $stExt2 'R3-C2-vddstatus.json'
$scrExt2 = Screens 'C2-after-launch-reject' (Join-Path $shots 'R3-C2-after-reject.jpg')
W "C2 screens: $($scrExt2 | ConvertTo-Json -Depth 5 -Compress)"
$respC = DoCancel 'B0R-Preexisting'
W "cancel resp: $respC"
Start-Sleep -Seconds 5
$stExt3 = ApiJson '/api/vdd/status'; W "C3 after cancel vdd_status: $($stExt3 | ConvertTo-Json -Compress)"; SaveJson $stExt3 'R3-C3-vddstatus.json'
$scrExt3 = Screens 'C3-after-cancel' (Join-Path $shots 'R3-C3-after-cancel.jpg')
W "C3 screens: $($scrExt3 | ConvertTo-Json -Depth 5 -Compress)"
W "--- log lines after cancel ---"
foreach ($l in (Get-LogSince $n3 | Select-Object -Last 80)) { W $l }
$rDel = VddCmd 'DESTROYMONITOR'
W "external cleanup vddctl DESTROYMONITOR: $rDel"
Start-Sleep -Seconds 4
$stClean = ApiJson '/api/vdd/status'; W "C4 after external cleanup vdd_status: $($stClean | ConvertTo-Json -Compress)"; SaveJson $stClean 'R3-C4-vddstatus.json'
$scrClean = Screens 'C4-after-external-cleanup' (Join-Path $shots 'R3-C4-after-cleanup.jpg')
W "C4 screens: $($scrClean | ConvertTo-Json -Depth 5 -Compress)"
$out -join "`n" | Out-File -LiteralPath (Join-Path $outDir 'R3-c-retest.log') -Encoding utf8
W "C-RETEST-DONE"