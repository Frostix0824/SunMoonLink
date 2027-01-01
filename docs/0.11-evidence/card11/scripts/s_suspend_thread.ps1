param([int]$ThreadId, [int]$Ms=1500)
Add-Type @"
using System; using System.Runtime.InteropServices;
public class NTT {
  [DllImport("ntdll.dll")] public static extern int NtSuspendThread(IntPtr h, out int prev);
  [DllImport("ntdll.dll")] public static extern int NtResumeThread(IntPtr h, out int prev);
  [DllImport("kernel32.dll")] public static extern IntPtr OpenThread(uint access, bool inherit, int tid);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
}
"@
$h = [NTT]::OpenThread(0x0002, $false, $ThreadId)
if ($h -eq [IntPtr]::Zero) { "open thread fail tid=$ThreadId"; exit 1 }
$prev = 0
$r1 = [NTT]::NtSuspendThread($h, [ref]$prev)
"$([DateTime]::Now.ToString('HH:mm:ss.fff')) suspend tid=$ThreadId rc=$r1 prev=$prev"
Start-Sleep -Milliseconds $Ms
$r2 = [NTT]::NtResumeThread($h, [ref]$prev)
"$([DateTime]::Now.ToString('HH:mm:ss.fff')) resume  tid=$ThreadId rc=$r2 prev=$prev"
[void][NTT]::CloseHandle($h)
