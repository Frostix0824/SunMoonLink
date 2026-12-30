param([string]$Out='',[switch]$Config,[string]$Token='')
$ErrorActionPreference='Stop'
if(-not $Token){ $Token=(Get-Content 'C:\Program Files\SunMoonLink\config\local-auth.token' -Raw).Trim() }
$uri = if($Config){'https://127.0.0.1:47990/api/config'}else{'https://127.0.0.1:47990/api/runtime/sessions'}
$r=Invoke-WebRequest -Uri $uri -Headers @{'X-Sunshine-Local-Token'=$Token} -SkipCertificateCheck -TimeoutSec 10
$raw=$r.Content; $json = if($raw -is [byte[]]){[Text.Encoding]::UTF8.GetString($raw)}else{[string]$raw}
if($Out){ [IO.File]::WriteAllText($Out,$json,(New-Object Text.UTF8Encoding($false))) }
$json
