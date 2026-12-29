$ErrorActionPreference = 'Continue'
$wd = 'C:\Users\L\c16-verify'
$out = "$wd\c_results.txt"
$logFile = 'C:\ProgramData\SunMoonLink\VddAssistant\assistant.log'
$exe = 'C:\Program Files\SunMoonLink\tools\vdd-assistant\VddAssistant.exe'
$token = (Get-Content 'C:\ProgramData\SunMoonLink\VddAssistant\pipe.token' -Raw -Encoding UTF8).Trim()
$linesBefore = (Get-Content $logFile -Encoding UTF8).Count

function Send-Pipe([string]$cmd, [string]$extra) {
  try {
    $msg = if ($null -eq $extra) { "$cmd|$token" } else { "$cmd|$token|$extra" }
    $pipe = New-Object System.IO.Pipes.NamedPipeClientStream('.', 'SunMoonLink.VddAssistant', [System.IO.Pipes.PipeDirection]::InOut)
    $pipe.Connect(3000)
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($msg)
    $pipe.Write($bytes, 0, $bytes.Length)
    $pipe.Flush()
    $sr = New-Object System.IO.StreamReader($pipe, [System.Text.Encoding]::UTF8)
    $resp = $sr.ReadToEnd()
    $pipe.Dispose()
    return $resp.Trim()
  } catch { return "PIPE_ERR: $($_.Exception.Message)" }
}

$b64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes("probe=1`n"))
$results = @()
foreach ($c in @(
  @('status', $null),
  @('get_snapshot', $null),
  @('snapshot', $b64),
  @('enable_our_vdd', $null),
  @('disable_our_vdd', $null),
  @('set_topology', 'extend'),
  @('restore', $null),
  @('mark_restored', $null),
  @('prepare', $null),
  @('repair', $null),
  @('topology', $b64),
  @('pending_replay', $b64),
  @('arm', '30|40|0'),
  @('needs_manual', 'c16-test'),
  @('check_session', $null)
)) {
  $r = Send-Pipe $c[0] $c[1]
  $results += ("PIPE {0} => {1}" -f $c[0], $r)
}

"=== in-session CLI ===" | Out-Null
$cliCmds = @(
  @('--in-session','replay'),
  @('--in-session','snapshot'),
  @('--in-session','set-mode','\\.\DISPLAY28','1920','1080','60'),
  @('--in-session','extend-right','\\.\DISPLAY28'),
  @('--in-session','our-display'),
  @('--in-session','detach','\\.\DISPLAY28','--drill')
)
$cliOut = @()
foreach ($cc in $cliCmds) {
  $o = & $exe @cc 2>&1 | Out-String
  $cliOut += ("CLI {0} => exit={1} out={2}" -f ($cc -join ' '), $LASTEXITCODE, ($o.Trim() -replace "`r?`n", ' | '))
}

$all = @("== PIPE ==") + $results + @("== CLI ==") + $cliOut
$all | Out-File $out -Encoding utf8

Start-Sleep -Milliseconds 500
$allLines = Get-Content $logFile -Encoding UTF8
$newLines = $allLines[$linesBefore..($allLines.Count - 1)]
$newLines | Out-File "$wd\c_assistant_log_new.txt" -Encoding utf8
"NEW_LOG_LINES=$($newLines.Count)" | Out-File $out -Append -Encoding utf8
$newLines | Out-File $out -Append -Encoding utf8