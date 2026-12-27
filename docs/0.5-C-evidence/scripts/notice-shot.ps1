# 0.5-C 3a：等界面提示真正出现（页面内轮询），一出现立刻系统级抓屏（提示只活 2 秒）
param(
  [string]$Tag = 's3a_av1_notice',
  [int]$Res = 1080,
  [int]$AfterSecs = 15
)
$ErrorActionPreference = 'Stop'
$ROOT = 'D:\dev\SunMoonLink'
$SCR  = "$ROOT\docs\0.5-B7-evidence\scripts"
$OUT  = "$ROOT\docs\0.5-C-evidence"
$CORE = "$ROOT\core\build\stream-ui.tab1.log"
$DEV  = 'dev_1798293660603_0'
$resKey = if ($Res -eq 1080) { '1080P' } else { '2K' }

function Talk($e) {
  $raw = & node "$SCR\cdp.js" eval $e
  if ($LASTEXITCODE -ne 0) { throw "cdp eval failed: $e" }
  $o = $raw | ConvertFrom-Json
  if ($o -is [string] -and $o -match '^[\[\{]') { $o = $o | ConvertFrom-Json }
  return $o
}
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System;using System.Runtime.InteropServices;
public class WC06 { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); }
"@

Talk "(async()=>{ for(const t of (S.tabs||[]).slice()){ try{ await videoUnmount(t.id); }catch(e){} } await new Promise(r=>setTimeout(r,8000)); S.codecMode='av1'; setStreamPref('$DEV','res','$resKey'); setStreamPref('$DEV','fps','60 帧'); S.mode='physical'; S.screens=[0]; return {tabs:(S.tabs||[]).length}; })()" | Out-Null
Talk "(async()=>{ await setDispMode('无边框全屏'); await new Promise(r=>setTimeout(r,800)); return S.rd.dispMode; })()" | Out-Null
if (Test-Path $CORE) { Move-Item -Force -LiteralPath $CORE -Destination "$CORE.prev" }

$p = Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if ($p) { [WC06]::ShowWindow($p.MainWindowHandle, 4) | Out-Null; [WC06]::SetForegroundWindow($p.MainWindowHandle) | Out-Null }

$t0 = Get-Date
Talk "(async()=>{ await startStreamFlow(false); return 'started'; })()" | Out-Null

# 页面内等待提示出现（最多 60 秒），一命中立刻返回
$hit = Talk "(async()=>{ return await new Promise(r=>{ const t0=Date.now(); const iv=setInterval(()=>{ const t=document.getElementById('toast'); if(t && t.textContent && t.textContent.indexOf('主机不支持')>=0 && t.style.opacity==='1'){ clearInterval(iv); r({ok:true, text:t.textContent, ms:Date.now()-t0}); } if(Date.now()-t0>60000){ clearInterval(iv); r({ok:false, text:t?t.textContent:'', ms:Date.now()-t0}); } }, 80); }); })()"

$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.X, $b.Y, 0, 0, (New-Object System.Drawing.Size($b.Width, $b.Height)))
$g.Dispose()
$bmp.Save("$OUT\$Tag`_screen.png", [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()

Start-Sleep -Seconds $AfterSecs
$txt = (Get-Content $CORE -Raw) -split "`n"
$txt | Set-Content -LiteralPath "$OUT\$Tag`_core.log" -Encoding utf8
$key = $txt | Where-Object { $_ -match 'CODEC precheck|协商结果|VSTAT' }
[pscustomobject]@{
  tag = $Tag; started = $t0.ToString('HH:mm:ss'); notice = $hit
  keyLines = ($key -join "`n")
} | ConvertTo-Json -Depth 6
