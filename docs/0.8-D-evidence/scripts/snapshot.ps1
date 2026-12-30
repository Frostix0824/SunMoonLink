param(
  [string]$Label = 'snap',
  [string]$OutDir = 'C:\sml_08d\saved',
  [string]$InstallDir = 'C:\Program Files\SunMoonLink',
  [string]$ScriptDir = 'C:\sml_08d\scripts'
)
$ErrorActionPreference = 'Continue'
$sys = "$env:SystemRoot\System32"
function SHA([string]$s) { $h = [System.Security.Cryptography.SHA256]::Create(); ([BitConverter]::ToString($h.ComputeHash([Text.Encoding]::UTF8.GetBytes($s)))).Replace('-', '').ToLower() }
function FH([string]$p) { if (Test-Path -LiteralPath $p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLower() } else { '' } }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$o = [ordered]@{}
$o.meta = [ordered]@{ timestamp = (Get-Date -Format o); host = $env:COMPUTERNAME; build = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion').CurrentBuildNumber; os = [Environment]::OSVersion.VersionString; installDir = $InstallDir }

$o.product = [ordered]@{ dirExists = (Test-Path -LiteralPath $InstallDir) }
foreach ($f in 'SunMoonLink.exe', 'sunshine.exe', 'resources\app.asar', 'resources\core\smcore.exe', 'resources\host-setup.ps1', 'Uninstall SunMoonLink.exe') {
  $p = Join-Path $InstallDir $f
  $ex = Test-Path -LiteralPath $p
  $o.product[$f] = [ordered]@{ exists = $ex; bytes = $(if ($ex) { (Get-Item -LiteralPath $p).Length } else { $null }); sha256 = (FH $p) }
  if ($ex -and ($f -eq 'SunMoonLink.exe' -or $f -eq 'sunshine.exe')) {
    $vi = (Get-Item -LiteralPath $p).VersionInfo
    $o.product[$f + '_ProductVersion'] = $vi.ProductVersion
    $o.product[$f + '_FileVersion'] = $vi.FileVersion
  }
}

$o.services = [ordered]@{}
foreach ($sn in 'SunshineService', 'SMLVddAssistant') {
  $s = Get-Service -Name $sn -ErrorAction SilentlyContinue
  $o.services[$sn] = if ($s) { "$($s.Status)|$($s.StartType)" } else { 'ABSENT' }
}
$o.processes = @(Get-Process SunMoonLink, smcore, sunshine, sunshinesvc, Uninstall* -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Name):$($_.Id)" }) -join ','
$o.listeningPorts = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 47984, 47989, 47990, 48010 } | ForEach-Object { "$($_.LocalPort):$($_.OwningProcess)" }) -join ','

$rec = Get-ItemProperty -Path 'HKLM:\SOFTWARE\SunMoonLink\Vdd' -ErrorAction SilentlyContinue
$o.vddRecordExists = ($null -ne $rec)
$o.vddRecord = @()
$o.vddRecordHash = ''
if ($rec) {
  $vals = @($rec.PSObject.Properties | Where-Object { $_.Name -notmatch '^PS' } | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value -join ',')" })
  $o.vddRecord = $vals
  $o.vddRecordHash = SHA ($vals -join ';')
}
$o.zakoTech = (& "$sys\reg.exe" query 'HKLM\SOFTWARE\ZakoTech' /s /reg:64 2>&1 | Out-String).Trim()

