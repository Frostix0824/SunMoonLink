param([string]$Label='snap',[string]$OutDir='C:\sml_retest_R2\saved')
$ErrorActionPreference='Continue'
$sys="$env:SystemRoot\System32"
function SHA([string]$s){ $h=[System.Security.Cryptography.SHA256]::Create(); ([BitConverter]::ToString($h.ComputeHash([Text.Encoding]::UTF8.GetBytes($s)))).Replace('-','').ToLower() }
function FH([string]$p){ if(Test-Path -LiteralPath $p){ (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLower() } else { '' } }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$o=[ordered]@{ meta=[ordered]@{timestamp=(Get-Date -Format o);host=$env:COMPUTERNAME;build=(Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion').CurrentBuildNumber;os=[Environment]::OSVersion.VersionString} }
$inst='C:\Program Files\SunMoonLink'
$o.product=[ordered]@{ dirExists=(Test-Path -LiteralPath $inst) }
foreach($f in 'SunMoonLink.exe','sunshine.exe','resources\app.asar','resources\core\smcore.exe','Uninstall SunMoonLink.exe'){
  $p=Join-Path $inst $f
  $o.product[$f]=[ordered]@{exists=(Test-Path -LiteralPath $p);bytes=$(if(Test-Path -LiteralPath $p){(Get-Item -LiteralPath $p).Length}else{$null});sha256=(FH $p)}
  if($f -eq 'SunMoonLink.exe' -and (Test-Path -LiteralPath $p)){ $vi=(Get-Item -LiteralPath $p).VersionInfo; $o.product.productVersion=$vi.ProductVersion; $o.product.fileVersion=$vi.FileVersion }
}
$o.services=[ordered]@{}
foreach($sn in 'SunshineService','SMLVddAssistant'){
  $s=Get-Service -Name $sn -ErrorAction SilentlyContinue
  $o.services[$sn]=if($s){"$($s.Status)|$($s.StartType)"}else{'ABSENT'}
}
$o.processes=@(Get-Process SunMoonLink,smcore,sunshine,Uninstall* -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Name):$($_.Id)" }) -join ','
$o.listeningPorts=@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object {$_.LocalPort -in 47984,47989,47990,48010} | ForEach-Object { "$($_.LocalPort):$($_.OwningProcess)" }) -join ','

$rec=Get-ItemProperty -Path 'HKLM:\SOFTWARE\SunMoonLink\Vdd' -ErrorAction SilentlyContinue
$o.vddRecordExists=($null -ne $rec)
$o.vddRecord=@()
$o.vddRecordHash=''
if($rec){
  $vals=@($rec.PSObject.Properties | Where-Object {$_.Name -notmatch '^PS'} | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value -join ',')" })
  $o.vddRecord=$vals
  $o.vddRecordHash=SHA ($vals -join ';')
}
$o.zakoTech=(& "$sys\reg.exe" query 'HKLM\SOFTWARE\ZakoTech' /s /reg:64 2>&1 | Out-String).Trim()

$tokPath=Join-Path $inst 'config\local-auth.token'
$o.vddStatus=[ordered]@{raw=''}
if(Test-Path -LiteralPath $tokPath){
  $tok=(Get-Content -LiteralPath $tokPath -Raw).Trim()
  $raw=(& "$sys\curl.exe" -sk -m 6 -H "X-Sunshine-Local-Token: $tok" https://127.0.0.1:47990/api/vdd/status 2>&1 | Out-String).Trim()
  $o.vddStatus.raw=$raw
  try{ $j=$raw|ConvertFrom-Json; $o.vddStatus.state=$j.state; $o.vddStatus.installed=$j.installed; $o.vddStatus.running=$j.running; $o.vddStatus.monitor_active=$j.monitor_active; $o.vddStatus.problem_code=$j.problem_code; $o.vddStatus.version_supported=$j.version_supported; $o.vddStatus.control_available=$j.control_available }catch{}
}

$drvOut=(& "$sys\pnputil.exe" /enum-drivers 2>&1 | Out-String)
$blocks=@($drvOut -split "(`r?`n){2,}")
$disp=@()
foreach($b in $blocks){
  if($b -notmatch '(?im)^\s*Class Name:\s+Display adapters\s*$'){ continue }
  $pub=if($b -match '(?im)Published Name:\s*(.+)$'){$Matches[1].Trim()}else{''}
  $orig=if($b -match '(?im)Original Name:\s*(.+)$'){$Matches[1].Trim()}else{''}
  $prov=if($b -match '(?im)Provider Name:\s*(.+)$'){$Matches[1].Trim()}else{''}
  $ver=if($b -match '(?im)Driver Version:\s*(.+)$'){$Matches[1].Trim()}else{''}
  $sign=if($b -match '(?im)Signer Name:\s*(.+)$'){$Matches[1].Trim()}else{''}
  $disp += [ordered]@{publishedName=$pub;originalName=$orig;providerName=$prov;driverVersion=$ver;signerName=$sign}
}
$disp=@($disp | Sort-Object {$_.publishedName})
$o.driverStoreDisplay=$disp
$o.driverStoreMttMatches=@($disp | Where-Object {$_.originalName -match '(?i)mttvdd' -or $_.providerName -match '(?i)MikeTheTech'}).Count
$o.driverStoreZakoMatches=@($disp | Where-Object {$_.originalName -match '(?i)zakovdd' -or $_.providerName -match '(?i)Zako'}).Count
$o.oem73Present=@($disp | Where-Object {$_.publishedName -eq 'oem73.inf' -and $_.originalName -match '(?i)mttvdd'}).Count -gt 0

$o.displayPnp=@()
foreach($d in @(Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Sort-Object InstanceId)){
  $o.displayPnp += [ordered]@{
    instanceId=$d.InstanceId; friendlyName=$d.FriendlyName; status=[string]$d.Status; problem=[string]$d.Problem; problemCode=[string]$d.ProblemCode
    hardwareIds=((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_HardwareIds' -ErrorAction SilentlyContinue).Data -join ',')
    driverVersion=((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_DriverVersion' -ErrorAction SilentlyContinue).Data)
    infPath=((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_DriverInfPath' -ErrorAction SilentlyContinue).Data)
    provider=((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_DriverProvider' -ErrorAction SilentlyContinue).Data)
    service=((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_Service' -ErrorAction SilentlyContinue).Data)
  }
}
$o.monitorPnp=@(Get-PnpDevice -Class Monitor -ErrorAction SilentlyContinue | Sort-Object InstanceId | ForEach-Object { "$($_.Status)|$($_.ProblemCode)|$($_.FriendlyName)|$($_.InstanceId)" })
$o.external=[ordered]@{
  gameViewer=@($o.displayPnp | Where-Object {$_.hardwareIds -match 'GameViewer' -or $_.friendlyName -match 'GameViewer'})
  residualMtt=@($o.displayPnp | Where-Object {$_.hardwareIds -match 'Root\\MttVDD' -or $_.infPath -eq 'oem73.inf'})
  oem73Present=$o.oem73Present
}

$o.certs=[ordered]@{}
foreach($store in 'Root','TrustedPublisher'){
  $all=@(Get-ChildItem "Cert:\LocalMachine\$store" -ErrorAction SilentlyContinue | Sort-Object Thumbprint)
  $t=@($all | ForEach-Object { $_.Thumbprint })
  $o.certs[$store]=[ordered]@{count=$t.Count;thumbsHash=(SHA ($t -join ','));has0BDD=@($t | Where-Object {$_ -match '^0BDD'}).Count}
  Set-Content -LiteralPath (Join-Path $OutDir "$Label-certs-$store.txt") -Value (@($all | ForEach-Object { "$($_.Thumbprint)|$($_.Subject)" })) -Encoding UTF8
}

$scrScript='C:\sml_retest_R2\scripts\screens.ps1'
$scrJson=(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $scrScript 2>$null | Out-String).Trim()
$o.screensRaw=$scrJson
try{ $so=$scrJson|ConvertFrom-Json; $o.screenCount=$so.screen_count; $o.screens=$so.screens; $o.screensHash=SHA (($so.screens|ForEach-Object{"$($_.device)|$($_.primary)|$($_.x),$($_.y)|$($_.width)x$($_.height)|$($_.modeWidth)x$($_.modeHeight)@$($_.hz)"}) -join ';') }catch{}
Set-Content -LiteralPath (Join-Path $OutDir "$Label-screens.json") -Value $scrJson -Encoding UTF8

$cfgDir=Join-Path $inst 'config'
$o.config=[ordered]@{}
foreach($f in 'sunshine.conf','apps.json','sunshine_state.json','vdd_settings.xml'){ $p=Join-Path $cfgDir $f; $o.config[$f+"_exists"]=(Test-Path -LiteralPath $p); $o.config[$f+"_hash"]=(FH $p) }
$confP=Join-Path $cfgDir 'sunshine.conf'
if(Test-Path -LiteralPath $confP){
  $cf=@(Get-Content -LiteralPath $confP -Encoding UTF8 | ForEach-Object { [string]$_ })
  $o.config.outputNameLines=@($cf | Where-Object {$_ -match '^\s*output_name'})
  $o.config.vddLines=@($cf | Where-Object {$_ -match '^\s*vdd_'})
}
$ccPath="$env:APPDATA\SunMoonLink\config.json"
if(Test-Path -LiteralPath $ccPath){
  $o.config.clientConfigHash=(FH $ccPath)
  try{ $cc=Get-Content -LiteralPath $ccPath -Raw -Encoding UTF8|ConvertFrom-Json; $o.config.clientDevices=@($cc.devices | ForEach-Object { "name=$($_.name);host=$($_.host);paired=$($_.paired);bidirectional=$($_.bidirectional);peerUuid=$($_.peerUuid);certFp=$($_.certFp);revoked=$($_.revoked);mode=$($_.mode)" }); $o.config.clientHasPwdEnc=($cc.pairingPasswordEnc -ne $null -and [string]$cc.pairingPasswordEnc -ne '') }catch{ $o.config.clientConfigParseError=$_.Exception.Message }
}
$o.vddDirExists=(Test-Path 'C:\VirtualDisplayDriver')
$o.vddDirFiles=if($o.vddDirExists){ @(Get-ChildItem 'C:\VirtualDisplayDriver' -Recurse -File -ErrorAction SilentlyContinue | Sort-Object FullName | ForEach-Object { "$($_.Name)|$($_.Length)|$(FH $_.FullName)" }) } else { @() }
$vddRes=Join-Path $inst 'resources\vdd'
$o.installedVddFiles=if(Test-Path $vddRes){ @(Get-ChildItem $vddRes -Recurse -File -ErrorAction SilentlyContinue | Sort-Object FullName | ForEach-Object { "$($_.FullName.Substring($vddRes.Length).TrimStart('\'))|$($_.Length)|$(FH $_.FullName)" }) } else { @() }
$o.installedVddManifestExists=(Test-Path (Join-Path $vddRes 'manifest.json'))
$o.legacyFiles=@()
if(Test-Path $inst){ $o.legacyFiles=@(Get-ChildItem $inst -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^(MttVDD|VddAssistant)' -or $_.FullName -match '\\vdd-assistant\\' } | ForEach-Object FullName) }
$o.vddAssistantDirExists=(Test-Path 'C:\ProgramData\SunMoonLink\VddAssistant')
$fw=(& "$sys\netsh.exe" advfirewall firewall show rule name=all 2>&1 | Out-String)
$o.firewallRules=@($fw -split "`r?`n" | Select-String -Pattern 'SunMoonLink|Sunshine' | ForEach-Object { $_.Line.Trim() } | Select-Object -Unique)
$o.configDirs=[ordered]@{
  programData=(Test-Path 'C:\ProgramData\SunMoonLink')
  appData=(Test-Path "$env:APPDATA\SunMoonLink")
  localAppData=(Test-Path "$env:LOCALAPPDATA\SunMoonLink")
  uninstallRegistry=(Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*') # placeholder
}
$un=@(Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall','HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue | ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } | Where-Object { $_.DisplayName -match 'SunMoonLink' } | ForEach-Object { "$($_.DisplayName)|$($_.DisplayVersion)|$($_.InstallLocation)" })
$o.uninstallEntries=$un
$canon=[ordered]@{vddRecordHash=$o.vddRecordHash;driverStoreDisplay=$o.driverStoreDisplay;displayPnp=$o.displayPnp;monitorPnp=$o.monitorPnp;certs=[ordered]@{RootHash=$o.certs.Root.thumbsHash;RootCount=$o.certs.Root.count;TpHash=$o.certs.TrustedPublisher.thumbsHash;TpCount=$o.certs.TrustedPublisher.count};screensHash=$o.screensHash;screenCount=$o.screenCount;config=$o.config;external=$o.external;services=[ordered]@{SunshineService=$o.services.SunshineService;SMLVddAssistant=$o.services.SMLVddAssistant};vddDirExists=$o.vddDirExists;vddDirFiles=$o.vddDirFiles;legacyFiles=$o.legacyFiles}
$o.canonicalHash=SHA ($canon|ConvertTo-Json -Depth 8 -Compress)
[System.IO.File]::WriteAllText((Join-Path $OutDir "$Label-snapshot.json"),($o|ConvertTo-Json -Depth 12),(New-Object System.Text.UTF8Encoding($false)))
$L=@()
$L += "=== TC snap $Label @ $($o.meta.timestamp) host=$($o.meta.host) build=$($o.meta.build) ==="
$L += "product: dir=$($o.product.dirExists) pv=$($o.product.productVersion) fv=$($o.product.fileVersion) exe=$($o.product.'SunMoonLink.exe'.bytes)|$($o.product.'SunMoonLink.exe'.sha256) sunshine=$($o.product.'sunshine.exe'.bytes)|$($o.product.'sunshine.exe'.sha256)"
$L += "services: Sun=$($o.services.SunshineService) SMLVdd=$($o.services.SMLVddAssistant) procs=$($o.processes) ports=$($o.listeningPorts)"
$L += "vddRecord: exists=$($o.vddRecordExists) hash=$($o.vddRecordHash) values=$(($o.vddRecord -join '; '))"
$L += "vddStatus: state=$($o.vddStatus.state) installed=$($o.vddStatus.installed) running=$($o.vddStatus.running) monitor_active=$($o.vddStatus.monitor_active) problem=$($o.vddStatus.problem_code) raw=$($o.vddStatus.raw)"
$L += "driverStoreDisplay: $(($o.driverStoreDisplay|ForEach-Object{"$($_.publishedName)|$($_.originalName)|$($_.providerName)|$($_.driverVersion)|$($_.signerName)"}) -join ' ; ') mttMatches=$($o.driverStoreMttMatches) zakoMatches=$($o.driverStoreZakoMatches) oem73=$($o.oem73Present)"
$L += "displayPnp: $(($o.displayPnp|ForEach-Object{"$($_.instanceId)|$($_.friendlyName)|$($_.status)|$($_.problem)|$($_.problemCode)|$($_.hardwareIds)|$($_.driverVersion)|$($_.infPath)|$($_.service)"}) -join ' ; ')"
$L += "monitorPnp: $($o.monitorPnp -join ' ; ')"
$L += "certs: Root count=$($o.certs.Root.count) hash=$($o.certs.Root.thumbsHash) 0BDD=$($o.certs.Root.has0BDD); TP count=$($o.certs.TrustedPublisher.count) hash=$($o.certs.TrustedPublisher.thumbsHash) 0BDD=$($o.certs.TrustedPublisher.has0BDD)"
$L += "screens(count=$($o.screenCount)): $(($o.screens|ForEach-Object{"$($_.device)|primary=$($_.primary)|$($_.x),$($_.y)|$($_.width)x$($_.height)|mode=$($_.modeWidth)x$($_.modeHeight)@$($_.hz)"}) -join ' ; ')"
$L += "conf: hash=$($o.config['sunshine.conf_hash']) outputName=$($o.config.outputNameLines -join ' | ') vddLines=$($o.config.vddLines -join ' | ')"
$L += "stateHash=$($o.config['sunshine_state.json_hash']) appsHash=$($o.config['apps.json_hash']) clientCfgHash=$($o.config.clientConfigHash) clientDevices=$($o.config.clientDevices -join ' ; ')"
$L += "external: gameViewer=$($o.external.gameViewer.instanceId -join ',')|$($o.external.gameViewer.status -join ',')|$($o.external.gameViewer.infPath -join ',') residualMtt=$($o.external.residualMtt.instanceId -join ',')|$($o.external.residualMtt.status -join ',')|$($o.external.residualMtt.infPath -join ',')|$($o.external.residualMtt.driverVersion -join ',') oem73Present=$($o.oem73Present)"
$L += "vddDirExists=$($o.vddDirExists) vddDirFiles=$($o.vddDirFiles -join ' ; ')"
$L += "installedVddFiles(count=$($o.installedVddFiles.Count)): $($o.installedVddFiles -join ' ; ')"
$L += "legacyFiles=$($o.legacyFiles -join ' ; ') vddAssistantDirExists=$($o.vddAssistantDirExists) uninstallEntries=$($o.uninstallEntries -join ' ; ')"
$L += "configDirs: programData=$($o.configDirs.programData) appData=$($o.configDirs.appData) localAppData=$($o.configDirs.localAppData)"
$L += "firewall: $($o.firewallRules -join ' ; ')"
$L += "canonicalHash=$($o.canonicalHash)"
$L -join "`n" | Set-Content -LiteralPath (Join-Path $OutDir "$Label-snapshot.txt") -Encoding UTF8
Write-Output ($L -join "`n")
