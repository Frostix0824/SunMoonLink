# 特权助手原型客户端：vddc.ps1 status|snapshot|enable|disable|restore|raw <text>
param([Parameter(Mandatory=$true)][string]$Command, [string]$Raw)

$tokenFile = 'C:\ProgramData\SunMoonLink\VddAssistant\pipe.token'
$pipeName  = 'SunMoonLink.VddAssistant'
$token = (Get-Content -LiteralPath $tokenFile -Raw).Trim()

function Get-SessionSnapshot {
    Add-Type -AssemblyName System.Windows.Forms | Out-Null
    $screens = @()
    foreach ($s in [System.Windows.Forms.Screen]::AllScreens) {
        $b = $s.Bounds
        $screens += [pscustomobject]@{
            device = $s.DeviceName
            w = $b.Width; h = $b.Height
            x = $b.X; y = $b.Y
            primary = $s.Primary
        }
    }
    $vc = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Where-Object { $_.CurrentHorizontalResolution } | Select-Object -First 1
    $obj = [pscustomobject]@{
        at = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
        session = (Get-Process -Id $PID).SessionId
        deviceState = 'before'
        displays = $screens
        primaryRefresh = if ($vc) { [int]$vc.CurrentRefreshRate } else { 0 }
        monitorIds = @(Get-PnpDevice -Class Monitor -ErrorAction SilentlyContinue | ForEach-Object { $_.InstanceId })
        lastEnd = 'dirty'
    }
    return ($obj | ConvertTo-Json -Depth 6 -Compress)
}

switch ($Command) {
    'snapshot' {
        $json = Get-SessionSnapshot
        $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json))
        $msg = "snapshot|$token|$b64"
    }
    'raw' { $msg = "raw|$token|$Raw" }
    default { $msg = "$Command|$token" }
}

$pipe = New-Object System.IO.Pipes.NamedPipeClientStream('.', $pipeName, [System.IO.Pipes.PipeDirection]::InOut)
$pipe.Connect(3000)
try {
    $sw = New-Object System.IO.StreamWriter($pipe)
    $sw.AutoFlush = $true
    $sw.Write($msg)
    $sr = New-Object System.IO.StreamReader($pipe)
    $reply = $sr.ReadToEnd()
    Write-Output $reply
} finally { $pipe.Dispose() }
