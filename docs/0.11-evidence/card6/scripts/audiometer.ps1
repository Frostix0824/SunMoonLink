# 0.11-E 卡6 取证辅助：本机默认播放设备上「按进程」读 Core Audio 会话峰值电平（相当于系统音量合成器里的绿色音量表）。
# 用法： pwsh -File audiometer.ps1 -Seconds 3 [-Hz 10] [-Pids 123,456]
# 输出：每个 PID 一行 METER pid=<pid> peak=<0.0000> avg=<0.0000> n=<采样数>；另出一行 SYS peak=... 给默认端点总表。
# 只读：IMMDeviceEnumerator → IAudioSessionManager2 → IAudioSessionControl2(GetProcessId) → IAudioMeterInformation(GetPeakValue)。
param(
  [double]$Seconds = 3,
  [int]$Hz = 10,
  [int[]]$Pids = @(),
  [switch]$Series,
  [double]$Thresh = 0.01
)
$ErrorActionPreference = 'Stop'
if (-not ('SmlMeter' -as [type])) {
  Add-Type -Language CSharp -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumeratorCom { }

[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator
{
    int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
}

[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice
{
    int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
    int OpenPropertyStore(int stgmAccess, out IntPtr props);
    int GetId(out IntPtr id);
    int GetState(out int state);
}

[ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionManager2
{
    int GetAudioSessionControl(IntPtr audioSessionGuid, int streamFlags, out IntPtr ctl);
    int GetSimpleAudioVolume(IntPtr audioSessionGuid, int streamFlags, out IntPtr vol);
    int GetSessionEnumerator(out IAudioSessionEnumerator enumerator);
}

[ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionEnumerator
{
    int GetCount(out int count);
    int GetSession(int index, out IAudioSessionControl ctl);
}

[ComImport, Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionControl
{
    int GetState(out int state);
    int GetDisplayName(out IntPtr name);
    int SetDisplayName(IntPtr value, ref Guid eventContext);
    int GetIconPath(out IntPtr path);
    int SetIconPath(IntPtr value, ref Guid eventContext);
    int GetGroupingParam(out Guid param);
    int SetGroupingParam(ref Guid param, ref Guid eventContext);
    int RegisterAudioSessionNotification(IntPtr notify);
    int UnregisterAudioSessionNotification(IntPtr notify);
}

[ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionControl2
{
    int GetState(out int state);
    int GetDisplayName(out IntPtr name);
    int SetDisplayName(IntPtr value, ref Guid eventContext);
    int GetIconPath(out IntPtr path);
    int SetIconPath(IntPtr value, ref Guid eventContext);
    int GetGroupingParam(out Guid param);
    int SetGroupingParam(ref Guid param, ref Guid eventContext);
    int RegisterAudioSessionNotification(IntPtr notify);
    int UnregisterAudioSessionNotification(IntPtr notify);
    int GetSessionIdentifier(out IntPtr id);
    int GetSessionInstanceIdentifier(out IntPtr id);
    int GetProcessId(out uint pid);
    int IsSystemSoundsSession();
    int SetDuckingPreference(bool optOut);
}

[ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioMeterInformation
{
    int GetPeakValue(out float peak);
    int GetMeteringChannelCount(out int count);
    int GetChannelsPeakValues(int count, [Out] float[] peaks);
}

public class SmlMeter
{
    [DllImport("ole32.dll")] static extern int CoInitializeEx(IntPtr pvReserved, int dwCoInit);
    [DllImport("ole32.dll")] static extern void CoUninitialize();

    public class Sample { public uint pid; public float peak; public bool system; }

    public static Sample[] SampleOnce()
    {
        var list = new List<Sample>();
        int hr = CoInitializeEx(IntPtr.Zero, 0);
        bool uninit = hr >= 0;
        try
        {
            var en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
            IMMDevice dev;
            if (en.GetDefaultAudioEndpoint(0, 0, out dev) != 0 || dev == null) return list.ToArray();
            IAudioMeterInformation devMeter;
            Guid iidMeter = typeof(IAudioMeterInformation).GUID;
            object mo;
            if (dev.Activate(ref iidMeter, 23, IntPtr.Zero, out mo) == 0 && mo != null)
            {
                devMeter = (IAudioMeterInformation)mo;
                float ek; devMeter.GetPeakValue(out ek);
                list.Add(new Sample { pid = 0, peak = ek, system = true });
            }
            IAudioSessionManager2 mgr;
            Guid iidMgr = typeof(IAudioSessionManager2).GUID;
            object mgrObj;
            if (dev.Activate(ref iidMgr, 23, IntPtr.Zero, out mgrObj) == 0 && mgrObj != null)
            {
                mgr = (IAudioSessionManager2)mgrObj;
                IAudioSessionEnumerator ses;
                if (mgr.GetSessionEnumerator(out ses) == 0 && ses != null)
                {
                    int n; ses.GetCount(out n);
                    for (int i = 0; i < n; i++)
                    {
                        IAudioSessionControl ctl;
                        if (ses.GetSession(i, out ctl) != 0 || ctl == null) continue;
                        var ctl2 = ctl as IAudioSessionControl2;
                        if (ctl2 == null) continue;
                        uint pid; if (ctl2.GetProcessId(out pid) != 0) continue;
                        var meter = ctl as IAudioMeterInformation;
                        if (meter == null) continue;
                        float pk; if (meter.GetPeakValue(out pk) != 0) continue;
                        list.Add(new Sample { pid = pid, peak = pk, system = false });
                    }
                }
            }
        }
        finally { if (uninit) CoUninitialize(); }
        return list.ToArray();
    }
}
'@
}

$keys = @{}
foreach ($p in $Pids) { $keys[[uint32]$p] = $true }
$max = @{}
$sum = @{}
$cnt = @{}
$peaksByPid = @{}
$sysMax = 0.0
$t0 = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$iters = [Math]::Max(1, [int]($Seconds * $Hz))
$sleepMs = [Math]::Max(5, [int](1000 / $Hz))
for ($i = 0; $i -lt $iters; $i++) {
  $samples = [SmlMeter]::SampleOnce()
  $chosen = @()
  foreach ($s in $samples) {
    if ($s.system) {
      if ($s.peak -gt $sysMax) { $sysMax = $s.peak }
      continue
    }
    if ($Pids.Count -gt 0 -and -not $keys.ContainsKey($s.pid)) { continue }
    $chosen += $s
  }
  $byPidNow = @{}
  foreach ($s in $chosen) {
    $k = [uint32]$s.pid
    if (-not $max.ContainsKey($k)) { $max[$k] = 0.0; $sum[$k] = 0.0; $cnt[$k] = 0; $peaksByPid[$k] = New-Object System.Collections.ArrayList }
    if ($s.peak -gt $max[$k]) { $max[$k] = $s.peak }
    if (-not $byPidNow.ContainsKey($k) -or $s.peak -gt $byPidNow[$k]) { $byPidNow[$k] = [double]$s.peak }
  }
  $tms = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $t0
  foreach ($k in @($byPidNow.Keys)) {
    $sum[$k] += $byPidNow[$k]; $cnt[$k] += 1
    [void]$peaksByPid[$k].Add([double]$byPidNow[$k])
    if ($Series) { "S t=$tms pid=$k peak={0:F4}" -f $byPidNow[$k] }
  }
  Start-Sleep -Milliseconds $sleepMs
}
$allPids = @($max.Keys | Sort-Object)
foreach ($k in $allPids) {
  $avg = if ($cnt[$k] -gt 0) { $sum[$k] / $cnt[$k] } else { 0 }
  # 最长「出声中掉到阈值以下」的连续时长（只在第一次出声之后统计，到采样结束为止）
  $arr = $peaksByPid[$k]
  $seen = $false; $gap = 0; $maxGap = 0
  foreach ($v in $arr) {
    if ($v -ge $Thresh) { $seen = $true; if ($gap -gt $maxGap) { $maxGap = $gap }; $gap = 0 }
    elseif ($seen) { $gap += $sleepMs }
  }
  if ($seen -and $gap -gt $maxGap) { $maxGap = $gap }
  $below = 0; foreach ($v in $arr) { if ($v -lt $Thresh) { $below++ } }
  "METER pid=$k peak={0:F4} avg={1:F4} n={2} below{3}={4} maxgapms={5}" -f $max[$k], $avg, $cnt[$k], $Thresh, $below, $maxGap
}
"SYS peak={0:F4} samples={1}" -f $sysMax, $iters
