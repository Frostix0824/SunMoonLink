param([string]$Tag='snap')
Add-Type -AssemblyName System.Drawing.Common
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class ShotUtil {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  public struct RECT{public int L,T,R,B;}
  public static IntPtr FindPicture(){
    IntPtr found=IntPtr.Zero;
    EnumWindows((h,l)=>{ if(!IsWindowVisible(h)) return true; var sb=new StringBuilder(128); GetClassName(h,sb,128); if(sb.ToString()=="SunMoonLinkPicture"){ found=h; return false; } return true; }, IntPtr.Zero);
    return found;
  }
}
"@
$dir='C:\sml_supp\D\shots'; New-Item -ItemType Directory -Path $dir -Force | Out-Null
$res=@{tag=$Tag;t=(Get-Date).ToString('o')}
try{
  $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height
  $g=[System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size)
  $sp="$dir\${Tag}_screen.png"; $bmp.Save($sp,[System.Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $bmp.Dispose()
  $res.screen=(Get-Item $sp).Length
}catch{ $res.screenErr=$_.Exception.Message }
try{
  $h=[ShotUtil]::FindPicture()
  if($h -ne [IntPtr]::Zero){
    $r=New-Object ShotUtil+RECT; [ShotUtil]::GetWindowRect($h,[ref]$r) | Out-Null
    $w=$r.R-$r.L; $ht=$r.B-$r.T
    if($w -gt 0 -and $ht -gt 0){
      $bmp2=New-Object System.Drawing.Bitmap $w,$ht
      $g2=[System.Drawing.Graphics]::FromImage($bmp2)
      $hdc=$g2.GetHdc(); $ok=[ShotUtil]::PrintWindow($h,$hdc,[uint32]2); $g2.ReleaseHdc($hdc); $g2.Dispose()
      $rp="$dir\${Tag}_remote.png"; $bmp2.Save($rp,[System.Drawing.Imaging.ImageFormat]::Png)
      $res.remote=$bmp2.Width; $res.remoteOk=$ok
      $bmp2.Dispose()
    } else { $res.remoteErr="zero rect $w x $ht" }
  } else { $res.remoteErr='no picture window' }
}catch{ $res.remoteErr=$_.Exception.Message }
$res | ConvertTo-Json -Compress
