Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$form = New-Object System.Windows.Forms.Form
$form.Text = 'SML-T3-MARKER'
$form.BackColor = [System.Drawing.Color]::FromArgb(200, 30, 30)
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point(2100, 200)
$form.Size = New-Object System.Drawing.Size(1000, 600)
$form.TopMost = $true

$label = New-Object System.Windows.Forms.Label
$label.Text = "SML T3`r`nVIRTUAL DESKTOP"
$label.ForeColor = 'White'
$label.Font = New-Object System.Drawing.Font('Segoe UI', 40, [System.Drawing.FontStyle]::Bold)
$label.Dock = 'Fill'
$label.TextAlign = 'MiddleCenter'
$form.Controls.Add($label)

[System.Windows.Forms.Application]::Run($form)
