# T07 任务 1 主机侧取证：记录被控端真实光标轨迹（绝对模式落点误差的唯一硬证据）。
#
#   -Mode track  采 120 秒光标位置，写入 CSV（只在位置变化时写一行）
#   -Mode check  拿客户端驱动表里的期望落点做比对（期望点是客户端按「画幅映射」算出来的帧坐标）
#
# 用法（在被控机上跑）：
#   pwsh -File t07-host-track.ps1 -Mode track -Seconds 120 -Out C:\t07-cursor.csv
#   pwsh -File t07-host-track.ps1 -Mode check -Csv C:\t07-cursor.csv -Expected "228,129;960,129;..."
param(
  [ValidateSet('track', 'check')] [string]$Mode = 'track',
  [int]$Seconds = 120,
  [string]$Out = 'C:\t07-cursor.csv',
  [string]$Csv = 'C:\t07-cursor.csv',
  [string]$Expected = '',
  [int]$Tol = 3
)

Add-Type @'
using System;
using System.Runtime.InteropServices;
public class TC {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  public struct POINT { public int X, Y; }
}
'@
[TC]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null

if ($Mode -eq 'track') {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $lines = New-Object System.Collections.Generic.List[string]
  $lines.Add('t_ms,x,y')
  $last = $null
  $samples = 0
  while ($sw.Elapsed.TotalSeconds -lt $Seconds) {
    $p = New-Object TC+POINT
    if ([TC]::GetCursorPos([ref]$p)) {
      $samples++
      if (-not $last -or $last.X -ne $p.X -or $last.Y -ne $p.Y) {
        $lines.Add("$([int]$sw.Elapsed.TotalMilliseconds),$($p.X),$($p.Y)")
        $last = New-Object TC+POINT
        $last.X = $p.X; $last.Y = $p.Y
      }
    }
    [System.Threading.Thread]::Sleep(5)
  }
  $lines | Set-Content $Out -Encoding utf8
  "samples=$samples changes=$($lines.Count - 1) -> $Out  屏幕 $([TC]::GetSystemMetrics(0))x$([TC]::GetSystemMetrics(1))"
  exit 0
}

# ---- check ----
$rows = Import-Csv $Csv
"轨迹段数（位置变化次数）= $($rows.Count - 1)"
"首末位置: $($rows[0].x),$($rows[0].y) -> $($rows[-1].x),$($rows[-1].y)"
"--- 位置段（t_ms, x, y, 停留ms） ---"
for ($i = 0; $i -lt $rows.Count; $i++) {
  $stay = if ($i + 1 -lt $rows.Count) { [int]$rows[$i + 1].t_ms - [int]$rows[$i].t_ms } else { 'last' }
  "  $($rows[$i].t_ms)`t$($rows[$i].x),$($rows[$i].y)`t$stay"
}

if ($Expected) {
  "--- 期望落点比对（容差 $Tol px） ---"
  $pts = $Expected.Split(';') | Where-Object { $_ }
  $worst = 0
  $n = 0
  foreach ($pt in $pts) {
    $xy = $pt.Split(',')
    $ex = [int]$xy[0]; $ey = [int]$xy[1]
    $best = $null; $bestD = [double]::MaxValue; $bestT = 0
    foreach ($r in $rows) {
      $dx = [int]$r.x - $ex; $dy = [int]$r.y - $ey
      $d = [Math]::Sqrt($dx * $dx + $dy * $dy)
      if ($d -lt $bestD) { $bestD = $d; $bestT = $r.t_ms; $best = "$($r.x),$($r.y)" }
    }
    $ok = if ($bestD -le $Tol) { 'OK' } else { 'FAIL' }
    if ($bestD -gt $worst) { $worst = $bestD }
    "{0,2}  期望 {1,5},{2,-5} 实测最接近 {3,-11} 误差 {4,5:F2} px  t={5}ms  {6}" -f $n, $ex, $ey, $best, $bestD, $bestT, $ok
    $n++
  }
  "最大误差 = {0:F2} px，判据 <= {1} px -> {2}" -f $worst, $Tol, $(if ($worst -le $Tol) { 'PASS' } else { 'FAIL' })
}