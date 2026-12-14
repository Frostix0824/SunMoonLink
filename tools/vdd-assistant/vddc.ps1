# 特权助手客户端（交互会话里跑）：vddc.ps1 <命令>
# 命令：
#   status | snapshot | enable | disable | restore | replay
#   virtual <display> <w> <h> <hz>   = enable + 摆到主屏右侧(扩展) + 设模式
#   physical                        = disable + 按快照回放分辨率/位置/主屏
param(
  [Parameter(Mandatory=$true)][string]$Command,
  [string]$Display, [int]$W = 1920, [int]$H = 1080, [int]$Hz = 60
)

$exe = Join-Path $PSScriptRoot 'VddAssistant.exe'
$tokenFile = 'C:\ProgramData\SunMoonLink\VddAssistant\pipe.token'
$pipeName = 'SunMoonLink.VddAssistant'

function Pipe([string]$cmd) {
  $token = (Get-Content -LiteralPath $tokenFile -Raw).Trim()
  $p = New-Object System.IO.Pipes.NamedPipeClientStream('.', $pipeName, [System.IO.Pipes.PipeDirection]::InOut)
  $p.Connect(3000)
  try {
    $msg = [System.Text.Encoding]::UTF8.GetBytes("$cmd|$token")
    $p.Write($msg, 0, $msg.Length)
    $p.Flush()
    # 直接读写管道字节流：不要用 StreamWriter/StreamReader，Dispose 会连带关掉管道句柄
    # 0.3-41 修：Windows PowerShell 5.1 里 "New-Object byte[] 65536" 返回 $null，Array::CreateInstance 也不稳，
    # 统一用 [byte[]]::new()（5.1 / 7.x 实测都可用）。另外本文件必须存成 UTF-8 带 BOM：
    # 无 BOM 时 5.1 按 ANSI 解码中文注释，会把行尾吃掉、把下一行赋值吞进注释里（0.3-41 实测踩到）。
    $buf = [byte[]]::new(65536)
    $sb = New-Object System.Text.StringBuilder
    while ($true) {
      $n = $p.Read($buf, 0, $buf.Length)
      if ($n -le 0) { break }
      [void]$sb.Append([System.Text.Encoding]::UTF8.GetString($buf, 0, $n))
      if ($n -lt $buf.Length) { break }
    }
    return $sb.ToString().Trim()
  } finally { $p.Dispose() }
}

switch ($Command) {
  'status'   { Pipe 'status' }
  'enable'   { Pipe 'enable_our_vdd' }
  'disable'  { Pipe 'disable_our_vdd' }
  'restore'  { Pipe 'restore' }
  'snapshot' { & $exe --in-session snapshot; "exit=$LASTEXITCODE" }
  'replay'   { & $exe --in-session replay; "exit=$LASTEXITCODE" }
  'virtual'  {
    Pipe 'enable_our_vdd'
    if ($LASTEXITCODE -ne 0) { break }
    & $exe --in-session extend-right $Display; "extend exit=$LASTEXITCODE"
    & $exe --in-session set-mode $Display $W $H $Hz; "setmode exit=$LASTEXITCODE"
  }
  'physical' {
    Pipe 'disable_our_vdd'
    & $exe --in-session replay; "replay exit=$LASTEXITCODE"
  }
  default { "unknown command: $Command" }
}
