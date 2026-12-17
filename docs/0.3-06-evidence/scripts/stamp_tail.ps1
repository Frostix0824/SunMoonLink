param(
    [Parameter(Mandatory = $true)][string]$Raw,
    [Parameter(Mandatory = $true)][string]$Out,
    [int]$MaxSec = 360
)

# 给 smcore 的 stdout 逐行加时间戳，不碰二进制本身。
# t0 = 第一次出现 "AUDIO stream started" 的那一行（音频流建立时刻，ASTAT 窗口以它为锚）。
# 每行前缀：[+<ms>] = 相对 t0 的毫秒偏移；t0 之前的行写 [--]。

$ErrorActionPreference = 'Stop'
$t0 = $null
$done = 0
$deadline = (Get-Date).AddSeconds($MaxSec)
$sw = New-Object System.IO.StreamWriter($Out, $false, (New-Object System.Text.UTF8Encoding($false)))
$sw.AutoFlush = $true
$sw.WriteLine("# stamp_tail 开始于 " + (Get-Date).ToString('yyyy-MM-dd HH:mm:ss.fff') + "，t0=AUDIO stream started 行")

while ((Get-Date) -lt $deadline) {
    if (Test-Path -LiteralPath $Raw) {
        try {
            # 必须用 FileShare.ReadWrite 打开：另一个进程正把 stdout 重定向写进这个文件，
            # File.ReadAllText 默认 FileShare.Read 会直接被拒（file in use）。
            $fs = [System.IO.File]::Open($Raw, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
            $sr = New-Object System.IO.StreamReader($fs, [System.Text.Encoding]::UTF8)
            $all = $sr.ReadToEnd()
            $sr.Dispose()
            $fs.Dispose()
            $lines = $all -split "`r?`n"
            if ($lines.Count -gt 0 -and $lines[-1] -eq '') {
                $lines = $lines[0..($lines.Count - 2)]
            }
            while ($done -lt $lines.Count) {
                $line = $lines[$done]
                $done++
                if ($null -eq $t0 -and $line -match 'AUDIO stream started') {
                    $t0 = Get-Date
                    $sw.WriteLine($t0.ToString('HH:mm:ss.fff') + " [+0ms] " + $line + "   <= t0")
                } elseif ($null -eq $t0) {
                    $sw.WriteLine((Get-Date).ToString('HH:mm:ss.fff') + " [--] " + $line)
                } else {
                    $ms = [long](((Get-Date) - $t0).TotalMilliseconds)
                    $sw.WriteLine((Get-Date).ToString('HH:mm:ss.fff') + " [+" + $ms + "ms] " + $line)
                }
                if ($line -match '已停止，共收到') {
                    $sw.WriteLine("# 串流结束于 " + (Get-Date).ToString('yyyy-MM-dd HH:mm:ss.fff'))
                    $sw.Dispose()
                    exit 0
                }
            }
        } catch {
            # 文件正被写，重试
        }
    }
    Start-Sleep -Milliseconds 200
}
$sw.WriteLine("# stamp_tail 到期退出 " + (Get-Date).ToString('yyyy-MM-dd HH:mm:ss.fff'))
$sw.Dispose()
