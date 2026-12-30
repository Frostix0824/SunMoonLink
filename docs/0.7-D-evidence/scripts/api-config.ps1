param([string]$OutJson='', [string]$OutText='', [string]$Token='')
$ErrorActionPreference='Stop'
if(-not $Token){ $Token=(Get-Content 'C:\Program Files\SunMoonLink\config\local-auth.token' -Raw).Trim() }
$r=Invoke-WebRequest -Uri 'https://127.0.0.1:47990/api/config' -Headers @{'X-Sunshine-Local-Token'=$Token} -SkipCertificateCheck -TimeoutSec 10
$raw=$r.Content
if($raw -is [byte[]]){ $json=[System.Text.Encoding]::UTF8.GetString($raw) } else { $json=[string]$raw }
if($OutJson){ [System.IO.File]::WriteAllText($OutJson,$json,(New-Object System.Text.UTF8Encoding($false))) }
$obj=$json | ConvertFrom-Json
$lines=@()
$lines += "http_status=$($r.StatusCode)"
$lines += "version=$($obj.version)"
$lines += "platform=$($obj.platform) windows_build=$($obj.windows_build)"
foreach($d in $obj.display_devices){
  $data=($d.data -replace "`r?`n", ' | ')
  $lines += "device_id=$($d.device_id) :: $data"
}
$txt=$lines -join "`n"
if($OutText){ [System.IO.File]::WriteAllText($OutText,$txt,(New-Object System.Text.UTF8Encoding($false))) }
$txt