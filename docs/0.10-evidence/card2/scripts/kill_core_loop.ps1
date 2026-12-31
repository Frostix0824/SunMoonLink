param([int]$DurationSec = 40, [int]$IntervalMs = 80)
$sw = [Diagnostics.Stopwatch]::StartNew()
while ($sw.Elapsed.TotalSeconds -lt $DurationSec) {
  Get-Process smcore -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -like 'D:\dev\SunMoonLink\*' } |
    Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds $IntervalMs
}
