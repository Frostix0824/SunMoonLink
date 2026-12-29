$ErrorActionPreference = 'Continue'
$sys = "$env:SystemRoot\System32"
$base = 'C:\sml_b0'
$out = [System.Collections.Generic.List[string]]::new()
function W([string]$s) { $out.Add($s); Write-Output $s }
$logPath = 'C:\Program Files\SunMoonLink\config\sunshine.log'
$tok = (Get-Content 'C:\Program Files\SunMoonLink\config\local-auth.token' -Raw).Trim()
$cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new('C:\sml_b0\b0client.pfx', 'b0test')
$uuid = '5ECF097F-945F-473A-AF87-FF07DF5A183C'

function Decode($content) { if ($content -is [byte[]]) { return [Text.Encoding]::UTF8.GetString($content) } else { return [string]$content } }
function Get-LogCount { return (Get-Content -LiteralPath $logPath -Encoding UTF8).Count }
function Get-LogSince([int]$n) { return @(Get-Content -LiteralPath $logPath -Encoding UTF8 | Select-Object -Skip $n) }
function ApiJson([string]$path) {
  $r = & "$sys\curl.exe" -sk -m 8 -H "X-Sunshine-Local-Token: $tok" "https://127.0.0.1:47990$path"
  try { return ($r | ConvertFrom-Json) } catch { return $null }
}
function Screens([string]$tag, [string]$shot = '') {
  $json = Join-Path $base ("screens-$tag.json")
  $args = @('-NoProfile','-ExecutionPolicy','Bypass','-File','C:\sml_b0\screens.ps1','-OutJson',$json)
  if ($shot) { $args += @('-ShotPath',$shot) }
  & "$sys\WindowsPowerShell\v1.0\powershell.exe" @args | Out-Null
  $j = Get-Content -LiteralPath $json -Raw -Encoding UTF8 | ConvertFrom-Json
  return $j
}
function SetVddReg([string]$kind) {
  $k = 'HKLM:\SOFTWARE\SunMoonLink\Vdd'
  if (Test-Path $k) { Remove-Item -LiteralPath $k -Recurse -Force }
  if ($kind -eq 'missing') { return 'record removed (key absent)' }
  New-Item -Path $k -Force | Out-Null
  if ($kind -eq 'mtt_nosource') {
    $p = [ordered]@{ Schema='1'; Stage='installed'; InfName='MttVDD.inf'; DriverVersion='26.12.3.103'; DeviceInstanceId='ROOT\DISPLAY\0002'; SettingsDir='C:\VirtualDisplayDriver' }
    foreach ($kv in $p.GetEnumerator()) { New-ItemProperty -Path $k -Name $kv.Key -Value $kv.Value -PropertyType String -Force | Out-Null }
    New-ItemProperty -Path $k -Name 'MonitorInstanceIds' -Value @('DISPLAY\MTT1337\1&33320f0&41&UID256') -PropertyType MultiString -Force | Out-Null
    return 'old MTT record no Source (InfName=MttVDD.inf etc)'
  }
  if ($kind -eq 'mtt_inf') {
    $p = [ordered]@{ Schema='1'; Stage='installed'; Source='ours'; Driver='ZakoVDD'; HardwareId='Root\ZakoVDD'; InfName='MttVDD.inf'; DeviceInstanceId='ROOT\DISPLAY\0002' }
    foreach ($kv in $p.GetEnumerator()) { New-ItemProperty -Path $k -Name $kv.Key -Value $kv.Value -PropertyType String -Force | Out-Null }
    return 'MTT InfName with otherwise ours-like fields'
  }
  if ($kind -eq 'external') {
    $p = [ordered]@{ Schema='1'; Stage='external'; Source='external'; DeviceInstanceId='ROOT\DISPLAY\0000'; InstalledAt=(Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz') }
    foreach ($kv in $p.GetEnumerator()) { New-ItemProperty -Path $k -Name $kv.Key -Value $kv.Value -PropertyType String -Force | Out-Null }
    return 'Source=external record'
  }
  if ($kind -eq 'ours') {
    $dev = @(Get-PnpDevice -Class Display | Where-Object { ((Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName 'DEVPKEY_Device_HardwareIds' -ErrorAction SilentlyContinue).Data -join ',') -match '(?i)Root\\ZakoVDD' } | Select-Object -First 1)
    $ver = [string]((Get-PnpDeviceProperty -InstanceId $dev.InstanceId -KeyName 'DEVPKEY_Device_DriverVersion' -ErrorAction SilentlyContinue).Data)
    $p = [ordered]@{ Schema='1'; Stage='installed'; Source='ours'; Driver='ZakoVDD'; HardwareId='Root\ZakoVDD'; InfName='ZakoVDD.inf'; DriverVersion=$ver; DeviceInstanceId=[string]$dev.InstanceId; InstalledAt=(Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz') }
    foreach ($kv in $p.GetEnumerator()) { New-ItemProperty -Path $k -Name $kv.Key -Value $kv.Value -PropertyType String -Force | Out-Null }
    New-ItemProperty -Path $k -Name 'AddedRootCertThumbs' -Value @('0BDDFE6D71BD7BCADBBC519D11FD883D83C0941B') -PropertyType MultiString -Force | Out-Null
    return "ours full contract (device=$($dev.InstanceId) version=$ver)"
  }
}
$rikeyid = 20000
function DoLaunch([string]$tag) {
  $script:rikeyid++
  $u = "https://127.0.0.1:47984/launch?uniqueid=$uuid&appid=1191261554&rikey=00112233445566778899aabbccddeeff&rikeyid=$script:rikeyid&localAudioPlayMode=0&mode=1920x1080x60&clientname=$tag&sops=1&surroundAudioInfo=196610&useVdd=1"
  try {
    $r = Invoke-WebRequest -Uri $u -Certificate $cert -SkipCertificateCheck -TimeoutSec 120 -SkipHttpErrorCheck
    $body = Decode $r.Content
    return "HTTP $($r.StatusCode) :: $body"
  } catch {
    return "EXC: $($_.Exception.Message)"
  }
}
function DoCancel([string]$tag) {
  $u = "https://127.0.0.1:47984/cancel?uniqueid=$uuid"
  try {
    $r = Invoke-WebRequest -Uri $u -Certificate $cert -SkipCertificateCheck -TimeoutSec 30 -SkipHttpErrorCheck
    return "HTTP $($r.StatusCode) :: $(Decode $r.Content)"
  } catch { return "EXC: $($_.Exception.Message)" }
}

$psExe = (Get-Command pwsh).Source
# T0 baseline
W "=== A-machine 0.7-B0 guard/session test @ $(Get-Date -Format o) ==="
$st0 = ApiJson '/api/vdd/status'; $cfg0 = ApiJson '/api/config'
$scr0 = Screens 'T0' 'C:\sml_b0\A-05-T0.jpg'
W "T0 vdd_status: $($st0 | ConvertTo-Json -Compress)"
W "T0 config display_devices: $($cfg0.display_devices | ConvertTo-Json -Compress)"
W "T0 screens: $($scr0 | ConvertTo-Json -Depth 5 -Compress)"
$cfg0 | ConvertTo-Json -Depth 8 | Out-File -LiteralPath "$base\A-05-T0-config.json" -Encoding utf8
$st0 | ConvertTo-Json -Depth 5 | Out-File -LiteralPath "$base\A-05-T0-vddstatus.json" -Encoding utf8

# a) rejection states
$states = @(
  @{ kind='missing'; name='missing' },
  @{ kind='mtt_nosource'; name='old_mtt_no_source' },
  @{ kind='mtt_inf'; name='mtt_infname' },
  @{ kind='external'; name='source_external' }
)
foreach ($s in $states) {
  W "`n=== a-state $($s.name) ==="
  $desc = SetVddReg $s.kind
  W "record written: $desc"
  $n0 = Get-LogCount
  $resp = DoLaunch "reject-$($s.name)"
  W "launch resp: $resp"
  Start-Sleep -Seconds 2
  $lines = Get-LogSince $n0
  W "--- host log lines ---"
  foreach ($l in $lines) { W $l }
  $st = ApiJson '/api/vdd/status'; W "vdd_status: $($st | ConvertTo-Json -Compress)"
  $scr = Screens "after-$($s.name)"
  W "screens_count=$($scr.screen_count) screen_devices=$((@($scr.screens | ForEach-Object { $_.device }) -join ','))"
  Start-Sleep -Seconds 1
}

# restore ours record
W "`n=== restore ours record before session test ==="
$desc = SetVddReg 'ours'; W "record written: $desc"

# b) own session create + destroy
W "`n=== b) ours session test: launch useVdd=1 ==="
$n0 = Get-LogCount
$resp = DoLaunch 'B0-OwnSession'
W "launch resp: $resp"
Start-Sleep -Seconds 3
$lines = Get-LogSince $n0
W "--- host log lines (launch) ---"
foreach ($l in $lines) { W $l }
$st1 = ApiJson '/api/vdd/status'; W "T1 vdd_status: $($st1 | ConvertTo-Json -Compress)"
$st1 | ConvertTo-Json -Depth 5 | Out-File -LiteralPath "$base\A-05-T1-vddstatus.json" -Encoding utf8
$scr1 = Screens 'T1' 'C:\sml_b0\A-05-T1.jpg'
W "T1 screens: $($scr1 | ConvertTo-Json -Depth 5 -Compress)"
$cfg1 = ApiJson '/api/config'; $cfg1 | ConvertTo-Json -Depth 8 | Out-File -LiteralPath "$base\A-05-T1-config.json" -Encoding utf8
W "T1 config display_devices: $($cfg1.display_devices | ConvertTo-Json -Compress)"
W "waiting 12s for launch ticket ping_timeout(10s) before /cancel"
Start-Sleep -Seconds 12
$n2 = Get-LogCount
$resp2 = DoCancel 'B0-OwnSession'
W "cancel resp: $resp2"
Start-Sleep -Seconds 7
$lines2 = Get-LogSince $n2
W "--- host log lines (cancel/restore) ---"
foreach ($l in $lines2) { W $l }
$st2 = ApiJson '/api/vdd/status'; W "T2 vdd_status: $($st2 | ConvertTo-Json -Compress)"
$st2 | ConvertTo-Json -Depth 5 | Out-File -LiteralPath "$base\A-05-T2-vddstatus.json" -Encoding utf8
$scr2 = Screens 'T2' 'C:\sml_b0\A-05-T2.jpg'
W "T2 screens: $($scr2 | ConvertTo-Json -Depth 5 -Compress)"
$cfg2 = ApiJson '/api/config'; $cfg2 | ConvertTo-Json -Depth 8 | Out-File -LiteralPath "$base\A-05-T2-config.json" -Encoding utf8
W "T2 config display_devices: $($cfg2.display_devices | ConvertTo-Json -Compress)"

# e) legacy routes on A host
W "`n=== e) legacy /sml/vdd/* routes (with paired cert) ==="
foreach ($p in 'status','prepare','confirm','clear-manual','restore','beat','client-restore') {
  $u = "https://127.0.0.1:47984/sml/vdd/$p"
  try {
    $r = Invoke-WebRequest -Uri $u -Certificate $cert -SkipCertificateCheck -TimeoutSec 15 -SkipHttpErrorCheck
    W "/sml/vdd/$p -> HTTP $($r.StatusCode) :: $(Decode $r.Content)"
  } catch { W "/sml/vdd/$p -> EXC $($_.Exception.Message)" }
}
$stNow = ApiJson '/api/vdd/status'; W "official /api/vdd/status: $($stNow | ConvertTo-Json -Compress)"

# c) pre-existing foreign Zako monitor must not be destroyed / taken over
W "`n=== c) external pre-existing Zako monitor ==="
$cmd = 'CREATEMONITOR'
$rExt = & $psExe -NoProfile -ExecutionPolicy Bypass -File C:\sml_b0\vddctl.ps1 -Action COMMAND -Command $cmd
W "external vddctl CREATEMONITOR: $rExt"
Start-Sleep -Seconds 4
$stExt = ApiJson '/api/vdd/status'; W "after external create vdd_status: $($stExt | ConvertTo-Json -Compress)"
$scrExt = Screens 'C1-external-created' 'C:\sml_b0\A-06-C1-external.jpg'
W "screens after external create: $($scrExt | ConvertTo-Json -Depth 5 -Compress)"
$n3 = Get-LogCount
$respExt = DoLaunch 'B0-Preexisting'
W "launch with pre-existing Zako monitor resp: $respExt"
Start-Sleep -Seconds 3
$lines3 = Get-LogSince $n3
W "--- host log lines (pre-existing guard) ---"
foreach ($l in $lines3) { W $l }
$stExt2 = ApiJson '/api/vdd/status'; W "after launch attempt vdd_status: $($stExt2 | ConvertTo-Json -Compress)"
$scrExt2 = Screens 'C2-after-launch-reject' 'C:\sml_b0\A-06-C2-after-reject.jpg'
W "screens after launch attempt: $($scrExt2 | ConvertTo-Json -Depth 5 -Compress)"
# cancel attempt to ensure restore path doesn't destroy foreign monitor
$respC = DoCancel 'B0-Preexisting'
W "cancel resp: $respC"
Start-Sleep -Seconds 5
$stExt3 = ApiJson '/api/vdd/status'; W "after cancel vdd_status: $($stExt3 | ConvertTo-Json -Compress)"
$scrExt3 = Screens 'C3-after-cancel' 'C:\sml_b0\A-06-C3-after-cancel.jpg'
W "screens after cancel: $($scrExt3 | ConvertTo-Json -Depth 5 -Compress)"
W "--- log lines after cancel ---"
foreach ($l in (Get-LogSince $n3 | Select-Object -Last 60)) { W $l }
# cleanup external monitor ourselves with vddctl
$rDel = & $psExe -NoProfile -ExecutionPolicy Bypass -File C:\sml_b0\vddctl.ps1 -Action COMMAND -Command 'DESTROYMONITOR'
W "external cleanup vddctl DESTROYMONITOR: $rDel"
Start-Sleep -Seconds 4
$stClean = ApiJson '/api/vdd/status'; W "after external cleanup vdd_status: $($stClean | ConvertTo-Json -Compress)"
$scrClean = Screens 'C4-after-external-cleanup'
W "screens after external cleanup: $($scrClean | ConvertTo-Json -Depth 5 -Compress)"

$out -join "`n" | Out-File -LiteralPath "$base\A-04-tests.log" -Encoding utf8
W "ALL-TESTS-DONE log=$base\A-04-tests.log"