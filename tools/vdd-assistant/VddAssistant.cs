// SunMoonLink 虚拟显示特权助手（0.3-41 T1 框架版）
// 形态：LocalSystem 服务 SMLVddAssistant + 本地命名管道（不监听外部端口；管道 DACL 只放行 SYSTEM/Administrators，另加 32 字节令牌）
// 分工（实测结论：服务在 session 0 里 EnumDisplayDevices 返回 0 块屏）：
//   - 服务（session 0）：按记录 + 硬件 ID 认设备、enable/disable、快照存储、启动自检的设备态恢复
//   - 交互会话（--in-session）：采集真实桌面快照、回放分辨率/刷新率/位置/主屏（ChangeDisplaySettingsEx 必须在会话里跑）
// 硬规则：动作前打印目标（实例路径 + 硬件ID + 记录来源）；非我方设备立即拒绝；禁止按 ROOT\DISPLAY\000N 序号定位。
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.ServiceProcess;
using System.Text;
using Microsoft.Win32;

namespace SunMoonLink.VddAssistant
{
    internal static class Log
    {
        private static string _file;
        private static readonly object _lock = new object();

        public static void Init(string path)
        {
            _file = path;
            try { Directory.CreateDirectory(Path.GetDirectoryName(_file)); } catch { }
        }

        public static void Write(string level, string message)
        {
            var line = string.Format("[{0:yyyy-MM-dd HH:mm:ss.fff}] [{1}] {2}", DateTime.Now, level, message);
            lock (_lock)
            {
                try { if (_file != null) File.AppendAllText(_file, line + Environment.NewLine, Encoding.UTF8); } catch { }
                Console.WriteLine(line);
            }
        }

        public static void Info(string m) { Write("INFO", m); }
        public static void Warn(string m) { Write("WARN", m); }
        public static void Error(string m) { Write("ERROR", m); }
    }

    internal sealed class VddIdentity
    {
        public const string RecordKey = @"SOFTWARE\SunMoonLink\Vdd";
        public const string RecordSource = @"HKLM\SOFTWARE\SunMoonLink\Vdd";
        public const string AdapterHardwareId = @"ROOT\MttVDD";

        public bool RecordFound;
        public string Stage;
        public string Source;
        public string DeviceInstanceIdFromRecord;
        public string MonitorInstanceId;
        public string HardwareMarker;

        private static bool IsExternalValue(string v)
        {
            return string.Equals(v, "external", StringComparison.OrdinalIgnoreCase);
        }

        /* 0.6.3-C1.6：Source 或 Stage 任一等于 external（大小写不敏感）即视为「外部安装的第三方虚拟显示器」，
           本程序不接管：不 enable / 不 disable / 不改分辨率 / 不改摆位 / 不改 output_name / 不写快照。 */
        public bool ExternalOnly
        {
            get { return IsExternalValue(Source) || IsExternalValue(Stage); }
        }

        public string ExternalLogHead()
        {
            return "外部安装的虚拟显示器（instance=" + (DeviceInstanceIdFromRecord ?? "") + "），本程序不接管";
        }

        public static VddIdentity Read()
        {
            var id = new VddIdentity();
            using (var key = Registry.LocalMachine.OpenSubKey(RecordKey, false))
            {
                if (key == null) return id;
                id.RecordFound = true;
                id.Stage = (string)key.GetValue("Stage", "");
                id.Source = (string)key.GetValue("Source", "");
                id.DeviceInstanceIdFromRecord = (string)key.GetValue("DeviceInstanceId", "");
                var monitors = key.GetValue("MonitorInstanceIds") as string[];
                if (monitors != null && monitors.Length > 0)
                {
                    id.MonitorInstanceId = monitors[0];
                    var parts = id.MonitorInstanceId.Split('\\');
                    if (parts.Length >= 2) id.HardwareMarker = parts[1];
                }
            }
            return id;
        }

        // 记录里的显示器实例 ID → CCD 设备 ID（\\?\DISPLAY#MTT1337#...#{接口GUID}），供 host 的 output_name 使用
        public string MonitorDeviceInterfacePath()
        {
            if (string.IsNullOrEmpty(MonitorInstanceId)) return "";
            return @"\\?\" + MonitorInstanceId.Replace('\\', '#') + "#{e6f07b5f-ee97-4a90-b076-33f57bf4eaa7}";
        }
    }

    internal static class DeviceEnum
    {
        private const uint DIGCF_PRESENT = 0x02;
        private const uint DIGCF_ALLCLASSES = 0x04;
        private const uint SPDRP_HARDWAREID = 0x00000001;
        private const uint CM_PROB_DISABLED = 22;

        [StructLayout(LayoutKind.Sequential)]
        internal struct SP_DEVINFO_DATA
        {
            public uint cbClassGuid;
            public Guid ClassGuid;
            public uint DevInst;
            public IntPtr Reserved;
        }

