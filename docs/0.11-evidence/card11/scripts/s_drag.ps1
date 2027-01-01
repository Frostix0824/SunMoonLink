param([string]$X1,[string]$Y1,[string]$X2,[string]$Y2,[int]$Steps=60,[int]$HoldMs=300)
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class SmlDrag {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  public struct POINT { public int X, Y; }
  public static void Move(int x,int y){ SetCursorPos(x,y); }
  public static void Down(){ mouse_event(2,0,0,0,UIntPtr.Zero); }
  public static void Up(){ mouse_event(4,0,0,0,UIntPtr.Zero); }
}
'@
try { [void][SmlDrag]::SetProcessDPIAware() } catch {}
$a1=[int]$X1; $a2=[int]$Y1; $a3=[int]$X2; $a4=[int]$Y2
[SmlDrag]::Move($a1,$a2); Start-Sleep -Milliseconds 250
[SmlDrag]::Down(); Start-Sleep -Milliseconds 200
for ($i=1; $i -le $Steps; $i++) {
  $x = [int]($a1 + ($a3 - $a1) * $i / $Steps)
  $y = [int]($a2 + ($a4 - $a2) * $i / $Steps)
  [SmlDrag]::Move($x,$y); Start-Sleep -Milliseconds 25
}
if ($HoldMs -gt 0) { Start-Sleep -Milliseconds $HoldMs }
[SmlDrag]::Up(); Start-Sleep -Milliseconds 300
$p = New-Object SmlDrag+POINT; [void][SmlDrag]::GetCursorPos([ref]$p)
"drag $a1,$a2 -> $a3,$a4 steps=$Steps hold=$HoldMs now=$($p.X),$($p.Y)"
