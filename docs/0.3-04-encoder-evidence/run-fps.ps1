param([int]$Fps = 60, [int]$Seconds = 60, [string]$Tag = 'run')
$ErrorActionPreference = 'Stop'
$exe = 'D:\dev\SunMoonLink\core\build\Release\smcore.exe'
$outDir = 'D:\dev\SunMoonLink\docs\0.3-04-encoder-evidence'
if (!(Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir | Out-Null }
$log = Join-Path $outDir ("{0}-stdout.txt" -f $Tag)
$hostLog = 'C:\Program Files\SunMoonLink\config\sunshine.log'
$before = (Get-Item -LiteralPath $hostLog).Length

$args = @('--host','127.0.0.1','--fps',"$Fps",'--codec','h264','--width','2560','--height','1440',
          '--bitrate','30000','--seconds',"$Seconds",'--init-stress','1')

# 把真正的命令行一字不差写进证据文件开头：0.3-13 的教训是「传进去≠生效」，
# 所以这批证据要能自己证明 --fps 传的是多少，而不是靠读日志的人猜。
# （Start-Process 的重定向会把目标文件截断，所以先写临时文件，退出后再拼起来）
$raw = Join-Path $env:TEMP ("sml-fps-{0}-{1}.txt" -f $Tag, [guid]::NewGuid().ToString('N').Substring(0,8))

$sw = Get-Date
$p = Start-Process -FilePath $exe -ArgumentList $args -RedirectStandardOutput $raw -PassThru -WindowStyle Hidden
$p.WaitForExit(($Seconds + 30) * 1000) | Out-Null
$elapsed = ((Get-Date) - $sw).TotalSeconds

$header = @(
  ("# cmd: {0} {1}" -f $exe, ($args -join ' ')),
  ("# run: fps={0} seconds={1} exit={2} wall={3:n1}s finished={4}" -f $Fps, $Seconds, $p.ExitCode, $elapsed, (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
)
($header + (Get-Content -LiteralPath $raw)) | Set-Content -LiteralPath $log -Encoding utf8
Remove-Item -LiteralPath $raw -Force
$p.WaitForExit(($Seconds + 30) * 1000) | Out-Null
$elapsed = ((Get-Date) - $sw).TotalSeconds

# host log slice for this run
$fs = [System.IO.File]::Open($hostLog, 'Open', 'Read', 'ReadWrite')
$fs.Seek($before, 'Begin') | Out-Null
$sr = New-Object System.IO.StreamReader($fs)
$slice = $sr.ReadToEnd()
$sr.Dispose(); $fs.Dispose()
$slicePath = Join-Path $outDir ("{0}-host.txt" -f $Tag)
$slice | Out-File -LiteralPath $slicePath -Encoding utf8

$vstat = Select-String -LiteralPath $log -Pattern '^VSTAT ' | ForEach-Object { $_.Line }
"tag=$Tag fps=$Fps seconds=$Seconds exit=$($p.ExitCode) wall=${elapsed}s"
"--- VSTAT ---"
$vstat
"--- host key lines ---"
($slice -split "`r?`n") | Where-Object { $_ -match 'Client framerate|Requested frame rate|Adjusted capture rate|Minimum frame time|Creating encoder \[h264|Found H\.264|Client requested stream resolution|First video packet' }