        [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr SetupDiGetClassDevs(IntPtr classGuid, string enumerator, IntPtr hwndParent, uint flags);

        [DllImport("setupapi.dll", SetLastError = true)]
        private static extern bool SetupDiEnumDeviceInfo(IntPtr deviceInfoSet, uint memberIndex, ref SP_DEVINFO_DATA deviceInfoData);

        [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool SetupDiGetDeviceRegistryProperty(IntPtr deviceInfoSet, ref SP_DEVINFO_DATA deviceInfoData,
            uint property, out uint propertyRegDataType, byte[] propertyBuffer, uint propertyBufferSize, out uint requiredSize);

        [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool SetupDiGetDeviceInstanceId(IntPtr deviceInfoSet, ref SP_DEVINFO_DATA deviceInfoData,
            StringBuilder deviceInstanceId, uint deviceInstanceIdSize, out uint requiredSize);

        [DllImport("setupapi.dll", SetLastError = true)]
        private static extern bool SetupDiDestroyDeviceInfoList(IntPtr deviceInfoSet);

        [DllImport("cfgmgr32.dll")]
        private static extern uint CM_Get_DevNode_Status(out uint status, out uint problemNumber, uint devInst, uint flags);

        // ---------- 0.3-45 修 D：配置级禁用（DICS_DISABLE + CONFIGSPECIFIC）----------
        // 不能用 DICS_FLAG_GLOBAL：全局禁用会把设备打成「非 present」，重启后 pnputil 只回 1167，
        // 整个扩展档就再也起不来（0.3-41 收尾那条注释记的就是这个现场）。
        private const uint DIF_PROPERTYCHANGE = 0x00000012;
        private const uint DICS_DISABLE = 0x00000002;
        private const uint DICS_FLAG_CONFIGSPECIFIC = 0x00000002;

        [StructLayout(LayoutKind.Sequential)]
        private struct SP_CLASSINSTALL_HEADER
        {
            public uint cbSize;
            public uint InstallFunction;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct SP_PROPCHANGE_PARAMS
        {
            public SP_CLASSINSTALL_HEADER ClassInstallHeader;
            public uint StateChange;
            public uint Scope;
            public uint HwProfile;
        }

        [DllImport("setupapi.dll", SetLastError = true)]
        private static extern bool SetupDiSetClassInstallParams(IntPtr deviceInfoSet, ref SP_DEVINFO_DATA deviceInfoData,
            ref SP_PROPCHANGE_PARAMS classInstallParams, uint classInstallParamsSize);

        [DllImport("setupapi.dll", SetLastError = true)]
        private static extern bool SetupDiCallClassInstaller(uint installFunction, IntPtr deviceInfoSet, ref SP_DEVINFO_DATA deviceInfoData);

        /// <summary>
        /// 按实例路径发 DICS_DISABLE（配置级），复核 problem=22 才算成功。
        /// 只枚举 PRESENT：设备此刻应该是亮着的（扩展档会话中），不在场就交给 CM/PHANTOM 那条路。
        /// </summary>
        public static bool DisableConfigSpecific(string instanceId, out string detail)
        {
            detail = "";
            IntPtr set = SetupDiGetClassDevs(IntPtr.Zero, null, IntPtr.Zero, DIGCF_ALLCLASSES | DIGCF_PRESENT);
            if (set == IntPtr.Zero) { detail = "SetupDiGetClassDevs 失败"; return false; }
            try
            {
                for (uint i = 0; ; i++)
                {
                    var data = new SP_DEVINFO_DATA { cbClassGuid = (uint)Marshal.SizeOf(typeof(SP_DEVINFO_DATA)) };
                    if (!SetupDiEnumDeviceInfo(set, i, ref data)) break;
                    var sb = new StringBuilder(512);
                    uint need;
                    if (!SetupDiGetDeviceInstanceId(set, ref data, sb, (uint)sb.Capacity, out need)) continue;
                    if (!string.Equals(sb.ToString(), instanceId, StringComparison.OrdinalIgnoreCase)) continue;

                    var pc = new SP_PROPCHANGE_PARAMS();
                    pc.ClassInstallHeader.cbSize = (uint)Marshal.SizeOf(typeof(SP_CLASSINSTALL_HEADER));
                    pc.ClassInstallHeader.InstallFunction = DIF_PROPERTYCHANGE;
                    pc.StateChange = DICS_DISABLE;
                    pc.Scope = DICS_FLAG_CONFIGSPECIFIC;
                    pc.HwProfile = 0;
                    var setRc = SetupDiSetClassInstallParams(set, ref data, ref pc, (uint)Marshal.SizeOf(typeof(SP_PROPCHANGE_PARAMS)));
                    var callRc = setRc && SetupDiCallClassInstaller(DIF_PROPERTYCHANGE, set, ref data);
                    uint st, problem = uint.MaxValue;
                    var qRc = CM_Get_DevNode_Status(out st, out problem, data.DevInst, 0);
                    detail = " setParams=" + setRc + " callInstaller=" + callRc + " statusRc=" + qRc
                             + " problem=" + (problem == uint.MaxValue ? "unreadable" : problem.ToString());
                    return callRc && problem == CM_PROB_DISABLED;
                }
                detail = " PRESENT 枚举里没找到该实例";
                return false;
            }
            finally { SetupDiDestroyDeviceInfoList(set); }
        }

        internal sealed class Found
        {
            public string InstanceId;
            public string HardwareIds;
            public uint DevInst;
            public bool Disabled;
            public bool Present;   // false = 处于「断开/幻影」状态（SetupAPI 的 PRESENT 枚举拿不到它）
        }

        /// <summary>默认只枚举在场设备；includeNonPresent=true 时才把「断开态」的也找出来。</summary>
        public static List<Found> ByHardwareId(string adapterHardwareId)
        {
            return ByHardwareId(adapterHardwareId, false);
        }

        public static List<Found> ByHardwareId(string adapterHardwareId, bool includeNonPresent)
        {
            var result = new List<Found>();
            uint flags = DIGCF_ALLCLASSES | (includeNonPresent ? 0u : DIGCF_PRESENT);
            IntPtr set = SetupDiGetClassDevs(IntPtr.Zero, null, IntPtr.Zero, flags);
            if (set == IntPtr.Zero) return result;
            try
            {
                for (uint i = 0; ; i++)
                {
                    var data = new SP_DEVINFO_DATA { cbClassGuid = (uint)Marshal.SizeOf(typeof(SP_DEVINFO_DATA)) };
                    if (!SetupDiEnumDeviceInfo(set, i, ref data)) break;

                    var buffer = new byte[2048];
                    uint type, size;
                    if (!SetupDiGetDeviceRegistryProperty(set, ref data, SPDRP_HARDWAREID, out type, buffer, (uint)buffer.Length, out size))
                        continue;
                    var hw = Encoding.Unicode.GetString(buffer, 0, (int)size).TrimEnd('\0').Replace("\0", ";");
                    if (!hw.ToUpperInvariant().Contains(adapterHardwareId.ToUpperInvariant())) continue;

                    var sb = new StringBuilder(512);
                    uint need;
                    if (!SetupDiGetDeviceInstanceId(set, ref data, sb, (uint)sb.Capacity, out need)) continue;

                    uint status = 0, problem = 0;
                    bool disabled = CM_Get_DevNode_Status(out status, out problem, data.DevInst, 0) == 0 && problem == CM_PROB_DISABLED;
                    var id = sb.ToString();
                    // 在场判定只认 SetupAPI 的 PRESENT 枚举（CM_Locate_DevNode 对 Root 枚举设备会误报 30）
                    bool present = true;
                    if (includeNonPresent)
                    {
                        uint probeInst = 0;
                        present = IsPresent(id, out probeInst);
                    }
                    result.Add(new Found { InstanceId = id, HardwareIds = hw, DevInst = data.DevInst, Disabled = disabled, Present = present });
                }
            }
            finally { SetupDiDestroyDeviceInfoList(set); }
            return result;
        }

        /// <summary>
        /// 按实例路径做「在场」判定。只认 SetupAPI 的 PRESENT 枚举：
        /// 这台机上 CM_Locate_DevNode(flags=0) 对 ROOT\DISPLAY\000x 这类 Root 枚举设备连在场态也回 30，
        /// 用它判在场会把「好的设备」误判成断开态，进而一路走到「请跑安装器修复」，所以不能用它。
        /// </summary>
        public static bool IsPresent(string instanceId, out uint devInst)
        {
            devInst = 0;
            IntPtr set = SetupDiGetClassDevs(IntPtr.Zero, null, IntPtr.Zero, DIGCF_ALLCLASSES | DIGCF_PRESENT);
            if (set == IntPtr.Zero) return false;
            try
            {
                for (uint i = 0; ; i++)
                {
                    var data = new SP_DEVINFO_DATA { cbClassGuid = (uint)Marshal.SizeOf(typeof(SP_DEVINFO_DATA)) };
                    if (!SetupDiEnumDeviceInfo(set, i, ref data)) break;
                    var sb = new StringBuilder(512);
                    uint need;
                    if (!SetupDiGetDeviceInstanceId(set, ref data, sb, (uint)sb.Capacity, out need)) continue;
                    if (!string.Equals(sb.ToString(), instanceId, StringComparison.OrdinalIgnoreCase)) continue;
                    devInst = data.DevInst;
                    return true;
                }
            }
            finally { SetupDiDestroyDeviceInfoList(set); }
            return false;
        }
    }

    /// <summary>
    /// 0.3-46 E3：我方虚拟屏的「实时」身份。只走 PnP（session 0 也能用），不碰记录里的旧 UID：
    /// 先按硬件 ID 找我们的 adapter → 找它名下的 monitor 子节点 → 向 CM 要真实的设备接口路径。
    /// 记录（HKLM\SOFTWARE\SunMoonLink\Vdd）只当辅助，实时拿不到时才回落到它。
    /// </summary>
    internal static class OurMonitor
    {
        public sealed class Live
        {
            public string AdapterInstanceId;
            public string MonitorInstanceId;
            public string InterfacePath;
        }

        private static readonly Guid GUID_DEVINTERFACE_MONITOR = new Guid("e6f07b5f-ee97-4a90-b076-33f57bf4eaa7");
        private static readonly Guid GUID_DEVCLASS_MONITOR = new Guid("4d36e96e-e325-11ce-bfc1-08002be10318");
        private const uint DIGCF_PRESENT = 0x02;

        [StructLayout(LayoutKind.Sequential)]
        private struct SP_DEVINFO_DATA
        {
            public uint cbClassGuid;
            public Guid ClassGuid;
            public uint DevInst;
            public IntPtr Reserved;
        }

        [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr SetupDiGetClassDevs(ref Guid classGuid, IntPtr enumerator, IntPtr hwnd, uint flags);

        [DllImport("setupapi.dll", SetLastError = true)]
        private static extern bool SetupDiEnumDeviceInfo(IntPtr set, uint index, ref SP_DEVINFO_DATA data);

        [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool SetupDiGetDeviceInstanceId(IntPtr set, ref SP_DEVINFO_DATA data,
            StringBuilder id, uint size, out uint need);

        [DllImport("setupapi.dll", SetLastError = true)]
        private static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);

        [DllImport("cfgmgr32.dll")]
        private static extern uint CM_Get_Parent(out uint parent, uint devInst, uint flags);

        [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
        private static extern uint CM_Get_Device_ID(uint devInst, StringBuilder buffer, uint len, uint flags);

        [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
        private static extern uint CM_Get_Device_Interface_List_Size(out uint len, ref Guid classGuid, string deviceId, uint flags);

        [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
        private static extern uint CM_Get_Device_Interface_List(ref Guid classGuid, string deviceId,
            StringBuilder buffer, uint bufferLen, uint flags);

        /// <summary>找到我方屏此刻的 monitor 实例与真接口路径；找不到返回 null（调用方再回落记录）。</summary>
        public static Live Resolve(out string why)
        {
            why = "";
            var adapter = DeviceEnum.ByHardwareId(VddIdentity.AdapterHardwareId);
            if (adapter.Count == 0) adapter = DeviceEnum.ByHardwareId(VddIdentity.AdapterHardwareId, true);
            if (adapter.Count != 1)
            {
                why = "按硬件 ID " + VddIdentity.AdapterHardwareId + " 枚举到 " + adapter.Count + " 块适配器";
                return null;
            }
            var adapterId = adapter[0].InstanceId;

            var monClass = GUID_DEVCLASS_MONITOR;
            IntPtr set = SetupDiGetClassDevs(ref monClass, IntPtr.Zero, IntPtr.Zero, DIGCF_PRESENT);
            if (set == IntPtr.Zero)
            {
                why = "枚举 monitor 类设备失败";
                return null;
            }
            try
            {
                for (uint i = 0; ; i++)
                {
                    var data = new SP_DEVINFO_DATA { cbClassGuid = (uint)Marshal.SizeOf(typeof(SP_DEVINFO_DATA)) };
                    if (!SetupDiEnumDeviceInfo(set, i, ref data)) break;
                    var sb = new StringBuilder(512);
                    uint need;
                    if (!SetupDiGetDeviceInstanceId(set, ref data, sb, (uint)sb.Capacity, out need)) continue;
                    var monId = sb.ToString();

                    uint parent;
                    if (CM_Get_Parent(out parent, data.DevInst, 0) != 0) continue;
                    var pid = new StringBuilder(512);
                    if (CM_Get_Device_ID(parent, pid, (uint)pid.Capacity, 0) != 0) continue;
                    if (!string.Equals(pid.ToString(), adapterId, StringComparison.OrdinalIgnoreCase)) continue;

                    var path = DeviceInterfacePath(monId);
                    if (string.IsNullOrEmpty(path)) continue;
                    return new Live { AdapterInstanceId = adapterId, MonitorInstanceId = monId, InterfacePath = path };
                }
                why = "我方适配器 " + adapterId + " 名下没有在线的 monitor 子节点";
                return null;
            }
            finally { SetupDiDestroyDeviceInfoList(set); }
        }

        /// <summary>向 CM 要 monitor 的真实设备接口路径（不是拿记录里的 UID 拼字符串）。</summary>
        public static string DeviceInterfacePath(string monitorInstanceId)
        {
            if (string.IsNullOrEmpty(monitorInstanceId)) return "";
            try
            {
                uint len;
                var guid = GUID_DEVINTERFACE_MONITOR;
                if (CM_Get_Device_Interface_List_Size(out len, ref guid, monitorInstanceId, 0) != 0 || len == 0) return "";
                var buf = new StringBuilder((int)len);
                if (CM_Get_Device_Interface_List(ref guid, monitorInstanceId, buf, len, 0) != 0) return "";
                var text = buf.ToString();
                // 多字符串：取第一条非空的；没有就返回空
                foreach (var part in text.Split('\0'))
                {
                    if (!string.IsNullOrWhiteSpace(part)) return part.Trim();
                }
                return "";
            }
            catch { return ""; }
        }
    }

    /// <summary>
    /// cfgmgr32 那一层：定位 devnode（含断开/幻影态）、读状态、直接启用、父节点重扫。
    /// 0.3-41 收尾：SetupAPI 全局禁用 + 重启会把设备打成非 present，此时 pnputil /enable-device
    /// 只回 1167「设备没有连接」，必须靠这一层带 PHANTOM 标志定位后才能救回来。
    /// </summary>
    internal static class DevNode
    {
        // 官方常量：PHANTOM=0x1（把断开/幻影节点也纳入定位），NOVALIDATION=0x4（跳过合法性校验）。
        // 只用 0x4 等于「跳过校验但不要求断开态」——对不存在的实例也会返回 0，等于把错的当对的，
        // 这里必须用 PHANTOM=0x1，让不存在的实例老老实实回 30（CR_NO_SUCH_DEVNODE）。
        public const uint CM_LOCATE_DEVNODE_NORMAL = 0x00000000;
        public const uint CM_LOCATE_DEVNODE_PHANTOM = 0x00000001;
        public const uint CM_LOCATE_DEVNODE_NOVALIDATION = 0x00000004;
        public const uint CM_REENUMERATE_NORMAL = 0x00000000;
        public const uint CM_REENUMERATE_SYNCHRONOUS = 0x00000001;

        [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
        private static extern uint CM_Locate_DevNode(out uint devInst, string deviceID, uint flags);

        [DllImport("cfgmgr32.dll")]
        private static extern uint CM_Get_DevNode_Status(out uint status, out uint problem, uint devInst, uint flags);

        [DllImport("cfgmgr32.dll")]
        private static extern uint CM_Enable_DevNode(uint devInst, uint flags);

        [DllImport("cfgmgr32.dll")]
        private static extern uint CM_Get_Parent(out uint parent, uint devInst, uint flags);

        [DllImport("cfgmgr32.dll")]
        private static extern uint CM_Reenumerate_DevNode(uint devInst, uint flags);

        internal struct State
        {
            public bool Present;      // 在场（SetupAPI PRESENT 枚举能拿到）
            public bool Phantom;      // 能带 PHANTOM 标志定位到节点但不在场（断开态）
            public uint Problem;      // 0=Started，22=Disabled；读不到时 uint.MaxValue
            public int LocateRc;      // 断开态下带 PHANTOM 定位的返回码（30=连节点都没有）
            public uint DevInst;      // 拿到的 devnode 句柄（0=没有）
        }

        public static State Of(string instanceId)
        {
            var s = new State { Problem = uint.MaxValue, Present = false, Phantom = false, DevInst = 0 };
            uint devInst;
            if (DeviceEnum.IsPresent(instanceId, out devInst))
            {
                s.Present = true;
                s.LocateRc = 0;
                s.DevInst = devInst;
                uint status, problem;
                if (CM_Get_DevNode_Status(out status, out problem, devInst, 0) == 0) s.Problem = problem;
                return s;
            }
            uint phantomInst;
            var rc = CM_Locate_DevNode(out phantomInst, instanceId, CM_LOCATE_DEVNODE_PHANTOM);
            s.LocateRc = (int)rc;
            if (rc == 0)
            {
                s.Phantom = true;
                s.DevInst = phantomInst;
                uint status, problem;
                if (CM_Get_DevNode_Status(out status, out problem, phantomInst, 0) == 0) s.Problem = problem;
            }
            return s;
        }

        /// <summary>在场且 problem=0，才算真的「启用成功」；断开态一律不算。</summary>
        public static bool Started(State s) { return s.Present && s.Problem == 0; }

        public static bool Disabled(State s) { return s.Present && s.Problem == 22; }

        public static string Describe(State s)
        {
            return "setupapiPresent=" + (s.Present ? "yes" : "no")
                   + " problem=" + (s.Problem == uint.MaxValue ? "unreadable" : s.Problem.ToString())
                   + " locateRc=" + s.LocateRc;
        }
    }

    internal static class PnP
    {
        public const string PhantomUnrecoverable = "虚拟显示设备处于断开状态，请跑安装器修复";

        public static bool Run(string args, out string output)
        {
            var psi = new System.Diagnostics.ProcessStartInfo
            {
                FileName = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "System32", "pnputil.exe"),
                Arguments = args,
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true
            };
            var p = System.Diagnostics.Process.Start(psi);
            output = (p.StandardOutput.ReadToEnd() + p.StandardError.ReadToEnd()).Trim();
            p.WaitForExit(60000);
            return p.ExitCode == 0;
        }

        /// <summary>
        /// 「禁用后不可启用（1167）」判定：读 pnputil /enum-devices 的 Status 行。
        /// 这台机上 SetupAPI 的 DIGCF_PRESENT 枚举仍把 ROOT\DISPLAY\0002 判为「在场」、
        /// Get-PnpDevice 的 Present 也可信不了，所以「连没连上」只认 pnputil 这一条：
        /// Status: Disconnected + /enable-device 返 1167，两条同时成立才算。
        /// </summary>
        public static bool IsDisconnected(string instanceId, out string statusLine)
        {
            statusLine = "unknown";
            string output;
            Run("/enum-devices /instanceid \"" + instanceId + "\"", out output);
            foreach (var raw in output.Split('\n'))
            {
                var t = raw.Trim();
                // 标签随会话上下文变：交互管理员会话打英文 "Status:"，
                // LocalSystem/SYSTEM 会话打本地化 "状态:"（实测 C 机 SYSTEM 上下文是 `状态: 已断开连接`）。
                string rest = null;
                if (t.StartsWith("Status:", StringComparison.OrdinalIgnoreCase))
                    rest = t.Substring("Status:".Length).Trim();
                else if (t.StartsWith("状态:", StringComparison.Ordinal) || t.StartsWith("状态：", StringComparison.Ordinal))
                    rest = t.Substring(3).Trim();
                if (rest == null) continue;
                statusLine = rest;
                break;
            }
            return statusLine.IndexOf("Disconnected", StringComparison.OrdinalIgnoreCase) >= 0
                   || statusLine.IndexOf("已断开", StringComparison.Ordinal) >= 0
                   || statusLine.IndexOf("未连接", StringComparison.Ordinal) >= 0;
        }

        private static bool Looks1167(string output)
        {
            if (string.IsNullOrEmpty(output)) return false;
            return output.IndexOf("1167", StringComparison.Ordinal) >= 0
                   || output.IndexOf("not connected", StringComparison.OrdinalIgnoreCase) >= 0
                   || output.IndexOf("没有连接", StringComparison.Ordinal) >= 0
                   || output.IndexOf("未连接", StringComparison.Ordinal) >= 0;
        }

        private static string Short(string s)
        {
            if (string.IsNullOrEmpty(s)) return "（无输出）";
            var one = s.Replace("\r", " ").Replace("\n", " ").Trim();
            return one.Length > 160 ? one.Substring(0, 160) + "…" : one;
        }

        /// <summary>
        /// 启用链路（顺序固定，每一步都打日志写清尝试了哪条、返回码多少）：
        /// <summary>
        /// 启用链路（0.3-45 修 D：CM API 首选，pnputil 降为兜底）。顺序固定，每步打日志写清 rc：
        ///   ① CM_Enable_DevNode（PRESENT 枚举拿 devInst，拿不到再 CM_Locate PHANTOM=0x1）
        ///   ② 父节点 CM_Reenumerate_DevNode 重扫后再 CM_Enable 一次
        ///   ③ pnputil /enable-device 兜底（只在前两步都没起来时才试，1167 时它本来也救不了）
        ///   ④ 全失败 → 返回 false，调用方必须报「虚拟显示设备处于断开状态，请跑安装器修复」
        /// 判定一律「在场且 problem=0」，不许把「看着像」当成功。
        /// </summary>
        public static bool EnsureEnabled(string instanceId, out string log)
        {
            var sb = new StringBuilder();
            var st0 = DevNode.Of(instanceId);
            string conect0;
            var disc0 = IsDisconnected(instanceId, out conect0);
            sb.Append("起始: " + DevNode.Describe(st0) + "，pnputil状态=" + conect0
                      + (disc0 ? "（禁用后不可启用/1167 现场）" : ""));
            if (DevNode.Started(st0)) { log = sb.Append("；已是启用态，不重复启用").ToString(); return true; }

            // ① CM_Enable_DevNode（devInst 优先用 SetupAPI PRESENT 枚举拿到的句柄；
            //    这台机上 CM_Locate 连在场设备都回 30，所以 PHANTOM 定位只当备选）
            uint inst = st0.DevInst;
            var locateRc = inst != 0 ? 0u : DevNodeLocatePhantom(instanceId, out inst);
            uint enableRc = uint.MaxValue;
            if (inst != 0) enableRc = DevNodeEnable(inst);
            var st1 = DevNode.Of(instanceId);
            sb.Append("；① CM_Enable_DevNode devInst=" + inst + "（来源=" + (st0.DevInst != 0 ? "SetupAPI PRESENT 枚举" : "CM_Locate(PHANTOM=0x1)") + "）locateRc=" + locateRc
                      + " enableRc=" + enableRc + " 复核: " + DevNode.Describe(st1));
            if (DevNode.Started(st1)) { log = sb.ToString(); return true; }

            // ② 父节点重扫后再 CM_Enable（断开态常见：父节点需要重新枚举才认得这个孩子）
            uint node = st1.DevInst != 0 ? st1.DevInst : inst;
            if (node != 0)
            {
                uint parent = 0;
                var parentRc = DevNodeParent(node, out parent);
                uint reenumRc = uint.MaxValue;
                if (parentRc == 0) reenumRc = DevNodeReenumerate(parent);
                System.Threading.Thread.Sleep(2000);
                var st2b = DevNode.Of(instanceId);
                uint inst2 = st2b.DevInst != 0 ? st2b.DevInst : node;
                var enable2 = DevNodeEnable(inst2);
                var st2 = DevNode.Of(instanceId);
                sb.Append("；② 父节点重扫 parentRc=" + parentRc + " reenumerateRc=" + reenumRc
                          + "，再 CM_Enable_DevNode(" + inst2 + ") rc=" + enable2 + " 复核: " + DevNode.Describe(st2));
                if (DevNode.Started(st2)) { log = sb.ToString(); return true; }
            }
            else
            {
                sb.Append("；② 跳过：连 CM_Locate(PHANTOM=0x1) 都定位不到（locateRc=" + locateRc + "），无从重扫父节点");
            }

            // ③ pnputil 兜底
            string output;
            var ok3 = Run("/enable-device \"" + instanceId + "\"", out output);
            var st3 = DevNode.Of(instanceId);
            sb.Append("；③ pnputil /enable-device exit=" + (ok3 ? "0" : "非0") + "（" + Short(output) + "）"
                      + (Looks1167(output) ? "（1167/未连接）" : "") + " 复核: " + DevNode.Describe(st3));
            if (DevNode.Started(st3)) { log = sb.ToString(); return true; }

            log = sb.ToString();
            return false;
        }

        /// <summary>
        /// 禁用（0.3-45 修 D：CM API 首选）：
        ///   ① CM_Disable_DevNode（不受「反复开关后 pnputil 回 1167」影响）
        ///   ② SetupAPI DICS_DISABLE（配置级，兜底一）
        ///   ③ pnputil /disable-device（兜底二，两次）
        /// 每步复核 problem=22；三条都不成就返回 false，调用方不许当成功。
        /// </summary>
        public static bool EnsureDisabled(string instanceId, out string log)
        {
            var sb = new StringBuilder();
            var st0 = DevNode.Of(instanceId);
            sb.Append("起始: " + DevNode.Describe(st0));
            if (DevNode.Disabled(st0)) { log = sb.Append("；已是禁用态，不重复禁用").ToString(); return true; }

            // ① CM_Disable_DevNode
            uint inst = st0.DevInst;
            var locateRc = inst != 0 ? 0u : DevNodeLocatePhantom(instanceId, out inst);
            uint disableRc = uint.MaxValue;
            if (inst != 0) disableRc = DevNodeDisable(inst);
            var st1 = DevNode.Of(instanceId);
            sb.Append("；① CM_Disable_DevNode devInst=" + inst + "（来源=" + (st0.DevInst != 0 ? "SetupAPI PRESENT 枚举" : "CM_Locate(PHANTOM=0x1)") + "）locateRc=" + locateRc
                      + " disableRc=" + disableRc + " 复核: " + DevNode.Describe(st1));
            if (DevNode.Disabled(st1)) { log = sb.ToString(); return true; }

            // ② SetupAPI DICS_DISABLE（配置级，绝不做全局禁用）
            string detail;
            var ok2 = DeviceEnum.DisableConfigSpecific(instanceId, out detail);
            var st2 = DevNode.Of(instanceId);
            sb.Append("；② SetupAPI DICS_DISABLE(CONFIGSPECIFIC) ok=" + ok2 + detail + " 复核: " + DevNode.Describe(st2));
            if (DevNode.Disabled(st2)) { log = sb.ToString(); return true; }

            // ③ pnputil 兜底（保留原来的两次重试语义）
            for (int attempt = 1; attempt <= 2; attempt++)
            {
                string output;
                var ok = Run("/disable-device \"" + instanceId + "\"", out output);
                var st = DevNode.Of(instanceId);
                sb.Append("；③ pnputil 第 " + attempt + " 次 /disable-device exit=" + (ok ? "0" : "非0")
                          + "（" + Short(output) + "）复核: " + DevNode.Describe(st));
                if (DevNode.Disabled(st)) { log = sb.ToString(); return true; }
            }
            log = sb.ToString();
            return false;
        }

        [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
        private static extern uint CM_Locate_DevNode(out uint devInst, string deviceID, uint flags);

        [DllImport("cfgmgr32.dll")]
        private static extern uint CM_Enable_DevNode(uint devInst, uint flags);

        [DllImport("cfgmgr32.dll")]
        private static extern uint CM_Disable_DevNode(uint devInst, uint flags);

        [DllImport("cfgmgr32.dll")]
        private static extern uint CM_Get_Parent(out uint parent, uint devInst, uint flags);

        [DllImport("cfgmgr32.dll")]
        private static extern uint CM_Reenumerate_DevNode(uint devInst, uint flags);

        private static uint DevNodeLocatePhantom(string instanceId, out uint inst)
        {
            return CM_Locate_DevNode(out inst, instanceId, DevNode.CM_LOCATE_DEVNODE_PHANTOM);
        }

        private static uint DevNodeEnable(uint inst) { return CM_Enable_DevNode(inst, 0); }

        private static uint DevNodeDisable(uint inst) { return CM_Disable_DevNode(inst, 0); }

        private static uint DevNodeParent(uint inst, out uint parent) { return CM_Get_Parent(out parent, inst, 0); }

        private static uint DevNodeReenumerate(uint parent) { return CM_Reenumerate_DevNode(parent, DevNode.CM_REENUMERATE_SYNCHRONOUS); }
    }

    internal sealed class Target
    {
        public string InstanceId;
        public string HardwareIds;
        public bool Disabled;
        public bool Present;   // false = 断开/幻影态（要启用必须走 PHANTOM + CM_Enable_DevNode）

        public static Target Resolve(out string reason)
        {
            var identity = VddIdentity.Read();
            reason = "";
            if (!identity.RecordFound)
            {
                reason = "找不到本程序的虚拟显示设备记录（" + VddIdentity.RecordSource + " 缺失）";
                return null;
            }
            // 0.6.3-C1.6：外部安装的记录不进入任何设备动作链路
            if (identity.ExternalOnly)
            {
                reason = "外部安装的虚拟显示器（instance=" + identity.DeviceInstanceIdFromRecord + "），本程序不接管";
                return null;
            }
            if (!string.Equals(identity.Stage, "installed", StringComparison.OrdinalIgnoreCase))
            {
                reason = "记录状态不是 installed（Stage=" + identity.Stage + "，来源 " + VddIdentity.RecordSource + "）";
                return null;
            }
            if (string.IsNullOrEmpty(identity.HardwareMarker))
            {
                reason = "记录里读不到显示器硬件 ID（MonitorInstanceIds 缺失或格式不对，来源 " + VddIdentity.RecordSource + "）";
                return null;
            }

            var matches = DeviceEnum.ByHardwareId(VddIdentity.AdapterHardwareId);
            var includeNonPresent = false;
            if (matches.Count == 0)
            {
                /* 0.3-41 收尾：设备被全局禁用 + 重启后会变成「非 present」，PRESENT 枚举一块都拿不到。
                   这时再枚举一次「含断开态」，但归属判定照旧要求硬件 ID 严格含 Root\MttVDD。 */
                matches = DeviceEnum.ByHardwareId(VddIdentity.AdapterHardwareId, true);
                includeNonPresent = true;
                if (matches.Count > 0)
                {
                    Log.Warn("按硬件 ID 在 PRESENT 枚举里找不到设备，含断开态再枚举到 " + matches.Count
                             + " 块（设备处于断开状态，启用要走 PHANTOM 兜底）");
                }
            }
            if (matches.Count == 0)
            {
                reason = "按硬件 ID " + VddIdentity.AdapterHardwareId + " 枚举不到设备（含断开态也没有，记录硬件ID=" + identity.HardwareMarker + "）";
                return null;
            }
            if (matches.Count > 1)
            {
                reason = "枚举到我方设备多于 1 块，拒绝猜测（实例: " + string.Join(", ", matches.Select(x => x.InstanceId)) + "）";
                return null;
            }

            var hit = matches[0];
            /* 0.3-46 E3：记录里的设备实例只当辅助。以前不一致就整体拒绝，
               于是「手工 Enable 后实例号变了」会让整条链在这里断掉。现在以实时枚举为准，只记一笔 WARN。 */
            if (!string.IsNullOrEmpty(identity.DeviceInstanceIdFromRecord) &&
                !string.Equals(identity.DeviceInstanceIdFromRecord, hit.InstanceId, StringComparison.OrdinalIgnoreCase))
            {
                Log.Warn("记录里的设备实例 " + identity.DeviceInstanceIdFromRecord + " 与本机按硬件 ID 枚举到的 "
                         + hit.InstanceId + " 不一致（0.3-46 E3：以实时枚举为准，记录不采信，不拒绝）");
            }
            if (!hit.HardwareIds.ToUpperInvariant().Contains(VddIdentity.AdapterHardwareId.ToUpperInvariant()))
            {
                reason = "设备硬件 ID [" + hit.HardwareIds + "] 不含 " + VddIdentity.AdapterHardwareId + "（记录硬件ID=" + identity.HardwareMarker + "）";
                return null;
            }

            var state = DevNode.Of(hit.InstanceId);
            var present = state.Present;
            var disabled = DevNode.Disabled(state);
            if (!present)
            {
                Log.Warn("动作目标处于断开状态（" + DevNode.Describe(state) + "），启用必须走 PHANTOM + CM_Enable_DevNode");
            }
            Log.Info("动作目标: 设备实例路径=" + hit.InstanceId + " 硬件ID=" + hit.HardwareIds
                     + " 记录来源=" + VddIdentity.RecordSource + "（记录显示器=" + identity.MonitorInstanceId
                     + "，当前" + (!present ? "断开（非 present）" : (disabled ? "已禁用" : "已启用"))
                     + (includeNonPresent ? "；来自含断开态的枚举" : "") + "）");
            return new Target { InstanceId = hit.InstanceId, HardwareIds = hit.HardwareIds, Disabled = disabled, Present = present };
        }
    }

    // ---- 0.3-42 返工：CCD（QueryDisplayConfig / SetDisplayConfig）必须住在助手侧 ----
    // 实测结论：deadline / 心跳 / 热键三条兜底全跑在交互会话的助手里，只有它知道用户桌面
    // 现在到底挂了几块屏。CCD 只写在 host 的 vdd_extend.cpp 里时，助手恢复只能回放"还挂着的"屏，
    // 被摘掉的那块永远回不来（A 机实测：摘外接屏 → deadline 恢复 → 屏数仍 1，日志却写回放完成）。
    internal static class Ccd
    {
        internal const uint QDC_ALL_PATHS = 0x00000002;
        internal const uint SDC_TOPOLOGY_EXTEND = 0x00000004;
        internal const uint SDC_TOPOLOGY_SUPPLIED = 0x00000010;
        internal const uint SDC_USE_SUPPLIED_DISPLAY_CONFIG = 0x00000020;
        internal const uint SDC_SAVE_TO_DATABASE = 0x00000002;
        internal const uint SDC_APPLY = 0x00000080;
        internal const uint DISPLAYCONFIG_PATH_ACTIVE = 0x00000001;
        internal const uint MODE_IDX_INVALID = 0xFFFFFFFF;
        private const uint GET_SOURCE_NAME = 1;
        private const uint GET_TARGET_NAME = 2;
        private const uint MODE_TYPE_SOURCE = 1;
        private const uint MODE_TYPE_TARGET = 2;
        private const uint PIXELFORMAT_32BPP = 4;
        private const int ERROR_INSUFFICIENT_BUFFER = 122;

        [StructLayout(LayoutKind.Sequential)]
        internal struct LUID { public uint LowPart; public int HighPart; }
        [StructLayout(LayoutKind.Sequential)]
        internal struct RATIONAL { public uint Numerator; public uint Denominator; }
        [StructLayout(LayoutKind.Sequential)]
        internal struct SIZE2D { public uint cx; public uint cy; }
        [StructLayout(LayoutKind.Sequential)]
        internal struct POINTL { public int x; public int y; }
        [StructLayout(LayoutKind.Sequential)]
        internal struct RECTL { public int left, top, right, bottom; }
        [StructLayout(LayoutKind.Sequential)]
        internal struct PATH_SOURCE_INFO
        {
            public LUID adapterId;
            public uint id;
            public uint modeInfoIdx;
            public uint statusFlags;
        }
        [StructLayout(LayoutKind.Sequential)]
        internal struct PATH_TARGET_INFO
        {
            public LUID adapterId;
            public uint id;
            public uint modeInfoIdx;
            public uint outputTechnology;
            public uint rotation;
            public uint scaling;
            public RATIONAL refreshRate;
            public uint scanLineOrdering;
            public int targetAvailable;
            public uint statusFlags;
        }
        [StructLayout(LayoutKind.Sequential)]
        internal struct PATH_INFO
        {
            public PATH_SOURCE_INFO sourceInfo;
            public PATH_TARGET_INFO targetInfo;
            public uint flags;
        }
        [StructLayout(LayoutKind.Sequential)]
        internal struct VID_SIGNAL_INFO
        {
            public ulong pixelRate;
            public RATIONAL hSyncFreq;
            public RATIONAL vSyncFreq;
            public SIZE2D activeSize;
            public SIZE2D totalSize;
            public uint videoStandard;
            public uint scanLineOrdering;
        }
        [StructLayout(LayoutKind.Sequential)]
        internal struct TARGET_MODE { public VID_SIGNAL_INFO v; }
        [StructLayout(LayoutKind.Sequential)]
        internal struct SOURCE_MODE
        {
            public uint width, height, pixelFormat;
            public POINTL position;
        }
        [StructLayout(LayoutKind.Sequential)]
        internal struct DESKTOP_IMAGE_INFO
        {
            public POINTL pathSourceSize;
            public RECTL desktopImageRegion;
            public RECTL desktopImageClip;
        }
        // 联合体：header(16) + 三种视图共用 48 字节，整块 64 字节（x64 实测值）
        [StructLayout(LayoutKind.Explicit, Size = 64)]
        internal struct MODE_INFO
        {
            [FieldOffset(0)] public uint infoType;
            [FieldOffset(4)] public uint id;
            [FieldOffset(8)] public LUID adapterId;
            [FieldOffset(16)] public TARGET_MODE targetMode;
            [FieldOffset(16)] public SOURCE_MODE sourceMode;
            [FieldOffset(16)] public DESKTOP_IMAGE_INFO desktopImageInfo;
        }
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        internal struct SOURCE_DEVICE_NAME
        {
            public uint type;
            public uint size;
            public LUID adapterId;
            public uint id;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string viewGdiDeviceName;
        }
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        internal struct TARGET_DEVICE_NAME
        {
            public uint type;
            public uint size;
            public LUID adapterId;
            public uint id;
            public uint outputTechnology;
            public ushort edidManufactureId;
            public ushort edidProductCodeId;
            public uint connectorInstance;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string monitorFriendlyDeviceName;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string monitorDevicePath;
        }

        [DllImport("user32.dll")]
        private static extern int GetDisplayConfigBufferSizes(uint flags, out uint numPath, out uint numMode);
        [DllImport("user32.dll")]
        private static extern int QueryDisplayConfig(uint flags, ref uint numPath, [Out] PATH_INFO[] paths,
            ref uint numMode, [Out] MODE_INFO[] modes, IntPtr topologyId);
        [DllImport("user32.dll")]
        private static extern int SetDisplayConfig(uint numPath, [In] PATH_INFO[] paths, uint numMode,
            [In] MODE_INFO[] modes, uint flags);
        [DllImport("user32.dll")]
        private static extern int DisplayConfigGetDeviceInfo(ref SOURCE_DEVICE_NAME req);
        [DllImport("user32.dll")]
        private static extern int DisplayConfigGetDeviceInfo(ref TARGET_DEVICE_NAME req);

        /// <summary>最近一次 SetDisplayConfig 的返回码，出错时要写进日志。</summary>
        internal static int LastSetRc = int.MinValue;
        private static bool _sizesChecked;

        internal sealed class PathEntry
        {
            public PATH_INFO Path;
            public string Gdi;          // \\.\DISPLAY1
            public string MonitorPath;  // \\?\DISPLAY#...
            public bool Active { get { return (Path.flags & DISPLAYCONFIG_PATH_ACTIVE) != 0; } }
            public bool HasMode;
            public int W, H, Hz, X, Y;
        }

        private static void CheckSizes()
        {
            if (_sizesChecked) return;
            _sizesChecked = true;
            var ap = Marshal.SizeOf(typeof(PATH_INFO));
            var am = Marshal.SizeOf(typeof(MODE_INFO));
            Log.Info("CCD 结构尺寸自检：PATH_INFO=" + ap + "（期望 72） MODE_INFO=" + am + "（期望 64）");
            if (ap != 72 || am != 64) Log.Error("CCD 结构尺寸与 Windows 不一致，装回可能失败（请看上面两行）");
        }

        private static string SourceName(PATH_SOURCE_INFO si)
        {
            var req = new SOURCE_DEVICE_NAME { type = GET_SOURCE_NAME, size = (uint)Marshal.SizeOf(typeof(SOURCE_DEVICE_NAME)), adapterId = si.adapterId, id = si.id };
            return DisplayConfigGetDeviceInfo(ref req) == 0 ? req.viewGdiDeviceName : "";
        }

        private static string TargetPath(PATH_TARGET_INFO ti)
        {
            var req = new TARGET_DEVICE_NAME { type = GET_TARGET_NAME, size = (uint)Marshal.SizeOf(typeof(TARGET_DEVICE_NAME)), adapterId = ti.adapterId, id = ti.id };
            return DisplayConfigGetDeviceInfo(ref req) == 0 ? req.monitorDevicePath : "";
        }

        private static void FillMode(PathEntry e, MODE_INFO[] modes)
        {
            var p = e.Path;
            if (p.targetInfo.modeInfoIdx != MODE_IDX_INVALID && p.targetInfo.modeInfoIdx < (uint)modes.Length
                && modes[p.targetInfo.modeInfoIdx].infoType == MODE_TYPE_TARGET)
            {
                var v = modes[p.targetInfo.modeInfoIdx].targetMode.v;
                if (v.activeSize.cx > 0 && v.activeSize.cy > 0)
                {
                    e.W = (int)v.activeSize.cx;
                    e.H = (int)v.activeSize.cy;
                    e.Hz = v.vSyncFreq.Denominator > 0
                        ? (int)Math.Round((double)v.vSyncFreq.Numerator / v.vSyncFreq.Denominator) : 0;
                    e.HasMode = true;
                }
            }
            if (p.sourceInfo.modeInfoIdx != MODE_IDX_INVALID && p.sourceInfo.modeInfoIdx < (uint)modes.Length
                && modes[p.sourceInfo.modeInfoIdx].infoType == MODE_TYPE_SOURCE)
            {
                var s = modes[p.sourceInfo.modeInfoIdx].sourceMode;
                e.X = s.position.x;
                e.Y = s.position.y;
                if (!e.HasMode && s.width > 0 && s.height > 0) { e.W = (int)s.width; e.H = (int)s.height; e.HasMode = true; }
            }
        }

        /// <summary>枚举路径表（QDC_ALL_PATHS 会把"已摘掉但还认得"的屏也列出来，这是装回的前提）。</summary>
        public static List<PathEntry> Query(uint flags, out Ccd.PATH_INFO[] paths, out Ccd.MODE_INFO[] modes)
        {
            paths = null;
            modes = null;
            CheckSizes();
            for (var attempt = 0; attempt < 3; attempt++)
            {
                uint np, nm;
                var rc = GetDisplayConfigBufferSizes(flags, out np, out nm);
                if (rc != 0) { Log.Error("GetDisplayConfigBufferSizes rc=" + rc); return null; }
                var pa = new PATH_INFO[np];
                var ma = new MODE_INFO[nm];
                var np2 = np;
                var nm2 = nm;
                rc = QueryDisplayConfig(flags, ref np2, pa, ref nm2, ma, IntPtr.Zero);
                if (rc == ERROR_INSUFFICIENT_BUFFER) continue;   // 拓扑刚变，重来
                if (rc != 0) { Log.Error("QueryDisplayConfig rc=" + rc); return null; }
                Array.Resize(ref pa, (int)np2);
                Array.Resize(ref ma, (int)nm2);
                var list = new List<PathEntry>();
                foreach (var p in pa)
                {
                    var e = new PathEntry { Path = p, Gdi = SourceName(p.sourceInfo), MonitorPath = TargetPath(p.targetInfo) };
                    FillMode(e, ma);
                    list.Add(e);
                }
                paths = pa;
                modes = ma;
                return list;
            }
            Log.Error("QueryDisplayConfig 连续 3 次 122（拓扑一直在变），本轮放弃");
            return null;
        }

        /// <summary>
        /// 演练用：把某块屏从桌面摘掉（清 ACTIVE 再 apply），等价于独占时关物理屏那一下。
        /// 只给 --in-session detach 调用，不参与运行时逻辑。
        /// 0.3-47：save=true 时带上 SDC_SAVE_TO_DATABASE —— 真独占是把物理屏在设备层关掉，
        /// 显示栈重载也不会自己回来；不写库的话，我方虚拟屏一禁用，系统按旧配置就把物理屏装回来了
        /// （A 机实测），演练根本复现不了「少一块」。只在演练里用，默认不写库。
        /// </summary>
        public static int Detach(string device, bool save = false)
        {
            Ccd.PATH_INFO[] paths;
            Ccd.MODE_INFO[] modes;
            var list = Query(QDC_ALL_PATHS, out paths, out modes);
            if (list == null) return -1;
            var hit = false;
            for (var i = 0; i < paths.Length; i++)
            {
                if (!string.Equals(list[i].Gdi, device, StringComparison.OrdinalIgnoreCase)) continue;
                if (!list[i].Active) continue;
                paths[i].flags &= ~DISPLAYCONFIG_PATH_ACTIVE;
                hit = true;
            }
            if (!hit) { Log.Error("detach: 路径表里没有处于活动态的 " + device); return -2; }
            var rc = SetDisplayConfig((uint)paths.Length, paths, (uint)modes.Length, modes,
                SDC_APPLY | SDC_USE_SUPPLIED_DISPLAY_CONFIG | (save ? SDC_SAVE_TO_DATABASE : 0));
            LastSetRc = rc;
            Log.Warn("[VDD] detach（演练用）: " + device + " SetDisplayConfig rc=" + rc + (save ? "（已写显示库）" : ""));
            return rc;
        }

        /// <summary>
        /// 按快照把"被摘掉 / 被关掉"的屏装回桌面。
        /// 供配置装回：只置 ACTIVE + 补源/目标模式，SDC_APPLY|USE_SUPPLIED|TOPOLOGY_SUPPLIED，
        /// 故意不加 SDC_ALLOW_CHANGES（不许 Windows 自己改我们的配置）。
        /// </summary>
        public static int Attach(IEnumerable<Snapshot.Screen> wanted, out string detail)
        {
            detail = "";
            Ccd.PATH_INFO[] paths;
            Ccd.MODE_INFO[] modes;
            var list = Query(QDC_ALL_PATHS, out paths, out modes);
            if (list == null) { LastSetRc = -1; detail = "QueryDisplayConfig 失败"; return -1; }
            var activeNow = new HashSet<string>(list.Where(x => x.Active && !string.IsNullOrEmpty(x.Gdi)).Select(x => x.Gdi), StringComparer.OrdinalIgnoreCase);
            var wantedList = wanted.Where(s => !string.IsNullOrEmpty(s.Device)).ToList();
            var toAttach = wantedList.Where(s => !activeNow.Contains(s.Device)).ToList();
            if (toAttach.Count == 0) { LastSetRc = 0; detail = "没有需要装回的屏"; Log.Info("[VDD] attach: 快照里的屏都还挂着，无需装回"); return 0; }

            var modeList = new List<MODE_INFO>(modes);
            var done = new List<string>();
            var noPath = new List<string>();
            foreach (var scr in toAttach)
            {
                var idx = list.FindIndex(x => string.Equals(x.Gdi, scr.Device, StringComparison.OrdinalIgnoreCase));
                if (idx < 0) { noPath.Add(scr.Device); continue; }
                var p = list[idx].Path;
                p.flags |= DISPLAYCONFIG_PATH_ACTIVE;
                if (scr.ModeOk && scr.W > 0 && scr.H > 0)
                {
                    var hz = scr.Hz > 0 ? scr.Hz : 60;
                    p.sourceInfo.modeInfoIdx = (uint)modeList.Count;
                    modeList.Add(new MODE_INFO
                    {
                        infoType = MODE_TYPE_SOURCE,
                        id = p.sourceInfo.id,
                        adapterId = p.sourceInfo.adapterId,
                        sourceMode = new SOURCE_MODE
                        {
                            width = (uint)scr.W,
                            height = (uint)scr.H,
                            pixelFormat = PIXELFORMAT_32BPP,
                            position = new POINTL { x = scr.X, y = scr.Y }
                        }
                    });
                    var v = new VID_SIGNAL_INFO
                    {
                        pixelRate = (ulong)scr.W * (ulong)scr.H * (ulong)hz,
                        vSyncFreq = new RATIONAL { Numerator = (uint)hz, Denominator = 1 },
                        activeSize = new SIZE2D { cx = (uint)scr.W, cy = (uint)scr.H },
                        totalSize = new SIZE2D { cx = (uint)scr.W, cy = (uint)scr.H }
                    };
                    p.targetInfo.modeInfoIdx = (uint)modeList.Count;
                    modeList.Add(new MODE_INFO
                    {
                        infoType = MODE_TYPE_TARGET,
                        id = p.targetInfo.id,
                        adapterId = p.targetInfo.adapterId,
                        targetMode = new TARGET_MODE { v = v }
                    });
                }
                paths[idx] = p;
                done.Add(scr.Device + "→" + (scr.ModeOk && scr.W > 0 ? scr.W + "x" + scr.H + "@" + scr.Hz : "模式未知"));
            }
            int rc;
            if (done.Count == 0)
            {
                // 实测（A 机）：摘屏之后 Windows 会把那条 path 从 CCD 路径表里拿掉，QDC_ALL_PATHS 也看不到。
                // 这种情况供配置无从下手，只能请 Windows 按现有显示器重排扩展拓扑把它重新纳管。
                LastSetRc = -2;
                Log.Error("[VDD] attach: 路径表里找不到被摘屏：" + string.Join(",", noPath) + "（改走 SDC_TOPOLOGY_EXTEND）");
                rc = SetDisplayConfig(0, null, 0, null, SDC_APPLY | SDC_TOPOLOGY_EXTEND);
                LastSetRc = rc;
                Log.Warn("[VDD] attach: SDC_APPLY|SDC_TOPOLOGY_EXTEND rc=" + rc + " 目标=" + string.Join(",", noPath));
                detail = "拓扑扩展 " + string.Join(",", noPath);
                return rc;
            }
            rc = SetDisplayConfig((uint)paths.Length, paths, (uint)modeList.Count, modeList.ToArray(),
                SDC_APPLY | SDC_USE_SUPPLIED_DISPLAY_CONFIG | SDC_TOPOLOGY_SUPPLIED);
            LastSetRc = rc;
            Log.Info("[VDD] attach: SetDisplayConfig(SDC_APPLY|SDC_USE_SUPPLIED_DISPLAY_CONFIG|SDC_TOPOLOGY_SUPPLIED) rc=" + rc
                     + " paths=" + paths.Length + " modes=" + modeList.Count
                     + " 装回=" + string.Join(",", done)
                     + (noPath.Count > 0 ? " 无路径=" + string.Join(",", noPath) : ""));
            if (rc != 0 || noPath.Count > 0)
            {
                // 被拒 / 还有屏在路径表里根本不存在：让 Windows 自己按现有显示器重排扩展拓扑
                var rc2 = SetDisplayConfig(0, null, 0, null, SDC_APPLY | SDC_TOPOLOGY_EXTEND);
                Log.Warn("[VDD] attach: 退到 SDC_APPLY|SDC_TOPOLOGY_EXTEND rc=" + rc2
                         + (noPath.Count > 0 ? " 目标=" + string.Join(",", noPath) : ""));
                if (rc2 == 0) rc = 0;
            }
            detail = string.Join(",", done);
            return rc;
        }
    }

    internal static class Snapshot
    {
        internal sealed class Screen
        {
            public string Device;
            public int W, H, Hz, X, Y;
            public bool Primary;
            /// <summary>0.3-42：是否挂在桌面上。被关掉的屏也要记（attached=false），否则独占关屏后无从装回。</summary>
            public bool Attached = true;
            /// <summary>0.3-42：模式是否已知。被摘下来又查不到原模式时为 false，宽高留空而不是写 0。</summary>
            public bool ModeOk = true;
            /// <summary>0.3-47 P0：这块屏的显示器接口路径（\\?\DISPLAY#...#{guid}），恢复比对的身份键。
            /// \\.\DISPLAYn 是位置名，会被后挂上的屏复用（正是「物理屏少一块被凑数」的漏洞），不能当身份。</summary>
            public string Path;
        }

        private const uint ENUM_CURRENT_SETTINGS = 0xFFFFFFFF;
        private const uint ENUM_REGISTRY_SETTINGS = 0xFFFFFFFE;
        private const int ENUM_DISPLAY_DEVICE_ATTACHED_TO_DESKTOP = 0x01;
        private const int ENUM_DISPLAY_DEVICE_MIRRORING_DRIVER = 0x08;
        private const uint CDS_UPDATEREGISTRY = 0x00000001;
        private const uint CDS_NORESET = 0x10000000;
        private const uint CDS_SET_PRIMARY = 0x00000010;
        private const int DM_PELSWIDTH = 0x00080000, DM_PELSHIGHT = 0x00100000, DM_DISPLAYFREQUENCY = 0x00400000,
            DM_POSITION = 0x00000020, DM_BITSPERPEL = 0x00040000, DM_DISPLAYFLAGS = 0x00200000;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        internal struct DISPLAY_DEVICE
        {
            public uint cb;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceString;
            public uint StateFlags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceID;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceKey;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        internal struct DEVMODE
        {
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
            public ushort dmSpecVersion, dmDriverVersion, dmSize, dmDriverExtra;
            public uint dmFields;
            public int dmPositionX, dmPositionY;
            public uint dmDisplayOrientation, dmDisplayFixedOutput;
            public short dmColor, dmDuplex, dmYResolution, dmTTOption, dmCollate;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
            public ushort dmLogPixels;
            public uint dmBitsPerPel, dmPelsWidth, dmPelsHeight, dmDisplayFlags, dmDisplayFrequency;
            public uint dmICMMethod, dmICMIntent, dmMediaType, dmDitherType, dmReserved1, dmReserved2, dmPanningWidth, dmPanningHeight;
        }

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern bool EnumDisplayDevices(string device, uint devNum, ref DISPLAY_DEVICE info, uint flags);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern bool EnumDisplaySettings(string deviceName, uint modeNum, ref DEVMODE devMode);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int ChangeDisplaySettingsEx(string deviceName, ref DEVMODE devMode, IntPtr hwnd, uint flags, IntPtr param);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int ChangeDisplaySettingsEx(string deviceName, IntPtr devMode, IntPtr hwnd, uint flags, IntPtr param);

        private static DEVMODE NewDevMode() { return new DEVMODE { dmSize = (ushort)Marshal.SizeOf(typeof(DEVMODE)) }; }

        public static List<Screen> Capture()
        {
            // 0.3-42 返工：以 CCD 路径表（QDC_ALL_PATHS）为主源，它连"已摘掉但拓扑里还认得"的屏也列出来。
            // 旧写法只看 EnumDisplayDevices + 注册表，A 机实测会把真外接屏整条丢掉（screens_total=1、
            // 没有 attached=0 那行），恢复时自然装不回来。
            var list = new List<Screen>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            Ccd.PATH_INFO[] paths;
            Ccd.MODE_INFO[] modes;
            var ccd = Ccd.Query(Ccd.QDC_ALL_PATHS, out paths, out modes);
            if (ccd != null)
            {
                // 同一块 GDI 屏可能有多条 path（克隆/扩展），优先取活动的那条
                foreach (var e in ccd.Where(x => !string.IsNullOrEmpty(x.Gdi)).OrderByDescending(x => x.Active))
                {
                    if (seen.Contains(e.Gdi)) continue;
                    seen.Add(e.Gdi);
                    var s = new Screen { Device = e.Gdi, Attached = e.Active, Path = e.MonitorPath ?? "" };
                    if (s.Path.Length == 0) s.Path = MonitorPathOf(e.Gdi);   // CCD 没给目标名时补一次
                    if (e.HasMode && e.W > 0 && e.H > 0)
                    {
                        s.W = e.W; s.H = e.H; s.Hz = e.Hz; s.X = e.X; s.Y = e.Y; s.ModeOk = true;
                    }
                    else if (!TryRegistryMode(s))
                    {
                        s.ModeOk = false;   // 在 CCD 路径表里 = 真屏，模式读不到就记"未知"，不许丢整条
                    }
                    s.Primary = e.Active && s.X == 0 && s.Y == 0;
                    list.Add(s);
                }
            }
            // 补齐 CCD 没覆盖到的 GDI 屏（老驱动 / 镜像残留）：
            // 判据（返工修正）＝「既不在 CCD 路径表、又读不到非零注册表模式」才是幽灵屏，才跳过。
            // 只因为注册表 0x0 就跳过，会把真屏误杀 —— A 机就是这么丢的外接屏。
            for (uint i = 0; ; i++)
            {
                var dd = new DISPLAY_DEVICE { cb = (uint)Marshal.SizeOf(typeof(DISPLAY_DEVICE)) };
                if (!EnumDisplayDevices(null, i, ref dd, 0)) break;
                if ((dd.StateFlags & ENUM_DISPLAY_DEVICE_MIRRORING_DRIVER) != 0) continue;
                var attached = (dd.StateFlags & ENUM_DISPLAY_DEVICE_ATTACHED_TO_DESKTOP) != 0;
                if (seen.Contains(dd.DeviceName)) continue;
                var s = new Screen { Device = dd.DeviceName, Attached = attached, Path = MonitorPathOf(dd.DeviceName) };
                if (attached)
                {
                    var dm = NewDevMode();
                    if (EnumDisplaySettings(dd.DeviceName, ENUM_CURRENT_SETTINGS, ref dm))
                    {
                        s.W = (int)dm.dmPelsWidth; s.H = (int)dm.dmPelsHeight; s.Hz = (int)dm.dmDisplayFrequency;
                        s.X = dm.dmPositionX; s.Y = dm.dmPositionY;
                        s.ModeOk = dm.dmPelsWidth > 0 && dm.dmPelsHeight > 0;
                    }
                    else s.ModeOk = false;
                }
                else
                {
                    if (!TryRegistryMode(s))
                    {
                        // 0.3-42c B：attached=0 + 不在 QDC_ALL_PATHS 路径表 + 读不到注册表模式 = 幽灵屏，
                        // 不许写进会话快照（写进去，恢复时就会去装一块不存在的屏）。
                        Log.Info("[VDD] skip ghost=" + dd.DeviceName + "（attached=0、不在 CCD 路径表、注册表读不到模式）");
                        continue;
                    }
                    // A 机实测 \\.\DISPLAY3/4：注册表里还留着上一块屏的模式，但背后没有显示器记录
                    // （NVIDIA 输出上的残留项）。这种也是幽灵，装回只会得到 ChangeDisplaySettingsEx rc=-2。
                    if (!HasMonitorRecord(dd.DeviceName))
                    {
                        Log.Info("[VDD] skip ghost=" + dd.DeviceName + "（attached=0、不在 CCD 路径表、没有显示器记录：残留注册表模式）");
                        continue;
                    }
                }
                s.Primary = attached && s.X == 0 && s.Y == 0;
                seen.Add(dd.DeviceName);
                list.Add(s);
            }
            return list;
        }

        /// <summary>
        /// 0.3-47 P0：当前「挂在桌面上」的屏 + 各自的接口路径。
        /// 以 CCD 路径表（QDC_ALL_PATHS 里 ACTIVE 的项）为主源；取不到才退回桌面枚举。
        /// 身份比对只认这里的 Path，不认 \\.\DISPLAYn（名字会被后挂上的屏复用）。
        /// </summary>
        internal static List<Screen> LiveNow()
        {
            var list = new List<Screen>();
            try
            {
                Ccd.PATH_INFO[] paths;
                Ccd.MODE_INFO[] modes;
                var tbl = Ccd.Query(Ccd.QDC_ALL_PATHS, out paths, out modes);
                if (tbl != null)
                {
                    foreach (var e in tbl)
                    {
                        if (!e.Active || string.IsNullOrEmpty(e.Gdi)) continue;
                        var p = e.MonitorPath ?? "";
                        /* 刚装回来的屏，即时问 CCD 目标名有时还拿不到接口路径（实测绘返回空）。
                           身份键不能因此丢：退回按 GDI 名问 EnumDisplayDevices 补一次。 */
                        if (p.Length == 0) p = MonitorPathOf(e.Gdi);
                        list.Add(new Screen
                        {
                            Device = e.Gdi,
                            Path = p,
                            Attached = true,
                            W = e.W,
                            H = e.H,
                            Hz = e.Hz,
                            ModeOk = e.HasMode
                        });
                    }
                }
            }
            catch (Exception e) { Log.Warn("取路径表失败：" + e.Message); }
            if (list.Count == 0)
            {
                foreach (var s in Capture())
                {
                    if (s.Attached) list.Add(s);
                }
                if (list.Count > 0) Log.Warn("路径表没有可用的活动项（桌面枚举到 " + list.Count + " 块），身份按接口路径补");
            }
            return list;
        }

        /// <summary>
        /// 0.3-47 P0：在现状里按「身份」找快照里的那块屏。
        /// 有接口路径 → 只认路径；旧快照没有路径 → 才按设备名找，且必须排除我方虚拟屏（防凑数）。
        /// </summary>
        internal static Screen FindOn(List<Screen> list, Screen want, Func<Screen, bool> isOursNow)
        {
            if (!string.IsNullOrEmpty(want.Path))
            {
                foreach (var x in list)
                {
                    if (!string.IsNullOrEmpty(x.Path) &&
                        string.Equals(x.Path.Trim(), want.Path.Trim(), StringComparison.OrdinalIgnoreCase))
                        return x;
                }
                /* 0.3-47 容错：整条路径不同、但型号段一致（DISPLAY#XXXX#）时按同一块屏认。
                   换线/重装驱动/显示库重写会把 UID 段换掉，整条路径就变了；这时如果只认全等，
                   好好的恢复会被判成「缺屏」→ 误置人工标记。型号段不同（例如我方 MTT1337）照样判缺。 */
                var wantKey = PathKey(want.Path);
                if (wantKey.Length > 0)
                {
                    foreach (var x in list)
                    {
                        if (PathKey(x.Path) != wantKey) continue;
                        Log.Warn("身份近似匹配：" + want.Device + " 快照路径 " + want.Path + " → 现状 " + x.Device + " " + x.Path
                                 + "（型号段一致，UID 段被系统改过）");
                        return x;
                    }
                }
                return null;
            }
            foreach (var x in list)
            {
                if (!string.Equals(x.Device, want.Device, StringComparison.OrdinalIgnoreCase)) continue;
                if (isOursNow != null && isOursNow(x)) continue;
                return x;
            }
            return null;
        }

        /// <summary>接口路径里的型号段（\\?\DISPLAY#SKG2773#5&amp;...#{guid} → SKG2773）。取不到返回空。</summary>
        internal static string PathKey(string path)
        {
            if (string.IsNullOrEmpty(path)) return "";
            var parts = path.Split('#');
            return parts.Length >= 2 ? parts[1].Trim().ToUpperInvariant() : "";
        }

        /// <summary>这块 GDI 屏背后还有没有显示器记录（真屏被摘下来时记录还在，只有幽灵残留项会没有）。</summary>
        private static bool HasMonitorRecord(string device)
        {
            return MonitorPathOf(device).Length > 0;
        }

        /// <summary>
        /// 0.3-47 P0：某块 GDI 屏的显示器接口路径（\\?\DISPLAY#...#{guid}）。拿不到返回空。
        /// 这是恢复比对的「身份键」：\\.\DISPLAYn 只是位置名，换一块屏接着用同一个名字是常事。
        /// </summary>
        internal static string MonitorPathOf(string device)
        {
            if (string.IsNullOrEmpty(device)) return "";
            try
            {
                const uint EDD_GET_DEVICE_INTERFACE_NAME = 0x00000001;
                const uint ATTACHED_TO_DESKTOP = 0x00000001;
                // 0.3-47 P0b：一个 GDI 屏下面可能同时留着「之前挂过的显示器记录」（刚被摘掉那块
                // 会以 StateFlags 没有 ATTACHED_TO_DESKTOP 的形式排在 index 0），只取 index 0 会把
                // 身份错挂到 ghost 上 → 复核点错屏。逐个找挂着桌面的那条，都没有才退回第一条。
                string fallback = "";
                for (uint i = 0; i < 8; i++)
                {
                    var mon = new DISPLAY_DEVICE { cb = (uint)Marshal.SizeOf(typeof(DISPLAY_DEVICE)) };
                    if (!EnumDisplayDevices(device, i, ref mon, EDD_GET_DEVICE_INTERFACE_NAME)) break;
                    var id = mon.DeviceID ?? "";
                    if (id.Length == 0) continue;
                    if ((mon.StateFlags & ATTACHED_TO_DESKTOP) != 0) return id;
                    if (fallback.Length == 0) fallback = id;
                }
                return fallback;
            }
            catch { return ""; }
        }

        private static bool TryRegistryMode(Screen s)
        {
            var dm = NewDevMode();
            if (!EnumDisplaySettings(s.Device, ENUM_REGISTRY_SETTINGS, ref dm)) return false;
            if (dm.dmPelsWidth == 0 || dm.dmPelsHeight == 0) return false;
            s.W = (int)dm.dmPelsWidth;
            s.H = (int)dm.dmPelsHeight;
            s.Hz = (int)dm.dmDisplayFrequency;
            s.X = dm.dmPositionX;
            s.Y = dm.dmPositionY;
            s.ModeOk = true;
            return true;
        }

        // 0.3-42 格式：头行补 screens_total= / screens_on=，每块屏末尾补 attached= / mode_ok=。
        // 旧格式（7 列）仍然能读：解析端缺列按 attached=1 / mode_ok=1 处理。
        // 0.3-44：头行插 mode=extend|exclusive（顺序定死 at → deviceState → mode → lastEnd），
        // deviceState 仍写「恢复目标」（启用前状态，正常是 disabled），不写 enabled。
        public static string Serialize(List<Screen> screens, string deviceState, string lastEnd)
        {
            return Serialize(screens, deviceState, lastEnd, "extend");
        }

        public static string Serialize(List<Screen> screens, string deviceState, string lastEnd, string mode)
        {
            var sb = new StringBuilder();
            sb.AppendLine("at=" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
            sb.AppendLine("deviceState=" + deviceState);
            sb.AppendLine("mode=" + (string.IsNullOrEmpty(mode) ? "extend" : mode));
            sb.AppendLine("lastEnd=" + lastEnd);
            sb.AppendLine("screens_total=" + screens.Count);
            sb.AppendLine("screens_on=" + screens.Count(s => s.Attached));
            foreach (var s in screens)
            {
                sb.Append("screen=" + s.Device + "|");
                if (s.ModeOk) sb.Append(s.W + "|" + s.H + "|" + s.Hz);
                else sb.Append("||");            // 模式未知：留空
                sb.Append("|" + s.X + "|" + s.Y + "|" + (s.Attached ? (s.Primary ? "primary" : "secondary") : "off"));
                sb.Append("|attached=" + (s.Attached ? 1 : 0));
                sb.Append("|mode_ok=" + (s.ModeOk ? 1 : 0));
                // 0.3-47 P0：身份键（接口路径）随快照落盘。拿不到就留空，读端按「旧快照 / 无身份」处理。
                if (!string.IsNullOrEmpty(s.Path)) sb.Append("|path=" + s.Path);
                sb.AppendLine();
            }
            return sb.ToString();
        }

        public sealed class Data
        {
            public string At, DeviceState, LastEnd;
            /// <summary>0.3-44：extend / exclusive。旧快照没有这一行 → 空，由调用方按「有摘屏=独占残留」判。</summary>
            public string Mode;
            public int ScreensTotal = -1, ScreensOn = -1;
            public List<Screen> Screens = new List<Screen>();
        }

        // 设备名统一成 \\.\DISPLAYn：手工写的快照容易少一根反斜杠，日志里也就跟着写成 \.\DISPLAY9
        public static string NormalizeDevice(string name)
        {
            if (string.IsNullOrEmpty(name)) return name;
            var n = name.Trim();
            if (n.StartsWith(@"\\.\")) return n;
            if (n.StartsWith(@"\.")) return @"\" + n;
            return n;
        }

        public static Data Parse(string text)
        {
            var d = new Data();            foreach (var raw in text.Split('\n'))
            {
                var line = raw.Trim();
                if (line.Length == 0) continue;
                var idx = line.IndexOf('=');
                if (idx <= 0) continue;
                var key = line.Substring(0, idx);
                var val = line.Substring(idx + 1);
                if (key == "at") d.At = val;
                else if (key == "deviceState") d.DeviceState = val;
                else if (key == "mode") d.Mode = val;
                else if (key == "lastEnd") d.LastEnd = val;
                else if (key == "screens_total") { int v; if (int.TryParse(val, out v)) d.ScreensTotal = v; }
                else if (key == "screens_on") { int v; if (int.TryParse(val, out v)) d.ScreensOn = v; }
                else if (key == "screen")
                {
                    var f = val.Split('|');
                    if (f.Length < 6) continue;
                    int w = 0, h = 0, hz = 0, x, y;
                    // 模式可能留空（mode_ok=0 的被摘屏）：三个都解析成功才算模式已知，不抛异常
                    var okW = int.TryParse(f[1], out w);
                    var okH = int.TryParse(f[2], out h);
                    var okHz = int.TryParse(f[3], out hz);
                    var modeOk = okW && okH && okHz;
                    if (!modeOk) { w = 0; h = 0; hz = 0; }
                    if (!int.TryParse(f[4], out x)) x = 0;
                    if (!int.TryParse(f[5], out y)) y = 0;
                    var s = new Screen
                    {
                        Device = NormalizeDevice(f[0]),
                        W = w,
                        H = h,
                        Hz = hz,
                        X = x,
                        Y = y,
                        Primary = f[6] == "primary",
                        Attached = f[6] != "off",
                        ModeOk = modeOk
                    };
                    // 0.3-42 新列：attached= / mode_ok=。旧快照没有这两列 → 保持上面的默认值
                    for (var i = 7; i < f.Length; i++)
                    {
                        if (f[i].StartsWith("attached=")) s.Attached = f[i] != "attached=0";
                        else if (f[i].StartsWith("mode_ok=")) s.ModeOk = f[i] != "mode_ok=0";
                        else if (f[i].StartsWith("path=")) s.Path = f[i].Substring(5).Trim();
                    }
                    d.Screens.Add(s);
                }
            }
            return d;
        }

        /// <summary>
        /// 0.3-44 P1：我方虚拟屏在桌面上的设备名（\\.\DISPLAYn）。
        /// 按 HKLM 记录里的显示器硬件标记（如 MTT1337）反查，不按 ROOT\DISPLAY\000N 序号猜。
        /// 用途：恢复目标=禁用时，这块屏「从桌面消失」是正确结果，不能算少屏、更不能置人工标记。
        /// </summary>
        internal static string OurDisplayName()
        {
            try
            {
                /* 0.3-46 E3：先按「实时枚举到的 monitor 实例」等值匹配（实例做什么变化都以实时为准），
                   匹配不到再用记录里的硬件标记兜底。两个都拿不到才算未识别。 */
                string liveWhy;
                var live = OurMonitor.Resolve(out liveWhy);
                var liveMonitor = live != null ? live.MonitorInstanceId : "";
                var ident = VddIdentity.Read();
                var marker = ident.HardwareMarker;
                if (string.IsNullOrEmpty(marker) && liveMonitor.Length == 0) return "";

                for (var pass = 0; pass < 2; pass++)
                {
                    for (uint i = 0; i < 16; i++)
                    {
                        var dd = new DISPLAY_DEVICE();
                        dd.cb = (uint)Marshal.SizeOf(typeof(DISPLAY_DEVICE));
                        if (!EnumDisplayDevices(null, i, ref dd, 0)) break;
                        var mon = new DISPLAY_DEVICE();
                        mon.cb = (uint)Marshal.SizeOf(typeof(DISPLAY_DEVICE));
                        if (!EnumDisplayDevices(dd.DeviceName, 0, ref mon, 0)) continue;
                        if (mon.DeviceID == null) continue;
                        if (pass == 0 && liveMonitor.Length > 0 &&
                            string.Equals(mon.DeviceID, liveMonitor, StringComparison.OrdinalIgnoreCase))
                            return dd.DeviceName;
                        if (pass == 1 && !string.IsNullOrEmpty(marker) &&
                            mon.DeviceID.IndexOf(marker, StringComparison.OrdinalIgnoreCase) >= 0)
                            return dd.DeviceName;
                    }
                }
            }
            catch (Exception e) { Log.Warn("反查我方虚拟屏失败：" + e.Message); }
            return "";
        }

        /// <summary>
        /// 把「我方虚拟屏此刻叫 \\.\DISPLAYn」记下来。快照格式里没有接口路径，等设备按目标关掉之后
        /// 就再也枚举不到它了，所以只能在设备还亮着的时候记一次；过期（>7 天）就不采信。
        /// </summary>
        internal static void RecordOurDisplay()
        {
            try
            {
                var name = OurDisplayName();
                if (name.Length == 0) return;
                string mon = "";
                try { mon = VddIdentity.Read().MonitorInstanceId ?? ""; } catch { }
                File.WriteAllText(AssistantService.OurDisplayFile,
                    name + "|" + mon + "|" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"), Encoding.UTF8);
                Log.Info("记下我方虚拟屏：" + name + "（恢复目标=禁用时它从桌面消失属正常，不算少屏）");
            }
            catch (Exception e) { Log.Warn("记我方虚拟屏失败：" + e.Message); }
        }

        internal static string RecordedOurDisplay()
        {
            try
            {
                if (!File.Exists(AssistantService.OurDisplayFile)) return "";
                var parts = File.ReadAllText(AssistantService.OurDisplayFile).Trim().Split('|');
                var name = parts.Length > 0 ? parts[0].Trim() : "";
                if (name.Length == 0) return "";
                DateTime at;
                if (parts.Length > 2 && DateTime.TryParse(parts[2], out at) && (DateTime.Now - at).TotalDays > 7)
                {
                    Log.Warn("我方虚拟屏记录已过期（" + parts[2] + "），不采信");
                    return "";
                }
                return name;
            }
            catch { return ""; }
        }

        // 在交互会话里先把被摘掉的屏装回（CCD），再把分辨率/刷新率/位置/主屏套回去。
        // 返回失败项列表（空 = 全部成功）；屏数少于快照一定算失败（不许把少一块屏当成功）。
        // 0.3-46 E2：noAttach=true 只做「现状复核 + 套回已挂着的屏的模式」，不装回任何屏 ——
        // 用于「flag 还在、但已经没有任何客户端在用」的现场：只收设备态+清待办，别在桌面上留一块没人用的扩展屏。
        public static List<string> Replay(Data snapshot, bool noAttach = false)
        {
            var errors = new List<string>();
            var before = snapshot.ScreensOn >= 0 ? snapshot.ScreensOn : snapshot.Screens.Count(s => s.Attached);
            // 0.3-44 P1：恢复目标是「禁用我方虚拟屏」时，快照里它 attached=1（那是会话进行中），
            // 恢复后它不在桌面才是对的。以前把它算进「少屏」→ 回放 exit=2 → 无脑置 needs_manual，
            // 11:19:20 那次就是这么误伤的（物理上其实恢复成功）。
            /* 0.3-47 P0（红线）：身份两套 —— 接口路径（实时，优先）与桌面名（记录兜底）。
               以前只按 \\.\DISPLAYn 比：物理屏被摘掉后我方虚拟屏会接管同一个名字，
               于是「少一块物理屏」被「我方屏凑数」抹平（0.3-46 drill 实测反了红线）。
               接口路径才是身份；名字只是位置，会被别人复用。 */
            var targetDisabled = string.Equals(snapshot.DeviceState, "disabled", StringComparison.OrdinalIgnoreCase);
            var ourPath = "";
            try
            {
                string liveWhy;
                var live = OurMonitor.Resolve(out liveWhy);
                if (live != null) ourPath = live.InterfacePath ?? "";
            }
            catch (Exception e) { Log.Warn("回放：取我方屏接口路径失败 " + e.Message); }
            var ourDev = "";
            if (targetDisabled)
            {
                ourDev = RecordedOurDisplay();                       // 关屏后枚举不到，只能靠「亮着时记的名字」
                if (ourDev.Length == 0) ourDev = OurDisplayName();   // 兜底：万一设备此刻还亮着
                if (ourDev.Length > 0 && !snapshot.Screens.Any(x => string.Equals(x.Device, ourDev, StringComparison.OrdinalIgnoreCase)))
                    ourDev = "";                                     // 快照里本来就没它，不用特判
            }
            if (ourPath.Length > 0 || ourDev.Length > 0)
                Log.Info("恢复目标=disabled：我方虚拟屏 接口路径=" + (ourPath.Length > 0 ? ourPath : "未取到")
                         + " 桌面名=" + (ourDev.Length > 0 ? ourDev : "未识别") + "（不参与「装回/少屏」判定）");
            else
                Log.Warn("恢复目标=disabled：我方虚拟屏两套身份都没拿到（接口路径/桌面名皆空），严格口径复核");

            // 有接口路径就只认路径；没有路径的旧快照才退回桌面名（且必须排除我方屏，防凑数）
            Func<Screen, bool> oursSnap = s =>
                (!string.IsNullOrEmpty(s.Path) && ourPath.Length > 0)
                    ? string.Equals(s.Path.Trim(), ourPath.Trim(), StringComparison.OrdinalIgnoreCase)
                    : (ourDev.Length > 0 && string.Equals(s.Device, ourDev, StringComparison.OrdinalIgnoreCase));
            Func<Screen, bool> oursNow = s =>
                (ourPath.Length > 0 && !string.IsNullOrEmpty(s.Path))
                    ? string.Equals(s.Path.Trim(), ourPath.Trim(), StringComparison.OrdinalIgnoreCase)
                    : (ourDev.Length > 0 && string.Equals(s.Device, ourDev, StringComparison.OrdinalIgnoreCase));

            // 1) 装回屏：这一步必须在这里做 —— 恢复是跑在交互会话里的，session 0 的助手做不了拓扑。
            //    0.3-46 E2：noAttach 时整段跳过（不加屏），其余复核一条都不许放宽。
            int attachRc = 0;
            string attachDetail;
            if (noAttach)
            {
                attachDetail = "skipped(noAttach)";
                Log.Warn("回放：noAttach —— 跳过装回/加屏（本机没有活着的客户端会话）");
            }
            else
            {
                attachRc = Ccd.Attach(snapshot.Screens, out attachDetail);
                if (attachRc != 0) errors.Add("attach rc=" + attachRc + "（" + attachDetail + "）");
            }

            // 2) 只对「身份对得上、现在真的挂着」的屏套模式。身份对不上就一律不套 ——
            //    否则会把快照里那块屏的模式，套到接管了这个名字的别的屏（含我方虚拟屏）上。
            var cdsRc = 0;   // 与 attachRc 分开记账：把 "装回屏失败 rc=0" 这种自相矛盾的日志拆开
            var nowList = LiveNow();
            foreach (var s in snapshot.Screens)
            {
                if (!s.Attached) continue;
                if (oursSnap(s))
                {
                    Log.Warn("回放跳过 " + s.Device + "（我方虚拟屏；恢复目标是 disabled，它不在桌面才是对的）");
                    continue;
                }
                var hit = FindOn(nowList, s, oursNow);
                if (hit == null)
                {
                    Log.Warn("回放跳过 " + s.Device + "（接口路径 " + (string.IsNullOrEmpty(s.Path) ? "未知（旧快照）" : s.Path)
                             + " 不在当前路径表；不套模式，交给逐块复核点名）");
                    continue;
                }
                var dm = NewDevMode();
                dm.dmPelsWidth = (uint)s.W;
                dm.dmPelsHeight = (uint)s.H;
                dm.dmDisplayFrequency = (uint)s.Hz;
                dm.dmPositionX = s.X;
                dm.dmPositionY = s.Y;
                dm.dmFields = DM_PELSWIDTH | DM_PELSHIGHT | DM_DISPLAYFREQUENCY | DM_POSITION;
                uint flags = CDS_UPDATEREGISTRY | CDS_NORESET;
                if (s.Primary) flags |= CDS_SET_PRIMARY;
                var rc = ChangeDisplaySettingsEx(hit.Device, ref dm, IntPtr.Zero, flags, IntPtr.Zero);
                Log.Info("回放 " + hit.Device + " → " + s.W + "x" + s.H + "@" + s.Hz + " @(" + s.X + "," + s.Y + ")"
                         + (s.Primary ? " primary" : "") + " rc=" + rc);
                if (rc != 0) errors.Add(hit.Device + " rc=" + rc);
                if (rc != 0 && cdsRc == 0) cdsRc = (int)rc;
            }
            var apply = ChangeDisplaySettingsEx(null, IntPtr.Zero, IntPtr.Zero, 0, IntPtr.Zero);
            Log.Info("应用显示更改 rc=" + apply);
            if (apply != 0) errors.Add("apply rc=" + apply);

            // 3) 复核：0.3-47 P0 —— 逐块身份比对，两条必须同时成立：
            //    ① 快照里每一块（除我方虚拟屏）都能在当前路径表里按接口路径找到；
            //    ② 剔除我方虚拟屏后的实际屏数 == 快照屏数。
            //    不看总数凑数、不认 \\.\DISPLAYn 复用；任一块找不到就点名「缺=<设备名>（接口路径=…）」。
            var finalNow = LiveNow();
            var expected = snapshot.Screens.Where(s => s.Attached && !oursSnap(s)).ToList();
            var missing = new List<Screen>();
            foreach (var e in expected)
            {
                if (FindOn(finalNow, e, oursNow) == null) missing.Add(e);
            }
            var actualCount = finalNow.Count(x => !oursNow(x));
            var snapPaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var s in snapshot.Screens) if (!string.IsNullOrEmpty(s.Path)) snapPaths.Add(s.Path.Trim());
            var extra = new List<Screen>();
            foreach (var x in finalNow)
            {
                if (oursNow(x)) continue;
                if (!string.IsNullOrEmpty(x.Path))
                {
                    if (!snapPaths.Contains(x.Path.Trim())) extra.Add(x);
                }
                else if (!snapshot.Screens.Any(e => string.Equals(e.Device, x.Device, StringComparison.OrdinalIgnoreCase)))
                {
                    extra.Add(x);
                }
            }
            var wantCount = expected.Count > 0 ? expected.Count : before;
            Func<Screen, string> describe = s => s.Device + "（接口路径="
                + (string.IsNullOrEmpty(s.Path) ? "未知（旧快照按设备名判）" : s.Path) + "）";
            if (missing.Count > 0 || extra.Count > 0 || actualCount != wantCount)
            {
                Log.Error("[VDD] restore: 逐块身份比对未过 attach_rc=" + attachRc + " cds_rc=" + cdsRc
                          + " 快照=" + wantCount + " 实际=" + actualCount + " 桌面=" + finalNow.Count
                          + (missing.Count > 0 ? " 缺=" + string.Join(",", missing.Select(describe).ToArray()) : "")
                          + (extra.Count > 0 ? " 多=" + string.Join(",", extra.Select(describe).ToArray()) : "")
                          + "（身份按接口路径比对；少一块或冒出快照外的屏都算失败：lastEnd 保持 dirty，置人工标记）");
                errors.Add("restore_incomplete before=" + wantCount + " after=" + actualCount);
                if (extra.Count > 0)
                {
                    Log.Error("[VDD] restore: 快照外的屏 " + string.Join(",", extra.Select(describe).ToArray())
                              + "（不是这次会话的桌面组成部分，判 restore_extra）");
                    errors.Add("restore_extra want=" + wantCount + " got=" + finalNow.Count
                               + " extra=" + string.Join(",", extra.Select(x => x.Device).ToArray()));
                }
            }
            else
            {
                Log.Info("复核通过：快照要求 " + wantCount + " 块屏逐块按接口路径对上（实际=" + actualCount
                         + "，桌面=" + finalNow.Count + "，被我方屏占名的不算；attached_off="
                         + snapshot.Screens.Count(s => !s.Attached) + "）");
            }
            return errors;
        }

        // 在交互会话里把某块屏设成指定模式
        public static int SetMode(string device, int w, int h, int hz)
        {
            var dm = NewDevMode();
            dm.dmPelsWidth = (uint)w;
            dm.dmPelsHeight = (uint)h;
            dm.dmDisplayFrequency = (uint)hz;
            dm.dmFields = DM_PELSWIDTH | DM_PELSHIGHT;
            if (hz > 0) dm.dmFields |= DM_DISPLAYFREQUENCY;
            uint flags = CDS_UPDATEREGISTRY;
            var rc = ChangeDisplaySettingsEx(device, ref dm, IntPtr.Zero, flags, IntPtr.Zero);
            Log.Info("set_mode " + device + " → " + w + "x" + h + "@" + hz + " rc=" + rc);
            return rc;
        }

        // 把新出现的屏摆到主屏右侧（扩展，不改主屏、不动物理屏分辨率）
        public static int PlaceRightOfPrimary(string device)
        {
            var screens = Capture();
            var primary = screens.FirstOrDefault(s => s.Primary);
            var me = screens.FirstOrDefault(s => s.Device == device);
            if (primary == null || me == null) return -1;
            var dm = NewDevMode();
            dm.dmPelsWidth = (uint)me.W;
            dm.dmPelsHeight = (uint)me.H;
            dm.dmDisplayFrequency = (uint)me.Hz;
            dm.dmPositionX = primary.X + primary.W;
            dm.dmPositionY = primary.Y;
            dm.dmFields = DM_PELSWIDTH | DM_PELSHIGHT | DM_DISPLAYFREQUENCY | DM_POSITION;
            var rc = ChangeDisplaySettingsEx(device, ref dm, IntPtr.Zero, CDS_UPDATEREGISTRY, IntPtr.Zero);
            Log.Info("扩展摆位 " + device + " → x=" + dm.dmPositionX + " y=" + dm.dmPositionY + " rc=" + rc);
            return rc;
        }
    }

    // Win32 命名管道（SDDL ACL，只放行 SYSTEM 与 Administrators）
    internal sealed class SecurePipe
    {
        private const uint PIPE_ACCESS_DUPLEX = 0x00000003;
        private const uint PIPE_TYPE_BYTE = 0;
        private const uint PIPE_READMODE_BYTE = 0;
        private const uint PIPE_WAIT = 0;
        private const uint PIPE_UNLIMITED_INSTANCES = 255;

        [StructLayout(LayoutKind.Sequential)]
        private struct SECURITY_ATTRIBUTES
        {
            public int nLength;
            public IntPtr lpSecurityDescriptor;
            public int bInheritHandle;
        }

        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool ConvertStringSecurityDescriptorToSecurityDescriptor(string sddl,
            uint revision, out IntPtr sd, out uint size);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr CreateNamedPipe(string name, uint openMode, uint pipeMode,
            uint maxInstances, uint outSize, uint inSize, uint timeout, ref SECURITY_ATTRIBUTES sa);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool ConnectNamedPipe(IntPtr handle, IntPtr overlapped);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool DisconnectNamedPipe(IntPtr handle);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool ReadFile(IntPtr handle, byte[] buffer, uint toRead, out uint read, IntPtr overlapped);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool WriteFile(IntPtr handle, byte[] buffer, uint toWrite, out uint written, IntPtr overlapped);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr handle);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool FlushFileBuffers(IntPtr handle);

        private const string Sddl = "D:(A;;FA;;;SY)(A;;FA;;;BA)";

        public static IntPtr Create(string pipeName)
        {
            IntPtr sd;
            uint sdSize;
            if (!ConvertStringSecurityDescriptorToSecurityDescriptor(Sddl, 1, out sd, out sdSize))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "SDDL 转安全描述符失败");
            var sa = new SECURITY_ATTRIBUTES { nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES)), lpSecurityDescriptor = sd, bInheritHandle = 0 };
            var handle = CreateNamedPipe(@"\\.\pipe\" + pipeName, PIPE_ACCESS_DUPLEX,
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT, PIPE_UNLIMITED_INSTANCES, 65536, 65536, 0, ref sa);
            if (handle == IntPtr.Zero || handle == new IntPtr(-1))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "创建命名管道失败");
            return handle;
        }

        public static string ServeOnce(IntPtr handle)
        {
            if (!ConnectNamedPipe(handle, IntPtr.Zero))
            {
                var err = Marshal.GetLastWin32Error();
                if (err != 535) throw new Win32Exception(err, "等待管道连接失败");
            }
            var buffer = new byte[65536];
            uint read;
            if (!ReadFile(handle, buffer, (uint)buffer.Length, out read, IntPtr.Zero))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "读管道失败");
            var request = Encoding.UTF8.GetString(buffer, 0, (int)read).Trim();
            var reply = Dispatcher.Handle(request);
            var bytes = Encoding.UTF8.GetBytes(reply);
            uint written;
            WriteFile(handle, bytes, (uint)bytes.Length, out written, IntPtr.Zero);
            FlushFileBuffers(handle);
            DisconnectNamedPipe(handle);
            return reply;
        }

        public static void Close(IntPtr handle) { CloseHandle(handle); }
    }

    internal static class Dispatcher
    {
        public static string Handle(string request)
        {
            var token = File.Exists(AssistantService.TokenFile)
                ? File.ReadAllText(AssistantService.TokenFile, Encoding.UTF8).Trim() : "";
            var fields = request.Split('|');
            if (fields.Length < 2 || fields[1] != token)
            {
                Log.Error("请求被拒绝：令牌不符（cmd=" + fields[0] + "）");
                return "ERR|token";
            }
            var cmd = fields[0];
            /* 0.6.3-C1.6：外部安装的虚拟显示器明确不支持 —— 令牌校验之后、任何动作之前先拦。
               这里在 Target.Resolve、EnsureEnabled、EnsureDisabled、CM_Enable_DevNode、CM_Disable_DevNode、
               pnputil、注册表写入之前 return；除纯查询 check_session 外，所有命令一律拒绝（含 status、
               get_snapshot、prepare、enable_our_vdd、disable_our_vdd、set_topology、restore、修复入口）。 */
            if (cmd != "check_session")
            {
                var extIdent = VddIdentity.Read();
                if (extIdent.ExternalOnly)
                {
                    Log.Error(extIdent.ExternalLogHead() + "，拒绝动作 " + cmd);
                    /* host 启动自检靠 get_snapshot 的应答判定三种状态（vdd_extend.cpp probe_snapshot_once）：
                       ERR|no snapshot = 助手在线但从未写过快照。外部安装时我们永远不写快照，必须按这个语义回答，
                       否则 host 会走「读快照失败→宿主兜底」并置不可开会话，连普通桌面串流都被 503 拦住。
                       仍然是拒绝动作、不读也不写任何快照，日志按统一格式记「拒绝动作 get_snapshot」。 */
                    if (cmd == "get_snapshot") return "ERR|no snapshot|external_not_supported";
                    return "ERR|external_not_supported";
                }
            }
            // 0.3-42：这四条不针对「我方设备」，在 Target.Resolve 之前就处理掉
            // （会话资格判断在没有设备记录时也必须能给答案）。
            if (cmd == "check_session") return AssistantService.CheckSession();
            // arm / confirm 的参数本身是 a|b 形式，管道也是 | 分隔 —— 必须把第 3 段之后的全部拼回去，
            // 否则 "30|40" 只到 "30"（首轮实测 arm 30|40 被解析成看门狗 30 / 硬上限 600 就是这么来的）。
            if (cmd == "arm") return AssistantService.Arm(string.Join("|", fields.Skip(2)));
            if (cmd == "confirm") return AssistantService.Confirm(string.Join("|", fields.Skip(2)));
            if (cmd == "heartbeat") return AssistantService.Heartbeat();
            if (cmd == "disarm") return AssistantService.Disarm();
            // 0.3-42 返工：交互会话装回失败时置人工标记（服务以 SYSTEM 写，交互会话没有目录权限保证）
            if (cmd == "needs_manual") return AssistantService.SetNeedsManual(string.Join("|", fields.Skip(2)));
            // 0.3-44：这三条也不针对「我方设备」，必须在 Target.Resolve 之前处理 ——
            // 开机自检写原拓扑摘要/待回放待办时，设备可能正处在 1167 断开态，Resolve 会直接失败。
            if (cmd == "topology") return AssistantService.SaveTopology(string.Join("|", fields.Skip(2)));
            if (cmd == "pending_replay") return AssistantService.SetPendingReplay(string.Join("|", fields.Skip(2)));
            if (cmd == "clear_pending_replay") return AssistantService.ClearPendingReplay();
            string why;
            var target = Target.Resolve(out why);
            if (target == null)
            {
                Log.Error("拒绝动作 " + cmd + "：" + why + "（不会操作任何非我方设备）");
                // 记录在案但设备实际已经不在场（断开态/被移除）：启用类命令仍要把三条链路真跑一遍，
                // 拿到每一步的真实返回码，再如实报「断开状态，请跑安装器修复」——绝不当成功，也绝不静默。
                if (cmd == "enable_our_vdd" || (cmd == "set_topology" && fields.Length >= 3 && fields[2] == "extend"))
                {
                    var recIdent = VddIdentity.Read();
                    // 0.6.3-C1.6：外部安装的记录绝不允许拿 DeviceInstanceId 去跑 EnsureEnabled，直接返回
                    if (recIdent.ExternalOnly)
                    {
                        Log.Error(recIdent.ExternalLogHead() + "，拒绝动作 " + cmd);
                        return "ERR|external_not_supported";
                    }
                    var recorded = recIdent.DeviceInstanceIdFromRecord;
                    if (!string.IsNullOrEmpty(recorded))
                    {
                        string log;
                        var ok = PnP.EnsureEnabled(recorded, out log);
                        Log.Error("启用链路按记录实例 " + recorded + " 跑完: " + (ok ? "意外成功（但归属仍不明，不当成功）" : "全失败") + "；" + log);
                        if (!ok)
                        {
                            return "ERR|device_disconnected|" + PnP.PhantomUnrecoverable + "（" + log + "）";
                        }
                    }
                }
                return "ERR|" + why;
            }

            switch (cmd)
            {
                case "status":
                    {
                        var ident = VddIdentity.Read();
                        var st = DevNode.Of(target.InstanceId);
                        string connLine;
                        var disc = PnP.IsDisconnected(target.InstanceId, out connLine);
                        /* 0.3-46 E3：displayId/monitor 以实时枚举为准，记录路径只在实时拿不到时兜底，
                           但两条都下发（host 两条都比对），并写明来源，别让调用方猜。 */
                        string liveWhy;
                        var live = OurMonitor.Resolve(out liveWhy);
                        var monLive = live != null ? live.MonitorInstanceId : ident.MonitorInstanceId;
                        var dispLive = live != null ? live.InterfacePath : ident.MonitorDeviceInterfacePath();
                        var dispFrom = live != null ? "live" : "record";
                        return "OK|device=" + target.InstanceId + " hardware=" + target.HardwareIds
                               + " state=" + (DevNode.Started(st) ? "enabled" : (DevNode.Disabled(st) ? "disabled" : "disconnected"))
                               + " setupapiPresent=" + (st.Present ? "yes" : "no")
                               + " pnputilStatus=" + connLine + (disc ? "(1167)" : "")
                               + " problem=" + (st.Problem == uint.MaxValue ? "unreadable" : st.Problem.ToString())
                               + " monitor=" + monLive
                               + " displayId=" + dispLive
                               + " hasSnapshot=" + File.Exists(AssistantService.SnapshotFile)
                               + " displayIdRecord=" + ident.MonitorDeviceInterfacePath()
                               + " displayIdFrom=" + dispFrom;
                    }
                case "snapshot":
                    {
                        // 快照必须来自交互会话（session 0 里 EnumDisplayDevices 返回 0 块屏）
                        Directory.CreateDirectory(AssistantService.RootDir);
                        var payload = fields.Length >= 3 ? Encoding.UTF8.GetString(Convert.FromBase64String(fields[2])) : "";
                        if (payload.Length == 0)
                        {
                            Log.Error("snapshot 缺交互会话数据；服务在 session 0 采集不可用，拒绝写空快照");
                            return "ERR|snapshot requires interactive session payload";
                        }
                        // 演练模式：lastEnd 保持原值，不许把真实状态改成 dirty（V4 要求无副作用）
                        if (AssistantService.Dryrun)
                        {
                            var old = AssistantService.ReadLastEnd();
                            payload = System.Text.RegularExpressions.Regex.Replace(payload, @"(?m)^lastEnd=.*$", "lastEnd=" + old);
                            Log.Info("[VDD] 演练模式：快照落盘但 lastEnd 保持原值 " + old + "，不改任何真实状态");
                        }
                        File.WriteAllText(AssistantService.SnapshotFile, payload, Encoding.UTF8);
                        Log.Info("会话前快照已落盘（来源=交互会话，设备当前 " + (target.Disabled ? "disabled" : "enabled") + "）");
                        return "OK|snapshot saved";
                    }
                case "get_snapshot":
                    {
                        if (!File.Exists(AssistantService.SnapshotFile)) return "ERR|no snapshot";
                        return "OK|" + Convert.ToBase64String(Encoding.UTF8.GetBytes(File.ReadAllText(AssistantService.SnapshotFile, Encoding.UTF8)));
                    }
                case "enable_our_vdd":
                    {
                        var now = DevNode.Of(target.InstanceId);
                        if (DevNode.Started(now))
                        {
                            Log.Info("enable_our_vdd：本来就是启用状态，幂等返回");
                            return "OK|already enabled " + target.InstanceId;
                        }
                        if (File.Exists(AssistantService.SnapshotFile)) AssistantService.MarkDirty();
                        else Log.Warn("enable 前没有会话前快照（调用方未先发 snapshot）");
                        string log;
                        if (!PnP.EnsureEnabled(target.InstanceId, out log))
                        {
                            Log.Error("enable_our_vdd 失败（pnputil / CM_Enable / 父节点重扫 全失败）: " + log);
                            return "ERR|device_disconnected|" + PnP.PhantomUnrecoverable + "（" + log + "）";
                        }
                        Log.Info("enable_our_vdd 完成: " + log);
                        return "OK|enabled " + target.InstanceId + " ；" + log;
                    }
                case "disable_our_vdd":
                    {
                        if (DevNode.Disabled(DevNode.Of(target.InstanceId)))
                        {
                            Log.Info("disable_our_vdd：本来就是禁用状态，幂等返回");
                            return "OK|already disabled " + target.InstanceId;
                        }
                        string log;
                        if (!PnP.EnsureDisabled(target.InstanceId, out log))
                        {
                            Log.Error("disable_our_vdd 失败（pnputil 两次都没生效）: " + log);
                            return "ERR|pnputil:" + log;
                        }
                        Log.Info("disable_our_vdd 完成: " + log);
                        return "OK|disabled " + target.InstanceId;
                    }
                case "set_topology":
                    {
                        var how = fields.Length >= 3 ? fields[2] : "";
                        if (how == "only")
                        {
                            // 0.3-42 T03.2：先过资格闸门，再说「本卡不实现」。
                            // 两条错误必须可区分：no_interactive_session ≠ unsupported。
                            var probe = AssistantService.CheckSession();
                            if (!probe.StartsWith("OK|"))
                            {
                                Log.Error("set_topology(only) 独占资格闸门未过：" + probe);
                                return probe;
                            }
                            Log.Error("set_topology(only) 资格已过（" + probe + "），但本卡不实现，返回 unsupported");
                            return "ERR|unsupported: 独占模式未在本卡开工";
                        }
                        if (how == "extend")
                        {
                            // 设备侧的扩展语义 = 确保我方 VDD 启用；具体摆位由交互会话执行（PlaceRightOfPrimary）
                            if (!DevNode.Started(DevNode.Of(target.InstanceId)))
                            {
                                string log;
                                if (!PnP.EnsureEnabled(target.InstanceId, out log))
                                {
                                    Log.Error("set_topology(extend) 启用失败: " + log);
                                    return "ERR|device_disconnected|" + PnP.PhantomUnrecoverable + "（" + log + "）";
                                }
                                Log.Info("set_topology(extend) 启用完成: " + log);
                            }
                            return "OK|extend ready " + target.InstanceId;
                        }
                        if (how == "restore")
                        {
                            return "OK|topology restore 由交互会话按快照回放";
                        }
                        return "ERR|set_topology 未知参数: " + how;
                    }
                case "restore":
                    {
                        /* 0.3-47 P1 B：会话进行中就拒，连设备态都不碰 —— 这条是给人工/遗留入口用的，
                           host 的正常恢复走 disable_our_vdd，不经过这里。 */
                        if (AssistantService.HostArmed())
                        {
                            Log.Warn("[VDD] restore 被拒：host 仍 armed（会话进行中），reason=session_active；未做设备态恢复");
                            return "ERR|session_active";
                        }
                        if (AssistantService.Dryrun)
                        {
                            Log.Warn("[VDD] 演练模式：restore 不调 SetDisplayConfig/ChangeDisplaySettingsEx，不改 lastEnd，不清人工标记");
                            return "OK|dryrun restore skipped";
                        }
                        // 只做设备启用态恢复（session 0 能做的事）；分辨率/位置/主屏回放必须由交互会话执行
                        string why2;
                        if (!AssistantService.RestoreDeviceState(out why2))
                        {
                            Log.Error("设备态恢复失败: " + why2);
                            return "ERR|" + why2;
                        }
                        Log.Info("设备态已按快照恢复；分辨率/位置/主屏待交互会话回放");
                        return "OK|device state restored; display replay pending";
                    }
                case "mark_restored":
                    {
                        if (AssistantService.Dryrun)
                        {
                            Log.Warn("[VDD] 演练模式：回放复核通过也不标 clean（lastEnd 保持原值）");
                            return "OK|dryrun no clean";
                        }
                        AssistantService.MarkClean();
                        Log.Info("交互会话已完成显示回放，快照标记 clean");
                        return "OK|clean";
                    }
                default:
                    return "ERR|unknown command";
            }
        }
    }

    internal sealed class AssistantService : ServiceBase
    {
        public const string ServiceName = "SMLVddAssistant";
        public const string PipeName = "SunMoonLink.VddAssistant";
        public static readonly string RootDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "SunMoonLink", "VddAssistant");
        public static readonly string SnapshotFile = Path.Combine(RootDir, "session-snapshot.txt");
        public static readonly string LogFile = Path.Combine(RootDir, "assistant.log");
        /// <summary>「我方虚拟屏此刻叫 \\.\DISPLAYn」的记录（关屏后枚举不到，只能提前记）。</summary>
        public static readonly string OurDisplayFile = Path.Combine(RootDir, "our-display.txt");
        public static readonly string TokenFile = Path.Combine(RootDir, "pipe.token");

        private IntPtr _pipe = IntPtr.Zero;
        private System.Threading.Thread _worker;

        protected override void OnStart(string[] args)
        {
            Log.Init(LogFile);
            Log.Info("服务启动：LocalSystem，仅本地命名管道 " + PipeName + "，不监听外部端口，ACL=SYSTEM+Administrators");
            /* 0.3-45 修 B：开机自检的权威收到 host 一家。
               以前这里先跑 SelfCheck()，等于助手上电就先把设备态按快照改了一遍，host 再按 dirty 跑
               restore 时两边口径打架（C 机现场）；而且自检失败会 Environment.Exit(2)，把管道一起带走，
               host 连兜底的机会都没有。现在开机只做三件事：起日志、起管道、起两个后台循环。
               设备态/拓扑一律交给 host 的 startup_recover；助手只在 LoginWatchLoop 里补跑 pending-replay。 */
            Log.Info("[VDD] 启动自检：交给 host 执行（助手开机不再做设备态恢复，只保留 pending-replay 补跑）");
            /* 0.6.3-C1.6：外部安装记录视为「本机没有我方虚拟显示器」，自检走跳过路径，服务照常启动 */
            var startIdent = VddIdentity.Read();
            if (startIdent.ExternalOnly)
                Log.Info(startIdent.ExternalLogHead() + "：本机没有我方虚拟显示器，启动自检跳过，服务正常启动");
            _pipe = SecurePipe.Create(PipeName);
            _worker = new System.Threading.Thread(PipeLoop) { IsBackground = true };
            _worker.Start();
            // 0.3-42 T04.2：助手侧硬上限线程，必须独立于 host —— host 被 kill / 崩 / 服务被停也要生效
            var deadline = new System.Threading.Thread(DeadlineLoop) { IsBackground = true };
            deadline.Start();
            Log.Info("硬上限线程已起：默认 " + DefaultDeadlineSec + "s，心跳窗口 120s（主机死了由它们兜底）");
            // 0.3-44 P2：待回放待办线程 —— 开机黑屏时拓扑做不了，等有人登录再补跑一次 replay
            var pending = new System.Threading.Thread(LoginWatchLoop) { IsBackground = true };
            pending.Start();
            Log.Info("待回放线程已起：有 pending-replay.flag 且出现活动交互会话时补跑 --in-session replay（30s 一轮）");
        }

        // ---------- 0.3-42 T03：独占资格闸门 ----------
        private const int WTSUserName = 5;
        private const int WTSConnectState = 8;
        private const int WTSActive = 0;
        private const int SecurityImpersonation = 2;
        private const int TokenPrimary = 1;
        private const uint TOKEN_ALL_ACCESS = 0xF01FF;
        private const uint CREATE_NO_WINDOW = 0x08000000;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct STARTUPINFO
        {
            public int cb;
            public string lpReserved, lpDesktop, lpTitle;
            public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
            public short wShowWindow, cbReserved2;
            public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct PROCESS_INFORMATION
        {
            public IntPtr hProcess, hThread;
            public int dwProcessId, dwThreadId;
        }

        [DllImport("kernel32.dll")] private static extern uint WTSGetActiveConsoleSessionId();
        [DllImport("wtsapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool WTSQuerySessionInformationW(IntPtr server, uint session, int infoClass, out IntPtr buffer, out uint bytes);
        [DllImport("wtsapi32.dll", SetLastError = true)] private static extern bool WTSQueryUserToken(uint session, out IntPtr token);
        [DllImport("wtsapi32.dll")] private static extern void WTSFreeMemory(IntPtr p);
        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool DuplicateTokenEx(IntPtr existing, uint access, IntPtr attrs, int level, int type, out IntPtr primary);
        [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool CreateProcessAsUserW(IntPtr token, string app, string cmdline, IntPtr pa, IntPtr ta,
            bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
        [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr h);
        [DllImport("kernel32.dll")] private static extern bool GetExitCodeProcess(IntPtr proc, out uint code);
        [DllImport("kernel32.dll")] private static extern uint WaitForSingleObject(IntPtr handle, uint ms);

        private static string QuerySessionString(uint session, int infoClass)
        {
            IntPtr buf; uint bytes;
            if (!WTSQuerySessionInformationW(IntPtr.Zero, session, infoClass, out buf, out bytes)) return "";
            try { return Marshal.PtrToStringUni(buf) ?? ""; } finally { WTSFreeMemory(buf); }
        }

        private static int QuerySessionInt(uint session, int infoClass)
        {
            IntPtr buf; uint bytes;
            if (!WTSQuerySessionInformationW(IntPtr.Zero, session, infoClass, out buf, out bytes)) return -1;
            try { return Marshal.ReadInt32(buf); } finally { WTSFreeMemory(buf); }
        }

        /// <summary>
        /// 在指定交互会话里以该会话用户身份跑一段本程序的子命令。
        /// 服务在 session 0，显示 API 与 RegisterHotKey 在 session 0 全都不作数，只能这么进会话。
        /// </summary>
        private static bool RunInSession(uint session, string arguments, bool wait, out int exitCode, out string why)
        {
            exitCode = -1;
            why = "";
            IntPtr token = IntPtr.Zero, primary = IntPtr.Zero;
            if (!WTSQueryUserToken(session, out token))
            {
                why = "token_denied(WTSQueryUserToken=" + Marshal.GetLastWin32Error() + ")";
                return false;
            }
            try
            {
                if (!DuplicateTokenEx(token, TOKEN_ALL_ACCESS, IntPtr.Zero, SecurityImpersonation, TokenPrimary, out primary))
                {
                    why = "token_denied(DuplicateTokenEx=" + Marshal.GetLastWin32Error() + ")";
                    return false;
                }
                var exe = Path.GetFullPath(Environment.GetCommandLineArgs()[0]);
                var si = new STARTUPINFO { cb = Marshal.SizeOf(typeof(STARTUPINFO)), lpDesktop = @"winsta0\default" };
                PROCESS_INFORMATION pi;
                var cmdline = "\"" + exe + "\" " + arguments;
                if (!CreateProcessAsUserW(primary, exe, cmdline, IntPtr.Zero, IntPtr.Zero, false, CREATE_NO_WINDOW,
                                          IntPtr.Zero, Path.GetDirectoryName(exe), ref si, out pi))
                {
                    why = "CreateProcessAsUser 失败(" + Marshal.GetLastWin32Error() + ")";
                    return false;
                }
                CloseHandle(pi.hThread);
                if (wait)
                {
                    WaitForSingleObject(pi.hProcess, 15000);
                    uint code;
                    if (GetExitCodeProcess(pi.hProcess, out code)) exitCode = (int)code;
                }
                CloseHandle(pi.hProcess);
                return true;
            }
            finally
            {
                if (primary != IntPtr.Zero) CloseHandle(primary);
                if (token != IntPtr.Zero) CloseHandle(token);
            }
        }

        /// <summary>四条判据全过才算「有活动交互桌面」。最后一条是实测判据：能进会话枚举到 ≥1 块屏。</summary>
        public static string CheckSession()
        {
            var sid = WTSGetActiveConsoleSessionId();
            if (sid == 0xFFFFFFFF)
            {
                Log.Error("check_session：没有活动 console 会话");
                return "ERR|no_interactive_session|session_desktop_empty";
            }
            var user = QuerySessionString(sid, WTSUserName);
            if (string.IsNullOrWhiteSpace(user))
            {
                Log.Error("check_session：session " + sid + " 没有登录用户");
                return "ERR|no_interactive_session|no_user_token";
            }
            var state = QuerySessionInt(sid, WTSConnectState);
            if (state != WTSActive)
            {
                Log.Error("check_session：session " + sid + " WTSConnectState=" + state + "（非 WTSActive）");
                return "ERR|no_interactive_session|session_desktop_empty";
            }
            var outFile = Path.Combine(RootDir, "probe.txt");
            try { if (File.Exists(outFile)) File.Delete(outFile); } catch { }
            int ec; string why;
            if (!RunInSession(sid, "--in-session probe \"" + outFile + "\"", true, out ec, out why))
            {
                Log.Error("check_session：进会话跑 probe 起不来（" + why + "）");
                return "ERR|no_interactive_session|token_denied";
            }
            var text = File.Exists(outFile) ? File.ReadAllText(outFile, Encoding.UTF8).Trim() : "";
            if (!text.StartsWith("OK|"))
            {
                Log.Error("check_session：probe 结果=" + (text.Length == 0 ? "（无输出）" : text));
                return "ERR|no_interactive_session|session_desktop_empty";
            }
            Log.Info("check_session：session=" + sid + " user=" + user + " state=active " + text);
            return "OK|session=" + sid + " user=" + user + " state=active " + text;
        }

        // ---------- 0.3-42 T04.2：助手侧硬上限 + 心跳 ----------
        public const int DefaultDeadlineSec = 600;
        private static volatile bool _armed;
        private static DateTime _deadlineUtc;
        private static DateTime _lastBeatUtc;
        private static int _deadlineSec = DefaultDeadlineSec;
        private static readonly object _armLock = new object();

        /// <summary>0.3-42 返工：演练模式（arm 带 dryrun）。演练下助手一律不动真实显示拓扑、不写 clean、不改 lastEnd。</summary>
        private static volatile bool _dryrun;
        internal static bool Dryrun { get { return _dryrun; } }

        internal static string ReadLastEnd()
        {
            try
            {
                if (!File.Exists(SnapshotFile)) return "dirty";
                var m = System.Text.RegularExpressions.Regex.Match(File.ReadAllText(SnapshotFile, Encoding.UTF8), @"(?m)^lastEnd=([^\r\n]+)");
                return m.Success ? m.Groups[1].Value : "dirty";
            }
            catch { return "dirty"; }
        }

        /// <summary>置人工标记 vdd_needs_manual=1（不清标记，也不动 lastEnd）。</summary>
        public static string SetNeedsManual(string reason)
        {
            try
            {
                Directory.CreateDirectory(RootDir);
                File.WriteAllText(Path.Combine(RootDir, "needs-manual.txt"),
                    "set_at=" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "\nreason=" + reason + "\n", Encoding.UTF8);
                Log.Error("[VDD] manual flag set: reason=" + reason + "（vdd_needs_manual=1，lastEnd 保持 dirty）");
                return "OK|needs_manual set";
            }
            catch (Exception e)
            {
                Log.Error("写人工标记失败：" + e.Message);
                return "ERR|" + e.Message;
            }
        }

        private static string GuardOkFile { get { return Path.Combine(RootDir, "hotkey-guard.ok"); } }
        private static string GuardStopFile { get { return Path.Combine(RootDir, "hotkey-guard.stop"); } }
        /// <summary>0.3-42c F：热键按下后由交互会话写这个标记，host 的看门狗线程看见就跑完整恢复。</summary>
        internal static string HotkeyFiredFile { get { return Path.Combine(RootDir, "hotkey.fired"); } }
        /// <summary>给 --in-session hotkey-guard 用的两个握手文件路径。</summary>
        internal static string GuardOkFilePath { get { return GuardOkFile; } }
        internal static string GuardStopFilePath { get { return GuardStopFile; } }

        /// <summary>
        /// 0.3-44 P1：回执文件里带上守门进程 PID（格式 pid|时间），服务才能判断「写回执的那个实例是否还活着」。
        /// 旧格式（纯时间戳）解析失败 → 当过期，重生一个。
        /// </summary>
        private static int GuardAlivePid()
        {
            try
            {
                if (!File.Exists(GuardOkFile)) return 0;
                var first = File.ReadAllText(GuardOkFile).Trim().Split('|')[0].Trim();
                int pid;
                if (!int.TryParse(first, out pid) || pid <= 0) return 0;
                var p = System.Diagnostics.Process.GetProcessById(pid);
                if (p == null || p.HasExited) return 0;
                if (!string.Equals(p.ProcessName, "VddAssistant", StringComparison.OrdinalIgnoreCase)) return 0;
                return pid;
            }
            catch { return 0; }
        }

        /// <summary>起交互会话里的热键守门进程（session 0 里 RegisterHotKey 收不到桌面按键，这条实测过）。</summary>
        private static bool StartHotkeyGuard()
        {
            try
            {
                // 0.3-44 P1 修：先看有没有「已经在跑」的守门实例（自查/重连会连着打多次 arm）。
                // 以前每次都新起一个 → 新实例 RegisterHotKey 撞 1409（已被注册）→ 3s 等不到回执 → 假报 unavailable，
                // 而 Start 又先把 ok 文件删了，把活着的那个也一起判死。2026-12-20 12:37:26~43 连续 5 次就是这么来的。
                if (File.Exists(GuardStopFile)) File.Delete(GuardStopFile);
                var alive = GuardAlivePid();
                if (alive > 0)
                {
                    Log.Info("hotkey_guard=ok（复用已在跑的守门进程 pid=" + alive + "，不重复注册）");
                    return true;
                }
                if (File.Exists(GuardOkFile)) File.Delete(GuardOkFile);
                var sid = WTSGetActiveConsoleSessionId();
                if (sid == 0xFFFFFFFF) { Log.Warn("hotkey_guard=unavailable：没有活动 console 会话"); return false; }
                int ec; string why;
                if (!RunInSession(sid, "--in-session hotkey-guard", false, out ec, out why))
                {
                    Log.Warn("hotkey_guard=unavailable：" + why);
                    return false;
                }
                // 5s（原 3s）：CreateProcessAsUser + .NET 起进程本身要几百毫秒，机器忙时 3s 不够
                for (var i = 0; i < 50; i++)
                {
                    if (GuardAlivePid() > 0)
                    {
                        Log.Info("hotkey_guard=ok（Ctrl+Alt+Shift+F 已注册在交互会话 pid=" + GuardAlivePid() + "）");
                        return true;
                    }
                    System.Threading.Thread.Sleep(100);
                }
                Log.Warn("hotkey_guard=unavailable：5s 内没等到注册成功回执");
                return false;
            }
            catch (Exception e)
            {
                Log.Warn("hotkey_guard=unavailable：" + e.Message);
                return false;
            }
        }

        private static void StopHotkeyGuard()
        {
            try
            {
                File.WriteAllText(GuardStopFile, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"), Encoding.UTF8);
                // 等守门进程自己退（它 200ms 轮询一次停止标记），退干净再清回执，别留下「ok 在、进程没了」的假状态
                for (var i = 0; i < 10; i++)
                {
                    if (GuardAlivePid() == 0) break;
                    System.Threading.Thread.Sleep(100);
                }
                if (GuardAlivePid() == 0 && File.Exists(GuardOkFile)) File.Delete(GuardOkFile);
            }
            catch (Exception e) { Log.Warn("写 hotkey-guard 停止标记失败：" + e.Message); }
        }

        public static string Arm(string spec)
        {
            var parts = spec.Split('|');
            int timeout = 90, deadline = DefaultDeadlineSec;
            if (parts.Length >= 1) int.TryParse(parts[0], out timeout);
            if (parts.Length >= 2) int.TryParse(parts[1], out deadline);
            var dryrun = spec.IndexOf("dryrun", StringComparison.OrdinalIgnoreCase) >= 0;
            if (timeout < 30) timeout = 30;
            if (deadline < 30) deadline = 30;
            if (deadline <= timeout)
            {
                Log.Error("arm 被拒：deadline=" + deadline + "s 不大于看门狗 " + timeout + "s（助手会先于看门狗恢复）");
                return "ERR|deadline_not_greater_than_watchdog";
            }
            lock (_armLock)
            {
                _deadlineSec = deadline;
                _armed = true;
                _lastBeatUtc = DateTime.UtcNow;
                _deadlineUtc = DateTime.UtcNow.AddSeconds(deadline);
                _dryrun = dryrun;
            }
            var guard = StartHotkeyGuard();
            Log.Warn((dryrun ? "[VDD] 演练模式：" : "") + "arm：看门狗 " + timeout + "s、硬上限 " + deadline + "s，hotkey_guard=" + (guard ? "ok" : "unavailable"));
            return "OK|armed deadline=" + deadline + "s hotkey_guard=" + (guard ? "ok" : "unavailable") + " dryrun=" + (dryrun ? 1 : 0);
        }

        public static string Confirm(string spec)
        {
            var parts = spec.Split('|');
            var session = parts.Length >= 1 ? parts[0] : "?";
            var at = parts.Length >= 2 ? parts[1] : "?";
            lock (_armLock)
            {
                if (!_armed) return "ERR|not_armed";
                _lastBeatUtc = DateTime.UtcNow;
                _deadlineUtc = DateTime.UtcNow.AddSeconds(_deadlineSec);
            }
            Log.Info("confirm：会话 " + session + " 首帧 " + at + "，硬上限续到 " + _deadlineSec + "s");
            return "OK|confirmed";
        }

        public static string Heartbeat()
        {
            lock (_armLock)
            {
                if (!_armed) return "OK|idle";
                _lastBeatUtc = DateTime.UtcNow;
                _deadlineUtc = DateTime.UtcNow.AddSeconds(_deadlineSec);
            }
            return "OK|beat";
        }

        /// <summary>
        /// 0.3-42c：host 已经自己把会话收尾了（restore 复核全过）→ 把助手的硬上限放掉。
        /// 不放的话，会话结束后 600s 助手还会照 deadline 自己恢复一遍，日志里凭空多一段。
        /// </summary>
        public static string Disarm()
        {
            lock (_armLock)
            {
                _armed = false;
                _dryrun = false;
            }
            StopHotkeyGuard();
            Log.Info("[VDD] disarm：host 已收尾，助手硬上限与热键守门一起停");
            return "OK|disarmed";
        }

        private static void DeadlineLoop()
        {
            while (true)
            {
                System.Threading.Thread.Sleep(1000);
                if (!_armed) continue;
                DateTime deadline, lastBeat;
                int sec;
                lock (_armLock) { deadline = _deadlineUtc; lastBeat = _lastBeatUtc; sec = _deadlineSec; }
                var now = DateTime.UtcNow;
                // 心跳窗口 120s：host 死了（被 kill / 崩 / 服务停）第一道感知
                if ((now - lastBeat).TotalSeconds >= 120)
                {
                    Log.Error("[VDD] assistant heartbeat: 120s 未收到 host 心跳，自行恢复"
                              + (_dryrun ? "（演练模式：抑制真实恢复）" : ""));
                    SelfRestore("heartbeat");
                    continue;
                }
                if (now >= deadline)
                {
                    Log.Error("[VDD] assistant deadline: " + sec + "s 到期，自行恢复"
                              + (_dryrun ? "（演练模式：抑制真实恢复）" : ""));
                    SelfRestore("deadline");
                }
            }
        }

        /// <summary>助手自己收尾：设备态自己收，显示回放（含装回屏）丢进交互会话跑（session 0 做不了拓扑）。</summary>
        private static void SelfRestore(string why)
        {
            _armed = false;
            StopHotkeyGuard();
            var selfIdent = VddIdentity.Read();
            if (selfIdent.ExternalOnly)
            {
                Log.Warn(selfIdent.ExternalLogHead() + "，跳过自行恢复");
                return;
            }
            if (_dryrun)
            {
                // 演练模式：不做任何真实动作（不碰设备、不碰拓扑、不标 clean、不改 lastEnd）
                Log.Warn("[VDD] 演练模式：兜底到期（" + why + "）不动显示拓扑、不改 lastEnd、不调 SetDisplayConfig/ChangeDisplaySettingsEx");
                return;
            }
            try
            {
                string w;
                // 0.3-44 P1：先趁设备还亮着记下我方虚拟屏名字 —— 关掉之后枚举不到，
                // 回放就没法把它和「真少了一块物理屏」区分开（11:19:20 那次误伤的根因）。
                try
                {
                    var sidPre = WTSGetActiveConsoleSessionId();
                    int ecPre; var whyPre = "";
                    if (sidPre != 0xFFFFFFFF && RunInSession(sidPre, "--in-session our-display", true, out ecPre, out whyPre))
                        Log.Info("[VDD] 收尾前已记下我方虚拟屏名字（exit=" + ecPre + "）");
                    else
                        Log.Warn("[VDD] 收尾前记我方虚拟屏名字没跑成（" + whyPre + "），回放按「快照里每块屏都必须回来」严格判");
                }
                catch (Exception e2) { Log.Warn("[VDD] 收尾前记名字异常：" + e2.Message); }
                var ok = RestoreDeviceState(out w);
                Log.Warn("助手自行恢复（" + why + "）：设备态=" + (ok ? "已按快照恢复" : "失败 " + w));
            }
            catch (Exception e) { Log.Error("助手自行恢复：设备态异常 " + e.Message); }
            // 0.3-44 P1：这里不再「无脑置 needs_manual」。原则：
            //   · 可重试的失败（还没人登录、交互会话还没起来）→ 只记「待回放」待办，让 LoginWatchLoop 60s 一轮补跑；
            //   · 真·救不回来（回放跑起来了、复核确实少了物理屏）→ 由回放子进程按复核结果置标记。
            //   以前两条都直接置，11:19:20 那次「回放 exit=2」其实就是我方虚拟屏按目标消失了，误伤。
            var sid = WTSGetActiveConsoleSessionId();
            if (sid == 0xFFFFFFFF)
            {
                Log.Error("助手自行恢复：没有活动 console 会话（可重试）→ 记待回放待办，不置人工标记");
                WritePendingReplayLocal("assistant " + why + "：无交互会话");
                return;
            }
            int ec; string why2;
                    if (!RunInSession(sid, "--in-session replay --internal", true, out ec, out why2))
            {
                Log.Error("助手自行恢复：交互会话回放起不来（" + why2 + "，可重试）→ 记待回放待办，不置人工标记");
                WritePendingReplayLocal("assistant " + why + "：进会话失败 " + why2);
                return;
            }
            if (ec == 0)
            {
                Log.Warn("助手自行恢复：交互会话回放 exit=0（装回并复核通过）");
                ClearPendingReplay();
                return;
            }
            Log.Error("[VDD] 回放 exit=" + ec + "（assistant " + why + " 触发）：父进程不重复置人工标记，"
                      + "置不置由回放子进程按「物理屏是否真少」的复核结果决定");
        }

        protected override void OnStop()
        {
            Log.Info("服务停止（管道线程阻塞在 ConnectNamedPipe，直接结束进程，SCM 记录已停止）");
            Environment.Exit(0);
        }

        private void PipeLoop()
        {
            while (_pipe != IntPtr.Zero)
            {
                try { SecurePipe.ServeOnce(_pipe); }
                catch (Exception e) { Log.Error("管道循环异常: " + e.Message); System.Threading.Thread.Sleep(300); }
            }
        }

        public static void SelfCheck()
        {
            /* 0.6.3-C1.6：外部安装的虚拟显示器不归本程序管 —— 自检视为「本机没有我方虚拟显示器」，
               走跳过路径，助手服务正常启动（不得因 external 记录抛异常拒绝启动）。 */
            var preIdent = VddIdentity.Read();
            if (preIdent.ExternalOnly)
            {
                Log.Info(preIdent.ExternalLogHead() + "：本机没有我方虚拟显示器，启动自检跳过，服务正常启动");
                return;
            }
            if (!File.Exists(SnapshotFile)) { Log.Info("启动自检：无快照，视为干净"); return; }
            var text = File.ReadAllText(SnapshotFile, Encoding.UTF8);
            var data = Snapshot.Parse(text);
            if (data.LastEnd == "clean") { Log.Info("启动自检：上次正常结束（lastEnd=clean），不重复恢复"); return; }
            Log.Warn("启动自检：发现异常残留（lastEnd=" + data.LastEnd + "），开始恢复设备态");
            string why;
            if (!RestoreDeviceState(out why))
                throw new InvalidOperationException("恢复失败: " + why);
            Log.Warn("设备态已恢复；若快照里有扩展屏，交互会话启动后需回放分辨率/位置/主屏");
            // 故意不标记 clean：留到交互会话回放完再 mark_restored，避免把未回放的残留当成功
        }

        // 只做启用态恢复：快照记 enabled → 确保设备启用；记 disabled → 确保设备禁用
        public static bool RestoreDeviceState(out string why)
        {
            why = "";
            try
            {
                var identity = VddIdentity.Read();
                if (identity.ExternalOnly)
                {
                    why = identity.ExternalLogHead() + "，拒绝恢复设备态";
                    return false;
                }
                if (!identity.RecordFound || !string.Equals(identity.Stage, "installed", StringComparison.OrdinalIgnoreCase))
                {
                    why = "记录不可用（found=" + identity.RecordFound + " stage=" + identity.Stage + "），无法确认设备归属";
                    return false;
                }
                var ours = DeviceEnum.ByHardwareId(VddIdentity.AdapterHardwareId);
                if (ours.Count == 0)
                {
                    // 断开态也要认出来：否则「设备被全局禁用 + 重启」后自检直接算失败，服务拒绝启动
                    ours = DeviceEnum.ByHardwareId(VddIdentity.AdapterHardwareId, true);
                    if (ours.Count > 0) Log.Warn("启动自检：设备处于断开状态（PRESENT 枚举不到），按含断开态枚举到 1 块");
                }
                if (ours.Count != 1) { why = "枚举到我方设备数量=" + ours.Count + "（必须恰好 1 块），拒绝猜测"; return false; }
                var data = Snapshot.Parse(File.ReadAllText(SnapshotFile, Encoding.UTF8));
                var wantEnabled = data.DeviceState == "enabled";
                var state = DevNode.Of(ours[0].InstanceId);
                var isDisabled = DevNode.Disabled(state);
                var isStarted = DevNode.Started(state);
                // 1167 现场：SETUPAPI PRESENT 仍报在场（不可信），只能以 pnputil 的 Status 行为准
                string connLine;
                var isDisconnected = PnP.IsDisconnected(ours[0].InstanceId, out connLine) && !isStarted;
                if (wantEnabled && isStarted)
                {
                    Log.Info("设备态已与快照一致（快照=enabled，当前=enabled，" + DevNode.Describe(state) + "）");
                    return true;
                }
                if (!wantEnabled && (isDisabled || isDisconnected))
                {
                    if (isDisconnected)
                    {
                        Log.Warn("设备态与快照一致（快照=disabled）：设备当前处于「禁用后不可启用（1167）」现场（pnputil=" + connLine + "，不会自己占用显示），"
                                 + "视为已满足；今后启用必须走 ①pnputil→②CM_Enable(PHANTOM=0x1)→③父节点重扫 自愈链路（"
                                 + DevNode.Describe(state) + "）");
                    }
                    else
                    {
                        Log.Info("设备态已与快照一致（快照=disabled，当前=disabled，" + DevNode.Describe(state) + "）");
                    }
                    return true;
                }
                string log;
                if (wantEnabled)
                {
                    if (!PnP.EnsureEnabled(ours[0].InstanceId, out log))
                    {
                        why = PnP.PhantomUnrecoverable + "（" + log + "）";
                        return false;
                    }
                    Log.Info("启动自检启用链路: " + log);
                }
                else
                {
                    if (!PnP.EnsureDisabled(ours[0].InstanceId, out log))
                    {
                        why = "disable 失败（设备仍在启用态）: " + log;
                        return false;
                    }
                    Log.Info("启动自检禁用链路: " + log);
                }
                Log.Info("设备态已恢复到快照状态: " + data.DeviceState);
                return true;
            }
            catch (Exception e) { why = e.Message; return false; }
        }

        public static void MarkDirty()
        {
            if (!File.Exists(SnapshotFile)) return;
            var text = File.ReadAllText(SnapshotFile, Encoding.UTF8);
            text = System.Text.RegularExpressions.Regex.Replace(text, @"(?m)^lastEnd=.*$", "lastEnd=dirty");
            File.WriteAllText(SnapshotFile, text, Encoding.UTF8);
        }

        public static void MarkClean()
        {
            if (!File.Exists(SnapshotFile)) return;
            var text = File.ReadAllText(SnapshotFile, Encoding.UTF8);
            text = System.Text.RegularExpressions.Regex.Replace(text, @"(?m)^lastEnd=.*$", "lastEnd=clean");
            File.WriteAllText(SnapshotFile, text, Encoding.UTF8);
        }

        // ---------- 0.3-44 P2：原拓扑摘要 + 「登录后补回放」待办 ----------

        /// <summary>开机黑屏 → 有人登录 → 屏回来：这条闭环的待办文件。存在 = 还没补跑过。</summary>
        public static string PendingReplayFile { get { return Path.Combine(RootDir, "pending-replay.flag"); } }

        /// <summary>0.3-46 E2：host 写的客户端存活账（armed=0|1 / lastSeen=&lt;epoch&gt;）。
        /// 补回放前先读它决定「加不加屏」：没有活客户端就不加，别在桌面上留一块没人用的扩展屏。</summary>
        public static string ClientLiveFile { get { return Path.Combine(RootDir, "client-live.state"); } }

        /// <summary>
        /// 0.3-47 P1 B：host 是否还 armed（= 会话正在进行）。读 host 落的 client-live.state 的 armed 行。
        /// 会话进行中跑 replay/restore 会把桌面上正在用的拓扑拆掉，所以入口先拒，reason=session_active。
        /// </summary>
        public static bool HostArmed()
        {
            try
            {
                if (!File.Exists(ClientLiveFile)) return false;
                foreach (var raw in File.ReadAllLines(ClientLiveFile, Encoding.UTF8))
                {
                    var line = raw.Trim();
                    if (line.StartsWith("armed=", StringComparison.OrdinalIgnoreCase))
                        return line.Substring(6).Trim() == "1";
                }
            }
            catch (Exception e) { Log.Warn("读 client-live.state 的 armed 失败：" + e.Message); }
            return false;
        }

        /// <summary>
        /// 落盘原拓扑摘要 vdd-topology-&lt;at&gt;.json（host 在摘屏之前生成，服务以 SYSTEM 写）。
        /// 只靠快照头一行 mode=exclusive，重启后没有「原拓扑」这个依据，物理屏装不回去。
        /// </summary>
        public static string SaveTopology(string payloadB64)
        {
            try
            {
                Directory.CreateDirectory(RootDir);
                var payload = string.IsNullOrEmpty(payloadB64) ? "" : Encoding.UTF8.GetString(Convert.FromBase64String(payloadB64));
                if (payload.Length == 0)
                {
                    Log.Error("topology：载荷为空，拒绝写空摘要");
                    return "ERR|topology payload empty";
                }
                var at = "";
                var m = System.Text.RegularExpressions.Regex.Match(payload, "\"at\"\\s*:\\s*\"([^\"]*)\"");
                if (m.Success) at = m.Groups[1].Value;
                if (at.Length == 0) at = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss");
                // 文件名用 at（换掉 Windows 文件名非法字符：: 和空格）
                var stamp = at.Replace("-", "").Replace(":", "").Replace(" ", "-");
                var path = Path.Combine(RootDir, "vdd-topology-" + stamp + ".json");
                File.WriteAllText(path, payload, Encoding.UTF8);
                PruneTopology(10);
                Log.Info("原拓扑摘要已落盘：" + Path.GetFileName(path) + "（" + payload.Length + " 字节）");
                return "OK|" + Path.GetFileName(path);
            }
            catch (Exception e)
            {
                Log.Error("写原拓扑摘要失败：" + e.Message);
                return "ERR|" + e.Message;
            }
        }

        /// <summary>
        /// 可重试的恢复失败：只记「登录后补回放」待办（LoginWatchLoop 60s 一轮自动补跑），不惊动人。
        /// 与 SetNeedsManual 的分工：needs_manual 表示「试了确定救不回来」，这条表示「再等等就好了」。
        /// </summary>
        private static void WritePendingReplayLocal(string why)
        {
            try
            {
                Directory.CreateDirectory(RootDir);
                File.WriteAllText(PendingReplayFile,
                    "set_at=" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + Environment.NewLine
                    + "why=" + why + Environment.NewLine, Encoding.UTF8);
                Log.Warn("待回放待办已写（可重试，不置人工标记）：" + why);
            }
            catch (Exception e) { Log.Warn("写待回放待办失败：" + e.Message); }
        }

        /// <summary>只留最近 10 份摘要，别把 ProgramData 撑爆。</summary>
        private static void PruneTopology(int keep)
        {
            try
            {
                var files = new DirectoryInfo(RootDir).GetFiles("vdd-topology-*.json");
                if (files.Length <= keep) return;
                Array.Sort(files, delegate(FileInfo a, FileInfo b) { return b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc); });
                for (var i = keep; i < files.Length; i++)
                {
                    try { files[i].Delete(); } catch { }
                }
            }
            catch (Exception e) { Log.Warn("清理旧拓扑摘要失败：" + e.Message); }
        }

        /// <summary>写「待回放」待办（含 at/mode/屏清单摘要），等有人登录后由 LoginWatchLoop 补跑。</summary>
        public static string SetPendingReplay(string payloadB64)
        {
            try
            {
                Directory.CreateDirectory(RootDir);
                var payload = string.IsNullOrEmpty(payloadB64) ? "" : Encoding.UTF8.GetString(Convert.FromBase64String(payloadB64));
                if (payload.Length == 0) payload = "set_at=" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + Environment.NewLine;
                /* 0.3-46 E1：幂等。同一份待办（why / 快照摘要一致，只有 set_at 会变）不重写、不重复刷日志。
                   host 每被 409 挡回一次就写一次，以前这里无条件 WriteAllText，日志和 mtime 一起刷屏。 */
                var fresh = StripSetAt(payload);
                if (File.Exists(PendingReplayFile))
                {
                    var old = StripSetAt(File.ReadAllText(PendingReplayFile, Encoding.UTF8));
                    if (old == fresh)
                    {
                        return "OK|pending-replay unchanged";
                    }
                }
                File.WriteAllText(PendingReplayFile, payload, Encoding.UTF8);
                Log.Warn("待回放待办已写：" + PendingReplayFile);
                return "OK|pending-replay written";
            }
            catch (Exception e)
            {
                Log.Error("写待回放待办失败：" + e.Message);
                return "ERR|" + e.Message;
            }
        }

        /// <summary>去掉 set_at 那行再比较：同一份待办只差写入时刻时算「没变」。</summary>
        private static string StripSetAt(string text)
        {
            if (string.IsNullOrEmpty(text)) return "";
            var lines = text.Replace("\r\n", "\n").Split('\n');
            var kept = lines.Where(l => !l.StartsWith("set_at=", StringComparison.OrdinalIgnoreCase));
            return string.Join("\n", kept).Trim();
        }

        public static string ClearPendingReplay()
        {
            try
            {
                if (File.Exists(PendingReplayFile))
                {
                    File.Delete(PendingReplayFile);
                    Log.Info("待回放待办已清（登录后补回放已完成）");
                }
                return "OK|pending-replay cleared";
            }
            catch (Exception e)
            {
                Log.Error("清待回放待办失败：" + e.Message);
                return "ERR|" + e.Message;
            }
        }

        /// <summary>
        /// 0.3-46 E2：判「现在有没有活的客户端会话」。只认 host 落的 client-live.state：
        /// armed=1，或 armed=0 但 lastSeen 在 90s 内，都算还有人在用；文件不存在/过期 = 没人在用。
        /// 读不到时按「没人在用」处理（宁可少加一块屏，也不在桌面上留一块没人用的屏）。
        /// </summary>
        private static bool ClientIsLive(out string why)
        {
            why = "";
            try
            {
                if (!File.Exists(ClientLiveFile))
                {
                    why = "没有 client-live.state";
                    return false;
                }
                var armed = false;
                long lastSeen = 0;
                foreach (var raw in File.ReadAllLines(ClientLiveFile, Encoding.UTF8))
                {
                    var line = raw.Trim();
                    if (line.StartsWith("armed=", StringComparison.OrdinalIgnoreCase))
                        armed = line.Substring(6).Trim() == "1";
                    else if (line.StartsWith("lastSeen=", StringComparison.OrdinalIgnoreCase))
                        long.TryParse(line.Substring(9).Trim(), out lastSeen);
                }
                var now = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalSeconds;
                if (armed)
                {
                    why = "armed=1";
                    return true;
                }
                if (lastSeen > 0 && now - lastSeen <= 90)
                {
                    why = "armed=0，lastSeen " + (now - lastSeen) + "s 前";
                    return true;
                }
                why = "armed=0，lastSeen=" + (lastSeen > 0 ? (now - lastSeen) + "s 前" : "从未");
                return false;
            }
            catch (Exception e)
            {
                why = "读 client-live.state 失败：" + e.Message;
                return false;
            }
        }

        /// <summary>
        /// 0.3-47 E7：待办里的 mode 是不是 extend（0.3-47 之前写的老待办没有 mode 字段 → 不算）。
        /// 只做判断，不改待办；加屏的活由 host 侧的 extend_attach_locked 干。
        /// </summary>
        private static bool FlagWantsExtend()
        {
            try
            {
                var text = File.ReadAllText(PendingReplayFile);
                return System.Text.RegularExpressions.Regex.IsMatch(text, "\"mode\"\\s*:\\s*\"extend\"");
            }
            catch
            {
                return false;
            }
        }

        /// <summary>
        /// 0.3-44 P2：「开机黑屏 → 有人登录 → 屏回来」的闭环。
        /// 服务在 session 0 时拓扑做不了（EnumDisplayDevices 返回 0 块屏），所以只在**出现活动交互会话**时补跑一次
        /// --in-session replay；补跑成功才清待办，失败保持待办 + dirty（绝不当成功）。
        /// 这不是第四条恢复路径：责任矩阵仍是「设备态=助手/宿主兜底，拓扑=交互会话」，只是把「会话出现」当触发条件。
        /// </summary>
        private static void LoginWatchLoop()
        {
            var lastTryUtc = DateTime.MinValue;
            var extLogged = false;
            while (true)
            {
                System.Threading.Thread.Sleep(30000);
                try
                {
                    if (!File.Exists(PendingReplayFile)) { extLogged = false; continue; }
                    /* 0.6.3-C1.6：外部安装的虚拟显示器不接管 —— 不补回放、不动拓扑，只留一条日志 */
                    var loopIdent = VddIdentity.Read();
                    if (loopIdent.ExternalOnly)
                    {
                        if (!extLogged)
                        {
                            Log.Warn(loopIdent.ExternalLogHead() + "，跳过 pending-replay 补回放");
                            extLogged = true;
                        }
                        continue;
                    }
                    extLogged = false;
                    var sid = WTSGetActiveConsoleSessionId();
                    if (sid == 0xFFFFFFFF) continue;
                    if (string.IsNullOrWhiteSpace(QuerySessionString(sid, WTSUserName))) continue;
                    if (QuerySessionInt(sid, WTSConnectState) != WTSActive) continue;
                    if ((DateTime.UtcNow - lastTryUtc).TotalSeconds < 60) continue;
                    lastTryUtc = DateTime.UtcNow;
                    /* 0.3-46 E2：补回放前先判「现在还有没有活的客户端会话」。
                       有 → 正常回放（会加屏，串流马上要用它）；没有 → 只收设备态 + 清待办，不加屏，
                       否则桌面上会留一块没人用的扩展屏，还得再发一次 restore 才收。
                       判据来源是 host 落的 client-live.state（arm/beat/confirm/disarm 都会写），不新造通道。 */
                    string liveWhy;
                    var clientLive = ClientIsLive(out liveWhy);
                    /* 0.3-47 收口卡 1.1：0.3-47 补验卡 9 的 4.3 现场证明「助手 replay 会抢在 host tick 前面
                       把 extend 待办吃掉」（client-live 陈旧时按会话前快照回放 → 判无需装回 → 清 flag，加屏=否）。
                       所以这里改成一律让路：只要 flag 明说要 extend，就不看 client-live，也不碰这条待办 ——
                       消费方只有 host 的 login_attach_tick（client-live 新鲜→加屏；陈旧<300s→等；≥300s→清）。 */
                    if (FlagWantsExtend())
                    {
                        lastTryUtc = DateTime.UtcNow;   // 让路也算一轮，别 30s 内反复刷
                        Log.Warn("pending-replay：mode=extend 归 host 补加屏，助手不消费（客户端存活="
                                 + (clientLive ? "有" : "无") + "，" + liveWhy + "）");
                        continue;
                    }
                    var replayCmd = clientLive ? "--in-session replay --internal" : "--in-session replay --no-attach --internal";
                    Log.Warn("pending-replay：检测到活动交互会话 session=" + sid + "，客户端存活="
                             + (clientLive ? "有" : "无") + "（" + liveWhy + "），执行 " + replayCmd);
                    if (!clientLive)
                        Log.Warn("pending-replay：无客户端在用，跳过加屏（只收设备态并清待办）");
                    int ec;
                    string why;
                    if (!RunInSession(sid, replayCmd, true, out ec, out why))
                    {
                        Log.Error("pending-replay：进会话跑 replay 起不来（" + why + "），60s 后重试");
                        continue;
                    }
                    if (ec == 0)
                    {
                        ClearPendingReplay();
                        Log.Warn("pending-replay：补回放完成（exit=0），快照由 replay 自己标 clean（加屏="
                                 + (clientLive ? "是" : "否") + "）");
                    }
                    else
                    {
                        Log.Error("pending-replay：补回放 exit=" + ec + "（装回/复核未过），保持待办与 dirty，60s 后重试");
                    }
                }
                catch (Exception e)
                {
                    Log.Warn("pending-replay 线程异常：" + e.Message);
                }
            }
        }

        public static void RunInteractive()
        {
            Log.Init(LogFile);
            Log.Info("交互模式（与服务同体，用于原型调试）");
            SelfCheck();
            var pipe = SecurePipe.Create(PipeName);
            while (true) { try { SecurePipe.ServeOnce(pipe); } catch (Exception e) { Log.Error("管道异常: " + e.Message); } }
        }
    }

    internal static class InSession
    {
        /* 0.6.3-C1.6：外部安装的虚拟显示器明确不支持 —— 交互会话侧所有动作入口（快照/回放/改分辨率/摆位/
           记我方屏名/热键守门）在改任何显示状态之前统一拒绝，日志格式与管道侧一致。 */
        private static bool RejectIfExternal(string cmd)
        {
            var ident = VddIdentity.Read();
            if (!ident.ExternalOnly) return false;
            Log.Error(ident.ExternalLogHead() + "，拒绝动作 " + cmd);
            Console.WriteLine("ERR|external_not_supported");
            return true;
        }

        // 交互会话侧：采集快照并送到服务存储
        public static string Capture()
        {
            Log.Init(AssistantService.LogFile);
            if (RejectIfExternal("snapshot")) return "ERR|external_not_supported";
            var screens = SunMoonLink.VddAssistant.Snapshot.Capture();
            if (screens.Count == 0)
            {
                Log.Error("交互会话采集到 0 块屏，拒绝产出空快照");
                return "ERR|no screens";
            }
            var identity = VddIdentity.Read();
            var ours = DeviceEnum.ByHardwareId(VddIdentity.AdapterHardwareId);
            var state = ours.Count == 1 && !ours[0].Disabled ? "enabled" : "disabled";
            var text = SunMoonLink.VddAssistant.Snapshot.Serialize(screens, state, "dirty");
            Log.Info("交互会话采集快照：screen_total=" + screens.Count + " 挂着=" + screens.Count(s => s.Attached)
                     + " 被摘=" + screens.Count(s => !s.Attached) + " 设备态=" + state);
            // 顺手记下我方虚拟屏名字（设备此刻亮着才记得到；关掉之后枚举不到，回放判定要用）
            SunMoonLink.VddAssistant.Snapshot.RecordOurDisplay();
            var reply = PipeCall("snapshot", Convert.ToBase64String(Encoding.UTF8.GetBytes(text)));
            Console.WriteLine(reply);
            return reply.StartsWith("OK") ? "OK" : reply;
        }

        // 交互会话侧：按服务里的快照回放分辨率/位置/主屏
        public static string ReplayFromSnapshot(bool noAttach = false, bool internalCall = false)
        {
            Log.Init(AssistantService.LogFile);
            // 0.6.3-C1.6：外部安装的记录一律拒绝回放（先于取快照、改拓扑、写 clean、置标记）
            if (RejectIfExternal("replay")) return "ERR|external_not_supported";
            /* 0.3-47 P1 B：会话进行中（host armed=1）直接拒。不跑复核、不写盘、不置 needs_manual ——
               这时候回放会把正在用的拓扑拆掉。会话收尾那条内部链路（SelfRestore / LoginWatchLoop）
               显式带 --internal 走，不受这条拦；拦的只是「会话中有人手工调 replay」。 */
            if (!internalCall && AssistantService.HostArmed())
            {
                Log.Warn("[VDD] replay 被拒：host 仍 armed（会话进行中），reason=session_active；未复核、未写盘、未置人工标记");
                Console.WriteLine("ERR|session_active");
                return "ERR|session_active";
            }
            var reply = PipeCall("get_snapshot", null);
            if (!reply.StartsWith("OK|"))
            {
                Log.Error("取快照失败: " + reply);
                return reply;
            }
            var text = Encoding.UTF8.GetString(Convert.FromBase64String(reply.Substring(3)));
            var data = SunMoonLink.VddAssistant.Snapshot.Parse(text);
            var beforeOn = data.ScreensOn >= 0 ? data.ScreensOn : data.Screens.Count(s => s.Attached);
            if (beforeOn > 0 && data.Screens.Count(s => !s.Attached) > 0)
                Log.Warn("回放前快照：screens_total=" + data.Screens.Count + " screens_on=" + beforeOn
                         + " attached_off=" + data.Screens.Count(s => !s.Attached) + "（被摘屏要装回）");
            if (noAttach)
                Log.Warn("回放模式=noAttach（无客户端在用：只复核 + 写 clean，不装回、不加屏）");
            var errors = SunMoonLink.VddAssistant.Snapshot.Replay(data, noAttach);
            if (errors.Count > 0)
            {
                var reason = errors.FirstOrDefault(e => e.StartsWith("restore_incomplete"))
                             ?? errors.FirstOrDefault(e => e.StartsWith("restore_extra"))
                             ?? ("replay: " + string.Join("; ", errors));
                Log.Error("装回/回放未完成，拒绝标 clean：" + string.Join("; ", errors));
                // 置人工标记（走管道让服务用 SYSTEM 权限写），lastEnd 保持 dirty，退出码非 0
                Console.WriteLine(PipeCall("needs_manual", reason));
                Console.WriteLine("ERR|" + reason);
                return "ERR|" + reason;
            }
            // 0.3-42c C：复核全过之后把快照重写成「恢复后的现状」并标 clean，别留「摘屏快照 + clean」
            // 这种自相矛盾的基线（下一轮 restore 一定误判）。演练模式由服务侧把 lastEnd 改回原值。
            var after = SunMoonLink.VddAssistant.Snapshot.Capture();
            var ours = DeviceEnum.ByHardwareId(VddIdentity.AdapterHardwareId);
            var stateNow = ours.Count == 1 && !ours[0].Disabled ? "enabled" : "disabled";
            var freshText = SunMoonLink.VddAssistant.Snapshot.Serialize(after, stateNow, "clean");
            Console.WriteLine(PipeCall("snapshot", Convert.ToBase64String(Encoding.UTF8.GetBytes(freshText))));
            Log.Info("显示回放完成并复核通过，快照已按恢复后现状重写：屏数=" + after.Count(s => s.Attached)
                     + "（快照 screens_on=" + beforeOn + "，attached_off=" + data.Screens.Count(s => !s.Attached) + "）");
            return "OK";
        }

        // 0.3-44 P1：关屏前先把我方虚拟屏名字记下来（设备一亮着就能枚举到，关掉就没了）
        public static string RecordOurDisplay()
        {
            Log.Init(AssistantService.LogFile);
            if (RejectIfExternal("our-display")) return "ERR|external_not_supported";
            SunMoonLink.VddAssistant.Snapshot.RecordOurDisplay();
            return "OK";
        }

        public static string SetMode(string device, int w, int h, int hz)
        {
            Log.Init(AssistantService.LogFile);
            if (RejectIfExternal("set-mode")) return "ERR|external_not_supported";
            var rc = SunMoonLink.VddAssistant.Snapshot.SetMode(device, w, h, hz);
            return rc == 0 ? "OK" : "ERR|rc=" + rc;
        }

        public static string ExtendRight(string device)
        {
            Log.Init(AssistantService.LogFile);
            if (RejectIfExternal("extend-right")) return "ERR|external_not_supported";
            var rc = SunMoonLink.VddAssistant.Snapshot.PlaceRightOfPrimary(device);
            return rc == 0 ? "OK" : "ERR|rc=" + rc;
        }

        // 0.3-42 T03：资格闸门的「真判据」子命令——在交互会话里枚举一次屏，能拿到 ≥1 块才算真有桌面
        public static string Probe(string outFile)
        {
            Log.Init(AssistantService.LogFile);
            var screens = SunMoonLink.VddAssistant.Snapshot.Capture();
            var on = screens.Count(s => s.Attached);
            var text = screens.Count == 0 ? "ERR|no screens" : "OK|screens=" + screens.Count + " on=" + on;
            if (!string.IsNullOrEmpty(outFile))
            {
                try { File.WriteAllText(outFile, text + Environment.NewLine, Encoding.UTF8); }
                catch (Exception e) { Log.Error("probe 写结果失败: " + e.Message); }
            }
            Log.Info("probe（交互会话）：屏幕数=" + screens.Count + " 挂着=" + on);
            Console.WriteLine(text);
            return screens.Count > 0 ? "OK" : "ERR|no screens";
        }

        // 0.3-42 T04.3：交互会话内常驻热键守门。Ctrl+Alt+Shift+F（不复用 Ctrl+Alt+F，那是全屏切换）
        private const int WM_HOTKEY = 0x0312;
        [DllImport("user32.dll", SetLastError = true)] private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint mods, uint vk);
        [DllImport("user32.dll")] private static extern bool UnregisterHotKey(IntPtr hWnd, int id);
        [DllImport("user32.dll")] private static extern bool PeekMessage(out MSG msg, IntPtr hwnd, uint min, uint max, uint remove);

        [StructLayout(LayoutKind.Sequential)]
        private struct MSG
        {
            public IntPtr hwnd;
            public uint message;
            public IntPtr wParam, lParam;
            public uint time;
            public int x, y;
        }

        public static string HotkeyGuard()
        {
            Log.Init(AssistantService.LogFile);
            if (RejectIfExternal("hotkey-guard")) return "ERR|external_not_supported";
            const int id = 0x4242;
            var self = System.Diagnostics.Process.GetCurrentProcess().Id;
            // MOD_ALT=1 | MOD_CONTROL=2 | MOD_SHIFT=4，VK_F=0x46
            if (!RegisterHotKey(IntPtr.Zero, id, 1 | 2 | 4, 0x46))
            {
                var err = Marshal.GetLastWin32Error();
                // 1409 = ERROR_HOTKEY_ALREADY_REGISTERED：别的守门实例还占着这个热键
                Log.Warn("hotkey-guard：RegisterHotKey(Ctrl+Alt+Shift+F) 失败 err=" + err);
                Console.WriteLine(err == 1409 ? "ERR|already_running" : "ERR|register");
                return err == 1409 ? "OK|already_running" : "ERR|register";
            }
            // 回执带自己的 PID：服务靠它判断「写回执的实例还活着吗」，不再只看文件在不在
            try { File.WriteAllText(AssistantService.GuardOkFilePath, self + "|" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"), Encoding.UTF8); }
            catch (Exception e) { Log.Warn("hotkey-guard 写回执失败: " + e.Message); }
            Log.Info("hotkey-guard：Ctrl+Alt+Shift+F 已注册（交互会话内），等待用户强制恢复");
            var started = DateTime.UtcNow;
            var fired = false;
            while (true)
            {
                MSG msg;
                while (PeekMessage(out msg, IntPtr.Zero, 0, 0, 1))
                {
                    if (msg.message == WM_HOTKEY && msg.wParam.ToInt32() == id)
                    {
                        Log.Error("[VDD] hotkey: 用户强制恢复");
                        // 0.3-42c F：先落标记让 host 跑完整恢复（装回 + 回放 + 重写快照 + 清标记），
                        // host 会删这个标记。3s 内没人接管（host 挂了）才自己兜底收设备态。
                        var hostTook = false;
                        try
                        {
                            File.WriteAllText(AssistantService.HotkeyFiredFile, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"), Encoding.UTF8);
                            for (var w = 0; w < 15; w++)
                            {
                                System.Threading.Thread.Sleep(200);
                                if (!File.Exists(AssistantService.HotkeyFiredFile)) { hostTook = true; break; }
                            }
                        }
                        catch (Exception e) { Log.Warn("hotkey-guard 写标记失败: " + e.Message); }
                        if (hostTook)
                        {
                            Log.Warn("hotkey-guard：host 已接管强制恢复（标记已被 host 取走）");
                        }
                        else
                        {
                            var reply = PipeCall("restore", "hotkey");
                            Log.Warn("hotkey-guard：host 3s 内没接管，助手兜底收设备态，回 " + reply);
                            Console.WriteLine(reply);
                        }
                        fired = true;
                        goto done;
                    }
                }
                if (File.Exists(AssistantService.GuardStopFilePath))
                {
                    Log.Info("hotkey-guard：收到停止标记，退出");
                    break;
                }
                if ((DateTime.UtcNow - started).TotalMinutes > 30)
                {
                    Log.Info("hotkey-guard：30 分钟生命到期，退出");
                    break;
                }
                System.Threading.Thread.Sleep(200);
            }
        done:
            UnregisterHotKey(IntPtr.Zero, id);
            // 只删自己那份回执：别把新一代守门进程刚写的 ok 抹掉
            try
            {
                if (File.Exists(AssistantService.GuardOkFilePath))
                {
                    var first = File.ReadAllText(AssistantService.GuardOkFilePath).Trim().Split('|')[0].Trim();
                    if (first == self.ToString()) File.Delete(AssistantService.GuardOkFilePath);
                }
            }
            catch { }
            return fired ? "OK" : "OK|stopped";
        }

        public static string Dump()
        {
            Log.Init(AssistantService.LogFile);
            var screens = SunMoonLink.VddAssistant.Snapshot.Capture();
            Console.WriteLine("screens=" + screens.Count + " on=" + screens.Count(s => s.Attached)
                              + " off=" + screens.Count(s => !s.Attached));
            foreach (var s in screens)
            {
                Console.WriteLine("screen=" + s.Device + " " + (s.ModeOk ? s.W + "x" + s.H + "@" + s.Hz : "?x?@?")
                                  + " pos=(" + s.X + "," + s.Y + ")"
                                  + (s.Attached ? (s.Primary ? " primary" : " secondary") : " off(attached=0)"));
            }
            Ccd.PATH_INFO[] paths;
            Ccd.MODE_INFO[] modes;
            var ccd = Ccd.Query(Ccd.QDC_ALL_PATHS, out paths, out modes);
            Console.WriteLine("ccd_paths=" + (ccd == null ? -1 : ccd.Count) + " active=" + (ccd == null ? -1 : ccd.Count(p => p.Active)));
            var ours = DeviceEnum.ByHardwareId(VddIdentity.AdapterHardwareId);
            foreach (var o in ours)
                Console.WriteLine("ours=" + o.InstanceId + " " + (o.Disabled ? "disabled(code22)" : "enabled") + " hwid=" + o.HardwareIds);
            return "OK";
        }

        private static string ReadAll(System.IO.Stream stream)
        {
            var buf = new byte[65536];
            var sb = new StringBuilder();
            int n;
            while ((n = stream.Read(buf, 0, buf.Length)) > 0)
            {
                sb.Append(Encoding.UTF8.GetString(buf, 0, n));
                if (n < buf.Length) break;
            }
            return sb.ToString();
        }

        private static string PipeCall(string cmd, string extra)
        {
            var token = File.Exists(AssistantService.TokenFile)
                ? File.ReadAllText(AssistantService.TokenFile, Encoding.UTF8).Trim() : "";
            var msg = extra == null ? cmd + "|" + token : cmd + "|" + token + "|" + extra;
            using (var pipe = new System.IO.Pipes.NamedPipeClientStream(".", AssistantService.PipeName, System.IO.Pipes.PipeDirection.InOut))
            {
                pipe.Connect(3000);
                var utf8 = new UTF8Encoding(false);
                // leaveOpen=true：写端关闭不能连带关掉管道句柄，否则读端会抛"管道已结束"
                using (var sw = new System.IO.StreamWriter(pipe, utf8, 4096, true))
                {
                    sw.AutoFlush = true;
                    sw.Write(msg);
                    pipe.Flush();
                    pipe.WaitForPipeDrain();
                }
                return ReadAll(pipe).Trim();
            }
        }
    }

    internal static class Program
    {
        private static readonly string ExePath = Path.GetFullPath(Environment.GetCommandLineArgs()[0]);

        private static int RunSc(string args, out string output)
        {
            var psi = new System.Diagnostics.ProcessStartInfo
            {
                FileName = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "System32", "sc.exe"),
                Arguments = args,
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true
            };
            var p = System.Diagnostics.Process.Start(psi);
            output = (p.StandardOutput.ReadToEnd() + p.StandardError.ReadToEnd()).Trim();
            p.WaitForExit(30000);
            return p.ExitCode;
        }

        private static int Install()
        {
            Directory.CreateDirectory(AssistantService.RootDir);
            if (!File.Exists(AssistantService.TokenFile))
            {
                var token = Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N");
                File.WriteAllText(AssistantService.TokenFile, token, Encoding.UTF8);
            }
            string output;
            // 覆盖安装：先停旧服务（文件被占用时也替换得掉），再删服务重建
            RunSc("stop " + AssistantService.ServiceName, out output);
            for (int i = 0; i < 20; i++)
            {
                var sc = ServiceController.GetServices().FirstOrDefault(s => s.ServiceName == AssistantService.ServiceName);
                if (sc == null || sc.Status == ServiceControllerStatus.Stopped) break;
                System.Threading.Thread.Sleep(500);
            }
            RunSc("delete " + AssistantService.ServiceName, out output);

            var binArg = "\"\\\"" + ExePath + "\\\" --service\"";
            var code = RunSc("create " + AssistantService.ServiceName + " binPath= " + binArg + " start= auto obj= LocalSystem", out output);
            Console.WriteLine("sc create: " + output);
            if (code != 0) return code;
            using (var key = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Services\" + AssistantService.ServiceName, true))
            {
                if (key != null) key.SetValue("DisplayName", "SunMoonLink 虚拟显示助手（原型）", RegistryValueKind.String);
            }
            RunSc("start " + AssistantService.ServiceName, out output);
            Console.WriteLine("sc start: " + output);
            return code;
        }

        private static int Uninstall(bool keepRecord)
        {
            string output;
            RunSc("stop " + AssistantService.ServiceName, out output);
            RunSc("delete " + AssistantService.ServiceName, out output);
            var failed = new List<string>();

            if (Directory.Exists(AssistantService.RootDir))
            {
                try { Directory.Delete(AssistantService.RootDir, true); }
                catch (Exception e) { failed.Add("删目录失败: " + e.Message); }
            }
            if (Directory.Exists(AssistantService.RootDir)) failed.Add("目录仍存在: " + AssistantService.RootDir);

            if (!keepRecord)
            {
                try
                {
                    using (var key = Registry.LocalMachine.OpenSubKey(VddIdentity.RecordKey, false))
                    {
                        if (key != null) Registry.LocalMachine.DeleteSubKeyTree(VddIdentity.RecordKey);
                    }
                }
                catch (Exception e) { failed.Add("删记录失败: " + e.Message); }
                using (var key = Registry.LocalMachine.OpenSubKey(VddIdentity.RecordKey, false))
                    if (key != null) failed.Add("记录仍存在: " + VddIdentity.RecordSource);
            }

            var svc = ServiceController.GetServices().FirstOrDefault(s => s.ServiceName == AssistantService.ServiceName);
            if (svc != null) failed.Add("服务仍存在: " + AssistantService.ServiceName);

            if (failed.Count > 0)
            {
                Console.WriteLine("卸载未干净：" + string.Join(" | ", failed));
                return 2;
            }
            Console.WriteLine("卸载完成：服务已删除、快照目录已删" + (keepRecord ? "、记录保留（留给驱动卸载）" : "、记录已删"));
            return 0;
        }

        private static int Main(string[] args)
        {
            var mode = args.Length > 0 ? args[0] : "--help";
            switch (mode)
            {
                case "--service":
                    ServiceBase.Run(new AssistantService());
                    return 0;
                case "--install":
                    return Install();
                case "--uninstall":
                    return Uninstall(args.Contains("--keep-record"));
                case "--console":
                    AssistantService.RunInteractive();
                    return 0;
                case "--in-session":
                    {
                        var sub = args.Length > 1 ? args[1] : "";
                        switch (sub)
                        {
                            case "snapshot":
                                return InSession.Capture() == "OK" ? 0 : 1;
                            case "replay":
                                {
                                    var noAttach = args.Any(a => string.Equals(a, "--no-attach", StringComparison.OrdinalIgnoreCase));
                                    var internalCall = args.Any(a => string.Equals(a, "--internal", StringComparison.OrdinalIgnoreCase));
                                    var r = InSession.ReplayFromSnapshot(noAttach, internalCall);
                                    if (r == "OK") return 0;
                                    // 3 = 会话进行中（armed=1）：拒绝且未做任何改动
                                    if (r.StartsWith("ERR|session_active")) return 3;
                                    // 2 = 装回/复核没通过（少屏）：调用方必须按失败处理，不许当 exit=0
                                    return (r.StartsWith("ERR|restore_incomplete") || r.StartsWith("ERR|restore_extra")) ? 2 : 1;
                                }
                            case "dump":
                                return InSession.Dump() == "OK" ? 0 : 1;
                            case "set-mode":
                                // set-mode <display> <w> <h> <hz>
                                if (args.Length < 6) return 3;
                                return InSession.SetMode(args[2], int.Parse(args[3]), int.Parse(args[4]), int.Parse(args[5])) == "OK" ? 0 : 1;
                            case "extend-right":
                                if (args.Length < 3) return 3;
                                return InSession.ExtendRight(args[2]) == "OK" ? 0 : 1;
                            case "probe":
                                // probe [outFile]：资格闸门真判据，把结果写进文件（父进程按文件读，不依赖管道）
                                return InSession.Probe(args.Length >= 3 ? args[2] : null) == "OK" ? 0 : 1;
                            case "hotkey-guard":
                                return InSession.HotkeyGuard() == "OK" ? 0 : 1;
                            case "our-display":
                                return InSession.RecordOurDisplay() == "OK" ? 0 : 1;
                            case "detach":
                                // 演练用：--in-session detach \\.\DISPLAY2 --drill 把屏摘掉（等价独占关屏那一下）。
                                // 这是能真改拓扑的入口，生产环境不该随手能调 → 必须显式带 --drill（vdd_dev_mode 侧由 host 管 dryrun）。
                                if (args.Length < 3) return 3;
                                if (!args.Any(a => string.Equals(a, "--drill", StringComparison.OrdinalIgnoreCase)))
                                {
                                    Log.Init(AssistantService.LogFile);
                                    Log.Error("[VDD] detach 被拒：缺 --drill（这是能真摘屏的演练入口，生产路径不允许）");
                                    Console.WriteLine("ERR|drill_required: detach 只在演练下允许（加 --drill）");
                                    return 3;
                                }
                                {
                                    Log.Init(AssistantService.LogFile);
                                    // 0.6.3-C1.6：外部安装的记录拒绝任何拓扑改动（演练入口也不例外）
                                    var detachIdent = VddIdentity.Read();
                                    if (detachIdent.ExternalOnly)
                                    {
                                        Log.Error(detachIdent.ExternalLogHead() + "，拒绝动作 detach");
                                        Console.WriteLine("ERR|external_not_supported");
                                        return 1;
                                    }
                                    var save = args.Any(a => string.Equals(a, "--save", StringComparison.OrdinalIgnoreCase));
                                    Log.Warn("[VDD] 演练模式：detach " + args[2] + "（--drill 已显式声明"
                                             + (save ? "，--save 写显示库）" : "）"));
                                    var rc = Ccd.Detach(args[2], save);
                                    Console.WriteLine(rc == 0 ? "OK|detached " + args[2] : "ERR|rc=" + rc);
                                    return rc == 0 ? 0 : 1;
                                }
                            default:
                                Console.WriteLine("用法: --in-session snapshot|replay|dump|set-mode|extend-right|probe|hotkey-guard");
                                return 3;
                        }
                    }
                default:
                    Console.WriteLine("用法: VddAssistant.exe --service | --install | --uninstall [--keep-record] | --console | --in-session <snapshot|replay|set-mode|extend-right> ...");
                    return 0;
            }
        }
    }
}






