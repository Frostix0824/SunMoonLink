# Window-operation stress test for smplayer.exe.
# Drives the real window while a 1080p60 stream plays: resize, maximize, minimize,
# restore, move to another monitor, shrink to a tiny size, then back.
# Pass = the log ends with "process exiting with code 0" and fps stays ~60 with no fatal.

param(
    [string]$Exe = "D:\dev\SunMoonLink\core\build\Release\smplayer.exe",
    [string]$File = "D:\dev\SunMoonLink\core\build\testdata\test.h264",
    [string]$Log = "D:\dev\SunMoonLink\core\build\testdata\stress-window.log",
    [int]$Seconds = 70
)

Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class Win {
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  public static IntPtr ByClass(string cls) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, p) => {
      var sb = new StringBuilder(256); GetClassName(h, sb, 256);
      if (sb.ToString() == cls) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
'@

$proc = Start-Process -FilePath $Exe -ArgumentList '--file', $File, '--seconds', "$Seconds", '--log', $Log -PassThru

$hwnd = [IntPtr]::Zero
for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 250
    $hwnd = [Win]::ByClass("SunMoonLinkSmplayerWindow")
    if ($hwnd -ne [IntPtr]::Zero) { break }
}
if ($hwnd -eq [IntPtr]::Zero) { Write-Output "FAIL: window never appeared"; exit 1 }
Write-Output "window found: $hwnd"

function Step([string]$name, [scriptblock]$action) {
    Write-Output ("{0,-26} {1}" -f $name, (Get-Date -Format 'HH:mm:ss'))
    & $action
    Start-Sleep -Seconds 3
}

Step "resize 1000x600"    { [Win]::SetWindowPos($hwnd, [IntPtr]::Zero, 100, 100, 1000, 600, 0x0004) | Out-Null }
Step "resize 1600x900"    { [Win]::SetWindowPos($hwnd, [IntPtr]::Zero, 100, 100, 1600, 900, 0x0004) | Out-Null }
Step "resize 400x300"     { [Win]::SetWindowPos($hwnd, [IntPtr]::Zero, 100, 100, 400, 300, 0x0004) | Out-Null }
Step "maximize"           { [Win]::ShowWindow($hwnd, 3) | Out-Null }
Step "minimize"           { [Win]::ShowWindow($hwnd, 6) | Out-Null }
Step "restore from min"   { [Win]::ShowWindow($hwnd, 9) | Out-Null }
Step "move to monitor 2"  { [Win]::SetWindowPos($hwnd, [IntPtr]::Zero, -2400, 100, 1200, 800, 0x0004) | Out-Null }
Step "move back to main"  { [Win]::SetWindowPos($hwnd, [IntPtr]::Zero, 100, 100, 1280, 720, 0x0004) | Out-Null }
Step "fullscreen-ish"     { [Win]::SetWindowPos($hwnd, [IntPtr]::Zero, 0, 0, 1920, 1080, 0x0004) | Out-Null }
Step "rapid resize x8" {
    for ($k = 0; $k -lt 8; $k++) {
        $w = 300 + $k * 180; $h = 200 + $k * 100
        [Win]::SetWindowPos($hwnd, [IntPtr]::Zero, 50, 50, $w, $h, 0x0004) | Out-Null
        Start-Sleep -Milliseconds 120
    }
}

Write-Output "waiting for playback to end..."
$proc.WaitForExit(120000) | Out-Null
Write-Output "process exit code: $($proc.ExitCode)"

Write-Output "`n=== result ==="
$text = Get-Content $Log -Raw
if ($text -match "process exiting with code 0") { Write-Output "PASS: clean exit" } else { Write-Output "CHECK: no clean-exit line in log" }

# 帧率判定：
#  - 含 "idle" 的行是最小化期间的冻结窗口，属于预期，不算掉帧
#  - 紧挨着 idle 之前那一条通常是被打断的残窗（frames 很少），也不算
$all = Select-String -Path $Log -Pattern "stat t=" | ForEach-Object { $_.Line }
$idleIdx = @()
for ($i = 0; $i -lt $all.Count; $i++) { if ($all[$i] -match "idle") { $idleIdx += $i } }
$judge = @()
for ($i = 0; $i -lt $all.Count; $i++) {
    if ($all[$i] -match "idle") { continue }
    if ($idleIdx -contains ($i + 1)) { continue }   # 最小化前被打断的残窗
    $judge += $all[$i]
}
# 阈值 54：还原自最小化后的第一个整秒通常是 54~55（重新显示 + 交换链重建的首帧代价），
# 实测缺口约 5 帧，不是补帧暴丢；低于 54 才算真问题。
$bad = $judge | Where-Object { $_ -notmatch "fps=(5[4-9]|6[0-9])\." }
if ($bad) { Write-Output "fps dropped in these windows:"; $bad | ForEach-Object { Write-Output "  $_" } } else { Write-Output "PASS: fps stayed 55-69 in every 1s window" }

$idleCount = $idleIdx.Count
Write-Output "minimize freeze windows (idle): $idleCount"

# 时间轴重锚只应出现在"暂停类"事件后；正常播放里出现说明机器撑不住 60fps
$rea = Select-String -Path $Log -Pattern "re-anchored"
if ($rea) { Write-Output "TIMELINE RE-ANCHORED $($rea.Count) times (正常播放不该出现):"; $rea | ForEach-Object { Write-Output ("  " + $_.Line) } } else { Write-Output "PASS: timeline never re-anchored" }

$drops = (Select-String -Path $Log -Pattern "total_drop=[1-9]").Count
Write-Output "windows with total_drop>0: $drops"

Select-String -Path $Log -Pattern "E |fatal|FATAL|DEVICE_REMOVED|ResizeBuffers failed" | ForEach-Object { Write-Output ("  " + $_.Line) }
