param([string]$OutFile = 'C:\Users\L\Desktop\0.4A-I\hwnd.txt')
Add-Type -AssemblyName System.Windows.Forms
$form = New-Object System.Windows.Forms.Form
$form.Text = 'SML-0.4A-HostWindow'
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point(40, 40)
$form.Size = New-Object System.Drawing.Size(640, 360)
$form.Show()
[System.Windows.Forms.Application]::DoEvents()
Set-Content -LiteralPath $OutFile -Value ("0x{0:X}" -f $form.Handle.ToInt64()) -Encoding ascii
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 500
$deadline = (Get-Date).AddMinutes(120)
$timer.Add_Tick({
  if ((Get-Date) -gt $deadline) { $form.Close() }
})
$timer.Start()
[System.Windows.Forms.Application]::Run($form)