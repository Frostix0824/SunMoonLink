# 0.6.3-B evidence harness: standalone smcore with explicit --appid (AppKind::Unknown),
# hosted in a plain WinForms window, stdin commands fed by appending lines to -CmdFile.
# Keeps running until its process is stopped (or -RunSeconds elapses).
param(
  [Parameter(Mandatory=$true)][string]$Pin,
  [string]$HostIp = '192.168.31.178',
  [int]$AppId = 1191261554,
  [string]$Log = 'D:\dev\SunMoonLink\docs\0.6.3-evidence\logs\unknown_core.log',
  [string]$CmdFile = 'D:\dev\SunMoonLink\docs\0.6.3-evidence\logs\unknown_cmd.txt',
  [string]$InfoFile = 'D:\dev\SunMoonLink\docs\0.6.3-evidence\logs\unknown_harness.txt',
  [int]$RunSeconds = 900
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
if (-not ('SmlRunner' -as [type])) {
  Add-Type -TypeDefinition @'
using System;using System.IO;using System.Text;using System.Threading;using System.Diagnostics;
public class SmlRunner {
  static readonly object lk = new object();
  public static SmlRunner Current;
  Process p; StreamWriter log; Thread tout, terr, tcmd; string cmdPath; int cmdPos = 0; volatile bool stop = false;
  void W(string s){ lock(lk){ try{ log.WriteLine(s); }catch{} } }
  public static string Start(string exe, string args, string logPath, string cmdPath, string cmdFile){
    var r = new SmlRunner(); r.cmdPath = cmdFile;
    var psi = new ProcessStartInfo(exe, args){ UseShellExecute=false, RedirectStandardInput=true, RedirectStandardOutput=true, RedirectStandardError=true, CreateNoWindow=true };
    psi.StandardOutputEncoding = new UTF8Encoding(false); psi.StandardErrorEncoding = new UTF8Encoding(false);
    r.p = Process.Start(psi);
    r.log = new StreamWriter(new FileStream(logPath, FileMode.Create, FileAccess.Write, FileShare.ReadWrite), new UTF8Encoding(false)); r.log.AutoFlush = true;
    r.tout = new Thread(()=>{ string l; while((l=r.p.StandardOutput.ReadLine())!=null) r.W(l); }); r.tout.IsBackground=true; r.tout.Start();
    r.terr = new Thread(()=>{ string l; while((l=r.p.StandardError.ReadLine())!=null) r.W("[stderr] "+l); }); r.terr.IsBackground=true; r.terr.Start();
    r.tcmd = new Thread(()=>{ while(!r.stop && !r.p.HasExited){ try{ if(File.Exists(r.cmdPath)){ string[] lines = File.ReadAllLines(r.cmdPath, Encoding.UTF8); while(r.cmdPos < lines.Length){ string line = lines[r.cmdPos++]; if(line.Length>0){ r.p.StandardInput.WriteLine(line); r.p.StandardInput.Flush(); r.W("  [harness] stdin -> " + line); } } } }catch{} Thread.Sleep(120); } }); r.tcmd.IsBackground=true; r.tcmd.Start();
    Current = r; return "pid=" + r.p.Id;
  }
  public bool HasExited { get { try{ return p.HasExited; }catch{ return true; } } }
  public void Kill(){ stop=true; try{ if(!p.HasExited) p.Kill(); }catch{} }
}
'@
}
$logDir = Split-Path $Log
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Force -Path $logDir | Out-Null }
if (Test-Path $Log) { Remove-Item $Log -Force }
if (Test-Path $CmdFile) { Remove-Item $CmdFile -Force }
New-Item -ItemType File -Force -Path $CmdFile | Out-Null
$form = New-Object System.Windows.Forms.Form
$form.Text = 'SML63UnknownHost'
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point(100, 100)
$form.ClientSize = New-Object System.Drawing.Size(1200, 675)
$form.BackColor = [System.Drawing.Color]::Black
$form.TopMost = $true
$script:t0 = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 200
$timer.Add_Tick({
  if (-not [SmlRunner]::Current) { return }
  if ([SmlRunner]::Current.HasExited) {
    $timer.Stop()
    try { [System.IO.File]::AppendAllText($InfoFile, "`nsmcore exited", (New-Object System.Text.UTF8Encoding($false))) } catch {}
    $form.Close()
  }
  if (([DateTimeOffset]::Now.ToUnixTimeMilliseconds() - $script:t0) -gt ($RunSeconds * 1000)) {
    $timer.Stop(); $form.Close()
  }
})
$form.Add_Shown({
  $hex = $form.Handle.ToInt64().ToString('X')
  $origin = $form.PointToScreen((New-Object System.Drawing.Point(0, 0)))
  $info = "hwnd=0x$hex clientOrigin=$($origin.X),$($origin.Y) clientSize=$($form.ClientSize.Width)x$($form.ClientSize.Height) harnessPid=$PID"
  [System.IO.File]::WriteAllLines($InfoFile, @($info), (New-Object System.Text.UTF8Encoding($false)))
  $args = "--host $HostIp --pin $Pin --appid $AppId --child-of $hex --slot-rect 0,0,1200,675 --seconds 0 --no-audio --mute-host off --volume 0"
  $res = [SmlRunner]::Start('D:\dev\SunMoonLink\core\build\Release\smcore.exe', $args, $Log, $hex, $CmdFile)
  [System.IO.File]::AppendAllText($InfoFile, "`n$res", (New-Object System.Text.UTF8Encoding($false)))
  $timer.Start()
})
$form.Add_FormClosed({
  if ([SmlRunner]::Current) { [SmlRunner]::Current.Kill() }
})
[System.Windows.Forms.Application]::Run($form)