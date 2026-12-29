# 0.6-F evidence: host-side cursor position trace sampler (GetCursorPos polling every 10 ms).
# Writes CSV: elapsed_ms,timestamp,x,y
# Footer line: # END samples=<n> elapsed_ms=<ms>
param(
  [Parameter(Mandatory=$true)][string]$OutFile,
  [int]$DurationSec = 0,
  [int]$IntervalMs = 10,
  [switch]$ChangeOnly,
  [string]$ReadyFile = '',
  [string]$StopFile = ''
)
$ErrorActionPreference = 'Stop'
if ($IntervalMs -lt 1) { throw 'IntervalMs must be >= 1' }
if (-not ('HostCursorTrace06F' -as [type])) {
  Add-Type @'
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public class HostCursorTrace06F {
  [StructLayout(LayoutKind.Sequential)] private struct POINT { public int X, Y; }
  [DllImport("user32.dll")] private static extern bool GetCursorPos(out POINT p);
  [DllImport("winmm.dll")] private static extern uint timeBeginPeriod(uint uPeriod);
  [DllImport("winmm.dll")] private static extern uint timeEndPeriod(uint uPeriod);

  public static int Run(string outFile, int durationSec, int intervalMs, bool changeOnly, string readyFile, string stopFile) {
    timeBeginPeriod(1);
    Stopwatch sw = Stopwatch.StartNew();
    StreamWriter writer = new StreamWriter(outFile, false, new UTF8Encoding(false));
    writer.WriteLine("elapsed_ms,timestamp,x,y");
    writer.Flush();
    if (!string.IsNullOrEmpty(readyFile)) { try { File.WriteAllText(readyFile, "ready"); } catch {} }
    Console.WriteLine("TRACE_START out=" + outFile + " interval_ms=" + intervalMs + " duration=" + durationSec);
    Console.Out.Flush();
    long deadline = durationSec > 0 ? durationSec * 1000L : -1;
    int samples = 0; int written = 0;
    int lastX = int.MinValue, lastY = int.MinValue;
    long nextDue = 0;
    while (true) {
      long elapsed = sw.ElapsedMilliseconds;
      if (deadline >= 0 && elapsed >= deadline) break;
      if (!string.IsNullOrEmpty(stopFile) && File.Exists(stopFile)) break;
      if (elapsed < nextDue) {
        long wait = nextDue - elapsed;
        if (wait > 1) Thread.Sleep(1); else Thread.SpinWait(200);
        continue;
      }
      POINT p;
      bool ok = GetCursorPos(out p);
      samples++;
      if (!changeOnly || !ok || p.X != lastX || p.Y != lastY) {
        string ts = DateTime.Now.ToString("yyyy-MM-ddTHH:mm:ss.fff");
        writer.WriteLine(elapsed + "," + ts + "," + (ok ? p.X : -99999) + "," + (ok ? p.Y : -99999));
        writer.Flush();
        written++;
        if (ok) { lastX = p.X; lastY = p.Y; }
      }
      nextDue = elapsed + intervalMs;
    }
    writer.WriteLine("# END samples=" + samples + " written=" + written + " elapsed_ms=" + sw.ElapsedMilliseconds);
    writer.Flush();
    writer.Close();
    timeEndPeriod(1);
    Console.WriteLine("TRACE_DONE samples=" + samples + " written=" + written + " elapsed_ms=" + sw.ElapsedMilliseconds);
    return 0;
  }
}
'@
}
$dir = Split-Path -Parent $OutFile
if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
$rc = [HostCursorTrace06F]::Run($OutFile, $DurationSec, $IntervalMs, [bool]$ChangeOnly, $ReadyFile, $StopFile)
exit $rc