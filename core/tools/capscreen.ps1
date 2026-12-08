# Grab a rectangle of the virtual desktop with GDI BitBlt and save it as PNG.
# Needed because DXGI desktop duplication only exposes the physical adapter's DISPLAY1 here;
# the 150% panel (DISPLAY2) is driven by an indirect display adapter and is invisible to it.
# Run as: powershell -File capscreen.ps1 -Rect "-2560,0,1707,1067" -Out shot.png
param([string]$Rect = "0,0,1280,800", [string]$Out = "cap.png")

Add-Type -AssemblyName System.Drawing
Add-Type -Namespace Cap -Name Api -MemberDefinition @'
[DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
[DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h);
[DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr h, IntPtr dc);
[DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
[DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleBitmap(IntPtr dc, int w, int h);
[DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
[DllImport("gdi32.dll")] public static extern bool BitBlt(IntPtr dst, int x, int y, int w, int h, IntPtr src, int sx, int sy, uint rop);
[DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr obj);
[DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
'@

# The thread (not just the process) must be per-monitor aware, otherwise Windows virtualizes
# coordinates and a "1707 px" capture comes back as 1138 px of scaled content.
[Cap.Api]::SetThreadDpiAwarenessContext([IntPtr](-4)) | Out-Null

$parts = $Rect.Split(',') | ForEach-Object { [int]$_ }
$x = $parts[0]; $y = $parts[1]; $w = $parts[2]; $h = $parts[3]

$screen = [Cap.Api]::GetDC([IntPtr]::Zero)
$mem = [Cap.Api]::CreateCompatibleDC($screen)
$bmp = [Cap.Api]::CreateCompatibleBitmap($screen, $w, $h)
$old = [Cap.Api]::SelectObject($mem, $bmp)
$ok = [Cap.Api]::BitBlt($mem, 0, 0, $w, $h, $screen, $x, $y, 0x00CC0020)  # SRCCOPY
[Cap.Api]::SelectObject($mem, $old) | Out-Null

$img = [System.Drawing.Image]::FromHbitmap($bmp)
$img.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$img.Dispose()
[Cap.Api]::DeleteObject($bmp) | Out-Null
[Cap.Api]::DeleteDC($mem) | Out-Null
[Cap.Api]::ReleaseDC([IntPtr]::Zero, $screen) | Out-Null

if ($ok) { Write-Output ("saved {0} ({1}x{2} from {3},{4})" -f $Out, $w, $h, $x, $y) }
else { Write-Output "BitBlt failed" }
