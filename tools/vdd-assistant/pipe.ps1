# 往虚拟屏助手管道发一条命令并打印回执（演练/自查用）。
# 用法: .\pipe.ps1 status | .\pipe.ps1 check_session | .\pipe.ps1 "arm" "30|60"
param(
  [Parameter(Mandatory = $true)][string]$Cmd,
  [string]$Extra = ''
)
$ErrorActionPreference = 'Stop'
$root = 'C:\ProgramData\SunMoonLink\VddAssistant'
$tok = (Get-Content (Join-Path $root 'pipe.token') -Raw).Trim()
$msg = if ($Extra) { "$Cmd|$tok|$Extra" } else { "$Cmd|$tok" }

$pipe = New-Object System.IO.Pipes.NamedPipeClientStream('.', 'SunMoonLink.VddAssistant', [System.IO.Pipes.PipeDirection]::InOut)
$pipe.Connect(3000)
$utf8 = New-Object System.Text.UTF8Encoding($false)
$sw = New-Object System.IO.StreamWriter($pipe, $utf8, 4096, $true)
$sw.AutoFlush = $true
$sw.Write($msg)
$pipe.Flush()
$pipe.WaitForPipeDrain()
$sr = New-Object System.IO.StreamReader($pipe, $utf8, $false, 4096, $true)
$reply = ''
try { $reply = $sr.ReadToEnd().Trim() } catch { }
try { $sw.Dispose() } catch { }
try { $sr.Dispose() } catch { }
try { $pipe.Dispose() } catch { }
$reply
