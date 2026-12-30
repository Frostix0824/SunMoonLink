param([string]$HandleFile,[int]$W=1280,[int]$H=720,[int]$Seconds=30)
Add-Type -AssemblyName System.Windows.Forms
$f=New-Object System.Windows.Forms.Form
$f.Text='SML-R2-RenderHost'
$f.StartPosition='Manual'
$f.Location=New-Object Drawing.Point(120,120)
$f.ClientSize=New-Object Drawing.Size($W,$H)
$f.BackColor=[Drawing.Color]::Black
$f.TopMost=$true
$f.Show()
[IO.File]::WriteAllText($HandleFile,('0x{0:X}' -f $f.Handle.ToInt64()))
$t=New-Object Windows.Forms.Timer
$t.Interval=$Seconds*1000
$t.Add_Tick({ $f.Close() })
$t.Start()
[Windows.Forms.Application]::Run($f)