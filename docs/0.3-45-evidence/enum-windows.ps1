# 0.3-45 三验收：列出可见顶层窗口（pid / 句柄 / 类名 / 标题）
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class EnumW {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
}
"@
$rows = @()
$cb = {
  param($h, $l)
  if ([EnumW]::IsWindowVisible($h)) {
    $sb = New-Object System.Text.StringBuilder 300
    [EnumW]::GetWindowTextW($h, $sb, 300) | Out-Null
    if ($sb.Length -gt 0) {
      $cn = New-Object System.Text.StringBuilder 200
      [EnumW]::GetClassNameW($h, $cn, 200) | Out-Null
      $p = 0
      [EnumW]::GetWindowThreadProcessId($h, [ref]$p) | Out-Null
      $script:rows += ("{0}`t{1}`t{2}`t{3}" -f $h.ToString(), $p, $cn.ToString(), $sb.ToString())
    }
  }
  return $true
}
[EnumW]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null
$rows | Where-Object { $_ -match "SunMoon|提示|配对|Electron" }
