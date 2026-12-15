param([string]$TokenMode = 'missing')   # missing | empty | wrong | deny
# Builds a throw-away config dir that mimics the installed layout, then runs a local pair attempt
# against it so the "token unusable" messages can be captured. Never prints the real token.
$tmp = Join-Path $env:TEMP ("sml-tokencase-$TokenMode-" + [guid]::NewGuid().ToString('N').Substring(0,8))
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
Copy-Item 'C:\Program Files\SunMoonLink\config\sunshine_state.json' (Join-Path $tmp 'sunshine_state.json') -Force
$tokenPath = Join-Path $tmp 'local-auth.token'
switch ($TokenMode) {
  'missing' { }
  'empty'   { New-Item -ItemType File -Path $tokenPath | Out-Null }
  'wrong'   { Set-Content -LiteralPath $tokenPath -Value 'deadbeef-not-the-real-token' -NoNewline }
  'deny'    {
    $real = Get-Content 'C:\Program Files\SunMoonLink\config\local-auth.token' -Raw
    Set-Content -LiteralPath $tokenPath -Value $real -NoNewline
    $me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    & icacls $tokenPath /inheritance:r /grant:r "$($me):(F)" /deny "$($me):(R)" | Out-Null
  }
}
Write-Output $tmp
