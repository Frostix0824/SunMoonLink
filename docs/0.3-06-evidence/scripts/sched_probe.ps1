param(
  [string]$Out = "D:\dev\SunMoonLink\docs\0.3-06-evidence\T1b23-sched.txt",
  [int]$Seconds = 1860
)
# 客户端本机调度探针：每秒做一次 10ms 睡眠，记实际多睡了多少（ms）。
# 用来区分"链路晚到"与"本机被调度卡住"：链路问题时这个值应保持很小。
$deadline = (Get-Date).AddSeconds($Seconds)
$sw = [System.IO.StreamWriter]::new($Out, $false)
while ((Get-Date) -lt $deadline) {
  $t = [long]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
  $a = [System.Diagnostics.Stopwatch]::StartNew()
  Start-Sleep -Milliseconds 10
  $a.Stop()
  $sw.WriteLine("$t $($a.ElapsedMilliseconds)")
  $sw.Flush()
  Start-Sleep -Milliseconds 850
}
$sw.Dispose()
