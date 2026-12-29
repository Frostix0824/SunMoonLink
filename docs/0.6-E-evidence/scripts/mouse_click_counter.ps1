# 0.6-E evidence: low-level mouse hook left-click counter (WH_MOUSE_LL).
# Records ONLY left button DOWN/UP with timestamps (plus the click point and hook flags) to CSV.
# Must run elevated (Administrator) inside the interactive desktop session that owns the cursor.
# Usage:
#   pwsh -NoProfile -File scripts\mouse_click_counter.ps1 -OutFile C:\temp\clicks.csv -DurationSec 10
#   pwsh -NoProfile -File scripts\mouse_click_counter.ps1 -OutFile C:\temp\clicks.csv   # until Ctrl+C
# Output CSV columns:
#   seq,timestamp,elapsed_ms,event,x,y,flags
#     event = LDOWN | LUP ; flags = WH_MOUSE_LL flags (0x1 = LLMHF_INJECTED)
#   Footer line: # END seq=<n> elapsed_ms=<ms>  (Ctrl+C leaves the last flushed event line only)
param(
  [Parameter(Mandatory=$true)][string]$OutFile,
  [int]$DurationSec = 0,
  [string]$ReadyFile = ''
)
$ErrorActionPreference = 'Stop'
if (-not ('MouseClickCounter06E' -as [type])) {
  Add-Type @'
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public class MouseClickCounter06E {
  private delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] private struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] private struct MSLLHOOKSTRUCT {
    public POINT pt; public uint mouseData; public uint flags; public uint time; public UIntPtr dwExtraInfo;
  }
  [StructLayout(LayoutKind.Sequential)] private struct MSG {
    public IntPtr hwnd; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public POINT pt;
  }
  [DllImport("user32.dll", SetLastError=true)] private static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);
  [DllImport("user32.dll", SetLastError=true)] private static extern bool UnhookWindowsHookEx(IntPtr hhk);
  [DllImport("user32.dll")] private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] private static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint min, uint max);
  [DllImport("user32.dll")] private static extern bool TranslateMessage(ref MSG msg);
  [DllImport("user32.dll")] private static extern IntPtr DispatchMessage(ref MSG msg);
  [DllImport("user32.dll")] private static extern bool PostThreadMessage(uint idThread, uint msg, UIntPtr wParam, IntPtr lParam);
  [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] private static extern IntPtr GetModuleHandle(string lpModuleName);

  private const int WH_MOUSE_LL = 14;
  private const int WM_QUIT = 0x0012;
  private const int WM_LBUTTONDOWN = 0x0201;
  private const int WM_LBUTTONUP = 0x0202;

  private static HookProc _proc;
  private static IntPtr _hook = IntPtr.Zero;
  private static StreamWriter _sw;
  private static Stopwatch _watch;
  private static int _seq = 0;
  private static uint _threadId;

  private static IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
    if (nCode >= 0) {
      int msg = wParam.ToInt32();
      if (msg == WM_LBUTTONDOWN || msg == WM_LBUTTONUP) {
        MSLLHOOKSTRUCT info = Marshal.PtrToStructure<MSLLHOOKSTRUCT>(lParam);
        _seq++;
        string ev = msg == WM_LBUTTONDOWN ? "LDOWN" : "LUP";
        string ts = DateTime.Now.ToString("yyyy-MM-ddTHH:mm:ss.fff");
        long ms = _watch.ElapsedMilliseconds;
        string line = _seq + "," + ts + "," + ms + "," + ev + "," + info.pt.X + "," + info.pt.Y + ",0x" + info.flags.ToString("X");
        _sw.WriteLine(line);
        _sw.Flush();
      }
    }
    return CallNextHookEx(_hook, nCode, wParam, lParam);
  }

  public static int Run(string outFile, int durationSec, string readyFile) {
    _watch = Stopwatch.StartNew();
    _sw = new StreamWriter(outFile, false, new UTF8Encoding(false));
    _sw.WriteLine("seq,timestamp,elapsed_ms,event,x,y,flags");
    _sw.Flush();
    _proc = HookCallback;
    _threadId = GetCurrentThreadId();
    _hook = SetWindowsHookEx(WH_MOUSE_LL, _proc, GetModuleHandle(null), 0);
    if (_hook == IntPtr.Zero) {
      int err = Marshal.GetLastWin32Error();
      _sw.WriteLine("# ERROR SetWindowsHookEx failed err=" + err);
      _sw.Close();
      Console.Error.WriteLine("SetWindowsHookEx failed err=" + err);
      return 2;
    }
    if (!string.IsNullOrEmpty(readyFile)) { try { File.WriteAllText(readyFile, "ready " + _hook.ToString()); } catch {} }
    Console.WriteLine("HOOK_INSTALLED hHook=" + _hook + " out=" + outFile + " duration=" + durationSec);
    Console.Out.Flush();
    Timer timer = null;
    if (durationSec > 0) {
      timer = new Timer(delegate(object st) {
        PostThreadMessage(_threadId, WM_QUIT, UIntPtr.Zero, IntPtr.Zero);
      }, null, durationSec * 1000, Timeout.Infinite);
    }
    MSG m;
    while (true) {
      int r = GetMessage(out m, IntPtr.Zero, 0, 0);
      if (r <= 0) break;
      if (m.message == WM_QUIT) break;
      TranslateMessage(ref m);
      DispatchMessage(ref m);
    }
    if (timer != null) timer.Dispose();
    UnhookWindowsHookEx(_hook);
    _hook = IntPtr.Zero;
    _sw.WriteLine("# END seq=" + _seq + " elapsed_ms=" + _watch.ElapsedMilliseconds);
    _sw.Flush();
    _sw.Close();
    Console.WriteLine("HOOK_REMOVED events=" + _seq);
    return 0;
  }
}
'@
}
$dir = Split-Path -Parent $OutFile
if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
$rc = [MouseClickCounter06E]::Run($OutFile, $DurationSec, $ReadyFile)
exit $rc