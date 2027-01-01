param([string]$ProcId,[int]$Ms=2000)
Add-Type @"
using System; using System.Runtime.InteropServices;
public class NT {
  [DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr h);
  [DllImport("ntdll.dll")] public static extern int NtResumeProcess(IntPtr h);
  [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
}
"@
$h = [NT]::OpenProcess(0x0800, $false, [int]$ProcId)
if ($h -eq [IntPtr]::Zero) { "open fail pid=$ProcId"; exit 1 }
$r1 = [NT]::NtSuspendProcess($h)
"$([DateTime]::Now.ToString('HH:mm:ss.fff')) suspend pid=$ProcId rc=$r1"
Start-Sleep -Milliseconds $Ms
$r2 = [NT]::NtResumeProcess($h)
"$([DateTime]::Now.ToString('HH:mm:ss.fff')) resume  pid=$ProcId rc=$r2"
[void][NT]::CloseHandle($h)

