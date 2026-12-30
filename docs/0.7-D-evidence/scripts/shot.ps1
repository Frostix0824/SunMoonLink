param([string]$Out)
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$b=[System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp=New-Object System.Drawing.Bitmap($b.Width,$b.Height);$g=[System.Drawing.Graphics]::FromImage($bmp);$g.CopyFromScreen($b.Left,$b.Top,0,0,$bmp.Size);$g.Dispose();$bmp.Save($Out,[System.Drawing.Imaging.ImageFormat]::Png);$bmp.Dispose();"shot=$Out $($b.Width)x$($b.Height)"