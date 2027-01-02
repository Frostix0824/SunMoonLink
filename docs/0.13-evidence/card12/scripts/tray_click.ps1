param(
  [string]$Shot = '',
  [string]$ClickText = '',
  [switch]$Right,
  [switch]$OpenOnly,
  [string]$TooltipOut = ''
)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
if (-not ('Mouse12' -as [type])) {
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Mouse12 {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
  public static void Click(int x, int y, bool right){
    SetCursorPos(x,y); System.Threading.Thread.Sleep(150);
    mouse_event(right ? 0x0008u : 0x0002u,0,0,0,UIntPtr.Zero); System.Threading.Thread.Sleep(60);
    mouse_event(right ? 0x0010u : 0x0004u,0,0,0,UIntPtr.Zero);
  }
}
"@
}
function Get-OverflowWin {
  $wins=[System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children,[System.Windows.Automation.Condition]::TrueCondition)
  foreach($w in $wins){ if($w.Current.ClassName -match 'Overflow'){ return $w } }
  return $null
}
function Open-Overflow {
  $w = Get-OverflowWin
  if($w){ return $w }
  $cond=New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty,'Shell_TrayWnd')
  $tray=[System.Windows.Automation.AutomationElement]::RootElement.FindFirst([System.Windows.Automation.TreeScope]::Children,$cond)
  if(-not $tray){ throw 'no taskbar' }
  $all=$tray.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
  $ov=$null
  for($i=0;$i -lt $all.Count;$i++){
    if($all[$i].Current.Name -ne '显示隐藏的图标'){ continue }
    try { $pat=$all[$i].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); if($pat){ $ov=$all[$i]; break } } catch {}
  }
  if(-not $ov){
    # 任务栏 XAML 的溢出按钮不暴露 InvokePattern：按提示元素中心 x 与任务栏纵向中心点击
    $hint=$null
    for($i=0;$i -lt $all.Count;$i++){
      if($all[$i].Current.Name -eq '显示隐藏的图标'){ $hint=$all[$i]; break }
    }
    if(-not $hint){ throw 'no overflow button' }
    $hr=$hint.Current.BoundingRectangle
    $tr=$tray.Current.BoundingRectangle
    [Mouse12]::Click([int]($hr.Left + $hr.Width/2), [int]($tr.Top + 14), $false)
  } else {
    $pat=$ov.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $pat.Invoke()
  }
  Start-Sleep -Milliseconds 700
  return (Get-OverflowWin)
}
function Find-TrayIcon($w) {
  $d=$w.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
  foreach($e in $d){ if($e.Current.Name -match 'SunMoonLink'){ return $e } }
  return $null
}
function Save-Shot([string]$path) {
  $b=[System.Windows.Forms.SystemInformation]::VirtualScreen
  $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height
  $g=[System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Left,$b.Top,0,0,$bmp.Size)
  $bmp.Save($path,[System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  "saved $path"
}
function Get-MenuItems {
  $roots=[System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
  $out=@()
  foreach($e in $roots){
    if($e.Current.ControlType -eq [System.Windows.Automation.ControlType]::MenuItem){
      $out += "$($e.Current.Name) | enabled=$($e.Current.IsEnabled) | rect=$($e.Current.BoundingRectangle)"
    }
  }
  return $out
}
$w = Open-Overflow
if(-not $w){ throw 'overflow window not open' }
$icon = Find-TrayIcon $w
if(-not $icon){ throw 'SunMoonLink tray icon not found' }
$name = $icon.Current.Name
"(tray icon name) $name"
if($TooltipOut){ $name | Out-File -FilePath $TooltipOut -Encoding utf8 }
if($OpenOnly){ if($Shot){ Save-Shot $Shot }; return }
$r=$icon.Current.BoundingRectangle
$x=[int]($r.Left + $r.Width/2); $y=[int]($r.Top + $r.Height/2)
[Mouse12]::Click($x,$y,$Right.IsPresent)
Start-Sleep -Milliseconds 900
if($Shot){ Save-Shot $Shot }
if($OpenOnly){ return }
"--- menu items ---"
Get-MenuItems
if($ClickText){
  $roots=[System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
  $target=$null
  foreach($e in $roots){
    if($e.Current.ControlType -eq [System.Windows.Automation.ControlType]::MenuItem -and $e.Current.Name -like "*$ClickText*"){ $target=$e; break }
  }
  if(-not $target){ throw "menu item not found: $ClickText" }
  $mr=$target.Current.BoundingRectangle
  $mx=[int]($mr.Left + $mr.Width/2); $my=[int]($mr.Top + $mr.Height/2)
  "clicking [$($target.Current.Name)] at $mx,$my enabled=$($target.Current.IsEnabled)"
  if(-not $target.Current.IsEnabled){ throw "menu item disabled: $ClickText" }
  [Mouse12]::Click($mx,$my,$false)
  Start-Sleep -Milliseconds 900
}
