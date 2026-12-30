param([string]$Path = '/api/vdd/status')
$tok = (Get-Content 'C:\Program Files\SunMoonLink\config\local-auth.token' -Raw).Trim()
& "$env:SystemRoot\System32\curl.exe" -sk -m 8 -H "X-Sunshine-Local-Token: $tok" ("https://127.0.0.1:47990" + $Path)