$o.vddStatus = [ordered]@{ raw = '' }
$o.apiConfig = [ordered]@{ raw = '' }
$o.displays = [ordered]@{ raw = '' }
$o.hostConf = [ordered]@{ exists = $false; outputNameLines = @(); fecLines = @(); vddLines = @(); hash = '' }
$tokPath = Join-Path $InstallDir 'config\local-auth.token'
if (Test-Path -LiteralPath $tokPath) {
  $tok = (Get-Content -LiteralPath $tokPath -Raw).Trim()
  $raw = (& "$sys\curl.exe" -sk -m 6 -H "X-Sunshine-Local-Token: $tok" https://127.0.0.1:47990/api/vdd/status 2>&1 | Out-String).Trim()
  $o.vddStatus.raw = $raw
  try { $j = $raw | ConvertFrom-Json; $o.vddStatus.state = $j.state; $o.vddStatus.installed = $j.installed; $o.vddStatus.running = $j.running; $o.vddStatus.monitor_active = $j.monitor_active; $o.vddStatus.problem_code = $j.problem_code; $o.vddStatus.version_supported = $j.version_supported; $o.vddStatus.control_available = $j.control_available } catch { }
  $cfgRaw = (& "$sys\curl.exe" -sk -m 6 -H "X-Sunshine-Local-Token: $tok" https://127.0.0.1:47990/api/config 2>&1 | Out-String).Trim()
  $o.apiConfig.raw = $cfgRaw
  try { $cj = $cfgRaw | ConvertFrom-Json; $o.apiConfig.fec_percentage = [string]$cj.fec_percentage; $o.apiConfig.fec_auto = [string]$cj.fec_auto; $o.apiConfig.fec_auto_max_percentage = [string]$cj.fec_auto_max_percentage } catch { }
  $crt = Join-Path $env:LOCALAPPDATA 'SunMoonLink\client.crt'
  $key = Join-Path $env:LOCALAPPDATA 'SunMoonLink\client.key'
  if ((Test-Path -LiteralPath $crt) -and (Test-Path -LiteralPath $key)) {
    $o.displays.raw = (& "$sys\curl.exe" -sk -m 6 --cert $crt --key $key https://127.0.0.1:47984/displays 2>&1 | Out-String).Trim()
  } else { $o.displays.raw = 'client_cert_absent' }
}
$confP = Join-Path $InstallDir 'config\sunshine.conf'
if (Test-Path -LiteralPath $confP) {
  $cf = @(Get-Content -LiteralPath $confP -Encoding UTF8 | ForEach-Object { [string]$_ })
  $o.hostConf.exists = $true
  $o.hostConf.hash = (FH $confP)
  $o.hostConf.outputNameLines = @($cf | Where-Object { $_ -match '^\s*output_name' })
  $o.hostConf.vddLines = @($cf | Where-Object { $_ -match '^\s*vdd_' })
  $o.hostConf.fecLines = @($cf | Where-Object { $_ -match '^\s*fec_' })
}

$drvOut = (& "$sys\pnputil.exe" /enum-drivers 2>&1 | Out-String)
$blocks = @($drvOut -split "(`r?`n){2,}")
$disp = @()
foreach ($b in $blocks) {
  if ($b -notmatch '(?im)^\s*Class Name:\s+Display') { continue }
  $pub = if ($b -match '(?im)Published Name:\s*(.+)$') { $Matches[1].Trim() } else { '' }
  $orig = if ($b -match '(?im)Original Name:\s*(.+)$') { $Matches[1].Trim() } else { '' }
  $prov = if ($b -match '(?im)Provider Name:\s*(.+)$') { $Matches[1].Trim() } else { '' }
  $ver = if ($b -match '(?im)Driver Version:\s*(.+)$') { $Matches[1].Trim() } else { '' }
  $sign = if ($b -match '(?im)Signer Name:\s*(.+)$') { $Matches[1].Trim() } else { '' }
  $disp += [ordered]@{ publishedName = $pub; originalName = $orig; providerName = $prov; driverVersion = $ver; signerName = $sign }
}
$disp = @($disp | Sort-Object { $_.publishedName })
$o.driverStoreDisplay = $disp
$o.driverStoreMttMatches = @($disp | Where-Object { $_.originalName -match '(?i)mttvdd' -or $_.providerName -match '(?i)MikeTheTech' }).Count
$o.driverStoreZakoMatches = @($disp | Where-Object { $_.originalName -match '(?i)zakovdd' -or $_.providerName -match '(?i)Zako' }).Count

$o.displayPnp = @()
foreach ($d in @(Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Sort-Object InstanceId)) {
  $o.displayPnp += [ordered]@{
    instanceId     = $d.InstanceId; friendlyName = $d.FriendlyName; status = [string]$d.Status; problem = [string]$d.Problem; problemCode = [string]$d.ProblemCode
    hardwareIds    = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_HardwareIds' -ErrorAction SilentlyContinue).Data -join ',')
    driverVersion  = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_DriverVersion' -ErrorAction SilentlyContinue).Data)
    infPath        = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_DriverInfPath' -ErrorAction SilentlyContinue).Data)
    provider       = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_DriverProvider' -ErrorAction SilentlyContinue).Data)
    service        = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_Service' -ErrorAction SilentlyContinue).Data)
  }
}
$o.monitorPnp = @(Get-PnpDevice -Class Monitor -ErrorAction SilentlyContinue | Sort-Object InstanceId | ForEach-Object { "$($_.Status)|$($_.ProblemCode)|$($_.FriendlyName)|$($_.InstanceId)" })
$o.external = [ordered]@{
  gameViewer = @($o.displayPnp | Where-Object { $_.hardwareIds -match 'GameViewer' -or $_.friendlyName -match 'GameViewer' })
}

$o.certs = [ordered]@{}
foreach ($store in 'Root', 'TrustedPublisher') {
  $all = @(Get-ChildItem "Cert:\LocalMachine\$store" -ErrorAction SilentlyContinue | Sort-Object Thumbprint)
  $t = @($all | ForEach-Object { $_.Thumbprint })
  $o.certs[$store] = [ordered]@{ count = $t.Count; thumbsHash = (SHA ($t -join ',')); has0BDD = @($t | Where-Object { $_ -match '^0BDD' }).Count }
  Set-Content -LiteralPath (Join-Path $OutDir "$Label-certs-$store.txt") -Value (@($all | ForEach-Object { "$($_.Thumbprint)|$($_.Subject)" })) -Encoding UTF8
}

$scrScript = Join-Path $ScriptDir 'screens.ps1'
$scrJson = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $scrScript 2>$null | Out-String).Trim()
$o.screensRaw = $scrJson
try { $so = $scrJson | ConvertFrom-Json; $o.screenCount = $so.screen_count; $o.screens = $so.screens; $o.screensHash = SHA (($so.screens | ForEach-Object { "$($_.device)|$($_.primary)|$($_.x),$($_.y)|$($_.width)x$($_.height)|$($_.modeWidth)x$($_.modeHeight)@$($_.hz)" }) -join ';') } catch { }
Set-Content -LiteralPath (Join-Path $OutDir "$Label-screens.json") -Value $scrJson -Encoding UTF8

$cfgDir = Join-Path $InstallDir 'config'
$o.config = [ordered]@{}
foreach ($f in 'sunshine.conf', 'apps.json', 'sunshine_state.json', 'sunshine_state.json.bak', 'local-auth.token') { $p = Join-Path $cfgDir $f; $o.config[$f + "_exists"] = (Test-Path -LiteralPath $p); $o.config[$f + "_hash"] = (FH $p) }
$ccPath = "$env:APPDATA\SunMoonLink\config.json"
if (Test-Path -LiteralPath $ccPath) {
  $o.config.clientConfigExists = $true
  $o.config.clientConfigHash = (FH $ccPath)
  try {
    $cc = Get-Content -LiteralPath $ccPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $o.config.clientDevices = @($cc.devices | ForEach-Object { "name=$($_.name);host=$($_.host);paired=$($_.paired);bidirectional=$($_.bidirectional);peerUuid=$($_.peerUuid);revoked=$($_.revoked);mode=$($_.mode)" })
    $o.config.clientHasPwdEnc = ($cc.pairingPasswordEnc -ne $null -and [string]$cc.pairingPasswordEnc -ne '')
  } catch { $o.config.clientConfigParseError = $_.Exception.Message }
} else { $o.config.clientConfigExists = $false; $o.config.clientConfigHash = '' }
$o.configDirLeftovers = @()
if (Test-Path -LiteralPath $cfgDir) { $o.configDirLeftovers = @(Get-ChildItem -LiteralPath $cfgDir -Force -ErrorAction SilentlyContinue | ForEach-Object Name) }
$o.installDirFiles = @()
if (Test-Path -LiteralPath $InstallDir) { $o.installDirFiles = @(Get-ChildItem -LiteralPath $InstallDir -Force -ErrorAction SilentlyContinue | ForEach-Object Name) }
$o.installDirRemainFiles = $null
if (Test-Path -LiteralPath $InstallDir) { $o.installDirRemainFiles = @(Get-ChildItem -LiteralPath $InstallDir -Recurse -File -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName.Substring($InstallDir.Length).TrimStart('\') + '|' + $_.Length }) }

$vddRes = Join-Path $InstallDir 'resources\vdd'
$o.installedVddFiles = if (Test-Path $vddRes) { @(Get-ChildItem $vddRes -Recurse -File -ErrorAction SilentlyContinue | Sort-Object FullName | ForEach-Object { "$($_.FullName.Substring($vddRes.Length).TrimStart('\'))|$($_.Length)|$(FH $_.FullName)" }) } else { @() }
$o.legacyFiles = @()
if (Test-Path $InstallDir) { $o.legacyFiles = @(Get-ChildItem $InstallDir -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^(MttVDD|VddAssistant)' -or $_.FullName -match '\\vdd-assistant\\' } | ForEach-Object FullName) }
$o.vddDirExists = (Test-Path 'C:\VirtualDisplayDriver')
$fw = (& "$sys\netsh.exe" advfirewall firewall show rule name=all 2>&1 | Out-String)
$o.firewallRules = @($fw -split "`r?`n" | Select-String -Pattern 'SunMoonLink|Sunshine' | ForEach-Object { $_.Line.Trim() } | Select-Object -Unique)
$o.configDirs = [ordered]@{
  programData  = (Test-Path 'C:\ProgramData\SunMoonLink')
  appData      = (Test-Path "$env:APPDATA\SunMoonLink")
  localAppData = (Test-Path "$env:LOCALAPPDATA\SunMoonLink")
}
$o.uninstallEntries = @(Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue | ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } | Where-Object { $_.DisplayName -match 'SunMoonLink' } | ForEach-Object { "$($_.DisplayName)|$($_.DisplayVersion)|$($_.InstallLocation)" })

$canon = [ordered]@{
  vddRecordHash     = $o.vddRecordHash
  driverStoreDisplay = $o.driverStoreDisplay
  displayPnp        = $o.displayPnp
  monitorPnp        = $o.monitorPnp
  certs             = [ordered]@{ RootHash = $o.certs.Root.thumbsHash; RootCount = $o.certs.Root.count; TpHash = $o.certs.TrustedPublisher.thumbsHash; TpCount = $o.certs.TrustedPublisher.count }
  screensHash       = $o.screensHash; screenCount = $o.screenCount
  services          = $o.services
  installDirExists  = $o.product.dirExists
  vddDirExists      = $o.vddDirExists
  legacyFiles       = $o.legacyFiles
  configDirs        = $o.configDirs
  uninstallEntries  = $o.uninstallEntries
  external          = $o.external
}
$o.canonicalHash = SHA ($canon | ConvertTo-Json -Depth 8 -Compress)
[System.IO.File]::WriteAllText((Join-Path $OutDir "$Label-snapshot.json"), ($o | ConvertTo-Json -Depth 12), (New-Object System.Text.UTF8Encoding($false)))

$L = @()
$L += "=== A snap $Label @ $($o.meta.timestamp) host=$($o.meta.host) build=$($o.meta.build) installDir=$InstallDir ==="
$L += "product: dir=$($o.product.dirExists) SunMoonLink.exe=$($o.product.'SunMoonLink.exe'.exists)|$($o.product.'SunMoonLink.exe'.bytes)|$($o.product.'SunMoonLink.exe'.sha256)|pv=$($o.product.'SunMoonLink.exe_ProductVersion')|fv=$($o.product.'SunMoonLink.exe_FileVersion')"
$L += "product: sunshine.exe=$($o.product.'sunshine.exe'.exists)|$($o.product.'sunshine.exe'.bytes)|$($o.product.'sunshine.exe'.sha256)|pv=$($o.product.'sunshine.exe_ProductVersion')|fv=$($o.product.'sunshine.exe_FileVersion')"
$L += "product: app.asar=$($o.product.'resources\app.asar'.bytes)|$($o.product.'resources\app.asar'.sha256) smcore=$($o.product.'resources\core\smcore.exe'.bytes)|$($o.product.'resources\core\smcore.exe'.sha256) host-setup=$($o.product.'resources\host-setup.ps1'.bytes)|$($o.product.'resources\host-setup.ps1'.sha256)"
$L += "services: Sun=$($o.services.SunshineService) SMLVdd=$($o.services.SMLVddAssistant) procs=$($o.processes) ports=$($o.listeningPorts)"
$L += "vddRecord: exists=$($o.vddRecordExists) hash=$($o.vddRecordHash) values=$(($o.vddRecord -join '; '))"
$L += "vddStatus: state=$($o.vddStatus.state) installed=$($o.vddStatus.installed) running=$($o.vddStatus.running) monitor_active=$($o.vddStatus.monitor_active) problem=$($o.vddStatus.problem_code) raw=$($o.vddStatus.raw)"
$L += "apiConfig: fec_percentage=$($o.apiConfig.fec_percentage) fec_auto=$($o.apiConfig.fec_auto) fec_auto_max_percentage=$($o.apiConfig.fec_auto_max_percentage)"
$L += "displays: $($o.displays.raw)"
$L += "hostConf: exists=$($o.hostConf.exists) hash=$($o.hostConf.hash) outputName=$($o.hostConf.outputNameLines -join ' | ') vddLines=$($o.hostConf.vddLines -join ' | ') fecLines=$($o.hostConf.fecLines -join ' | ')"
$L += "driverStoreDisplay: $(($o.driverStoreDisplay | ForEach-Object { "$($_.publishedName)|$($_.originalName)|$($_.providerName)|$($_.driverVersion)|$($_.signerName)" }) -join ' ; ') mttMatches=$($o.driverStoreMttMatches) zakoMatches=$($o.driverStoreZakoMatches)"
$L += "displayPnp: $(($o.displayPnp | ForEach-Object { "$($_.instanceId)|$($_.friendlyName)|$($_.status)|$($_.problem)|$($_.problemCode)|$($_.hardwareIds)|$($_.driverVersion)|$($_.infPath)|$($_.service)" }) -join ' ; ')"
$L += "monitorPnp: $($o.monitorPnp -join ' ; ')"
$L += "certs: Root count=$($o.certs.Root.count) hash=$($o.certs.Root.thumbsHash) 0BDD=$($o.certs.Root.has0BDD); TP count=$($o.certs.TrustedPublisher.count) hash=$($o.certs.TrustedPublisher.thumbsHash) 0BDD=$($o.certs.TrustedPublisher.has0BDD)"
$L += "screens(count=$($o.screenCount)): $(($o.screens | ForEach-Object { "$($_.device)|primary=$($_.primary)|$($_.x),$($_.y)|$($_.width)x$($_.height)|mode=$($_.modeWidth)x$($_.modeHeight)@$($_.hz)" }) -join ' ; ')"
$L += "stateHash=$($o.config['sunshine_state.json_hash']) appsHash=$($o.config['apps.json_hash']) confHash=$($o.config['sunshine.conf_hash']) clientConfigExists=$($o.config.clientConfigExists) clientCfgHash=$($o.config.clientConfigHash) clientHasPwdEnc=$($o.config.clientHasPwdEnc) clientDevices=$($o.config.clientDevices -join ' ; ')"
$L += "external: gameViewer=$($o.external.gameViewer.instanceId -join ',')|$($o.external.gameViewer.status -join ',')|$($o.external.gameViewer.infPath -join ',')"
$L += "vddDirExists=$($o.vddDirExists) installedVddFiles(count=$($o.installedVddFiles.Count))=$($o.installedVddFiles -join ' ; ')"
$L += "legacyFiles=$($o.legacyFiles -join ' ; ') uninstallEntries=$($o.uninstallEntries -join ' ; ')"
$L += "configDirs: programData=$($o.configDirs.programData) appData=$($o.configDirs.appData) localAppData=$($o.configDirs.localAppData)"
$L += "installDirTopFiles: $(($o.installDirFiles) -join ' ; ')"
$L += "installDirRemainFiles(count=$($o.installDirRemainFiles.Count))"
$L += "configDirLeftovers: $(($o.configDirLeftovers) -join ' ; ')"
$L += "firewall: $($o.firewallRules -join ' ; ')"
$L += "canonicalHash=$($o.canonicalHash)"
$L -join "`n" | Set-Content -LiteralPath (Join-Path $OutDir "$Label-snapshot.txt") -Encoding UTF8
Write-Output ($L -join "`n")
