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
        public string DeviceInstanceIdFromRecord;
        public string MonitorInstanceId;
        public string HardwareMarker;

        public static VddIdentity Read()
        {
            var id = new VddIdentity();
            using (var key = Registry.LocalMachine.OpenSubKey(RecordKey, false))
            {
                if (key == null) return id;
                id.RecordFound = true;
                id.Stage = (string)key.GetValue("Stage", "");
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
        ///   ① pnputil /enable-device
        ///   ② 失败 → CM_Enable_DevNode（带 PHANTOM 定位，救「断开态」）
        ///   ③ 仍失败 → 父节点 CM_Reenumerate_DevNode 重扫后再启用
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

            // ① pnputil
            string output;
            var ok1 = Run("/enable-device \"" + instanceId + "\"", out output);
            var st1 = DevNode.Of(instanceId);
            sb.Append("；① pnputil /enable-device exit=" + (ok1 ? "0" : "非0") + "（" + Short(output) + "）复核: " + DevNode.Describe(st1));
            if (!ok1 && Looks1167(output)) sb.Append(" → 命中「禁用后不可启用（1167）」：pnputil 报设备未连接，转②");
            if (DevNode.Started(st1)) { log = sb.ToString(); return true; }

            // ② CM_Enable_DevNode（devInst 优先用 SetupAPI PRESENT 枚举拿到的句柄；
            //    这台机上 CM_Locate 连在场设备都回 30，所以 PHANTOM 定位只当备选）
            uint inst = st1.DevInst;
            var locateRc = inst != 0 ? 0u : DevNodeLocatePhantom(instanceId, out inst);
            uint enableRc = uint.MaxValue;
            if (inst != 0) enableRc = DevNodeEnable(inst);
            var st2 = DevNode.Of(instanceId);
            sb.Append("；② CM_Enable_DevNode devInst=" + inst + "（来源=" + (st1.DevInst != 0 ? "SetupAPI PRESENT 枚举" : "CM_Locate(PHANTOM=0x1)") + "）locateRc=" + locateRc
                      + " enableRc=" + enableRc + " 复核: " + DevNode.Describe(st2));
            if (DevNode.Started(st2)) { log = sb.ToString(); return true; }

            // ③ 父节点重扫后再启用
            uint node = st2.DevInst != 0 ? st2.DevInst : inst;
            if (node != 0)
            {
                uint parent = 0;
                var parentRc = DevNodeParent(node, out parent);
                uint reenumRc = uint.MaxValue;
                if (parentRc == 0) reenumRc = DevNodeReenumerate(parent);
                System.Threading.Thread.Sleep(2000);
                var ok3 = Run("/enable-device \"" + instanceId + "\"", out output);
                var st3 = DevNode.Of(instanceId);
                sb.Append("；③ 父节点重扫 parentRc=" + parentRc + " reenumerateRc=" + reenumRc
                          + "，再 pnputil exit=" + (ok3 ? "0" : "非0") + "（" + Short(output) + "）复核: " + DevNode.Describe(st3));
                if (DevNode.Started(st3)) { log = sb.ToString(); return true; }
            }
            else
            {
                sb.Append("；③ 跳过：连 CM_Locate(PHANTOM=0x1) 都定位不到（locateRc=" + locateRc + "），无从重扫父节点");
            }

            log = sb.ToString();
            return false;
        }

        /// <summary>禁用：pnputil /disable-device 优先，失败重试一次，复核 problem=22；不强行写注册表也不做全局禁用。</summary>
        public static bool EnsureDisabled(string instanceId, out string log)
        {
            var sb = new StringBuilder();
            var st0 = DevNode.Of(instanceId);
            sb.Append("起始: " + DevNode.Describe(st0));
            for (int attempt = 1; attempt <= 2; attempt++)
            {
                string output;
                var ok = Run("/disable-device \"" + instanceId + "\"", out output);
                var st = DevNode.Of(instanceId);
                sb.Append("；pnputil 第 " + attempt + " 次 /disable-device exit=" + (ok ? "0" : "非0")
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
        private static extern uint CM_Get_Parent(out uint parent, uint devInst, uint flags);

        [DllImport("cfgmgr32.dll")]
        private static extern uint CM_Reenumerate_DevNode(uint devInst, uint flags);

        private static uint DevNodeLocatePhantom(string instanceId, out uint inst)
        {
            return CM_Locate_DevNode(out inst, instanceId, DevNode.CM_LOCATE_DEVNODE_PHANTOM);
        }

        private static uint DevNodeEnable(uint inst) { return CM_Enable_DevNode(inst, 0); }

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
            if (!string.IsNullOrEmpty(identity.DeviceInstanceIdFromRecord) &&
                !string.Equals(identity.DeviceInstanceIdFromRecord, hit.InstanceId, StringComparison.OrdinalIgnoreCase))
            {
                reason = "记录里的设备实例 " + identity.DeviceInstanceIdFromRecord + " 与本机按硬件 ID 枚举到的 "
                         + hit.InstanceId + " 对不上（不按序号猜，直接拒绝）";
                return null;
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

    internal static class Snapshot
    {
        internal sealed class Screen
        {
            public string Device;
            public int W, H, Hz, X, Y;
            public bool Primary;
        }

        private const uint ENUM_CURRENT_SETTINGS = 0xFFFFFFFF;
        private const int ENUM_DISPLAY_DEVICE_ATTACHED_TO_DESKTOP = 0x01;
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
            var list = new List<Screen>();
            for (uint i = 0; ; i++)
            {
                var dd = new DISPLAY_DEVICE { cb = (uint)Marshal.SizeOf(typeof(DISPLAY_DEVICE)) };
                if (!EnumDisplayDevices(null, i, ref dd, 0)) break;
                if ((dd.StateFlags & ENUM_DISPLAY_DEVICE_ATTACHED_TO_DESKTOP) == 0) continue;
                var dm = NewDevMode();
                if (!EnumDisplaySettings(dd.DeviceName, ENUM_CURRENT_SETTINGS, ref dm)) continue;
                list.Add(new Screen
                {
                    Device = dd.DeviceName,
                    W = (int)dm.dmPelsWidth,
                    H = (int)dm.dmPelsHeight,
                    Hz = (int)dm.dmDisplayFrequency,
                    X = dm.dmPositionX,
                    Y = dm.dmPositionY,
                    Primary = (dm.dmPositionX == 0 && dm.dmPositionY == 0)
                });
            }
            return list;
        }

        // 单行一条，字段用 | 分隔：screen=DISP|W|H|Hz|X|Y|primary
        public static string Serialize(List<Screen> screens, string deviceState, string lastEnd)
        {
            var sb = new StringBuilder();
            sb.AppendLine("at=" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
            sb.AppendLine("deviceState=" + deviceState);
            sb.AppendLine("lastEnd=" + lastEnd);
            foreach (var s in screens)
            {
                sb.AppendLine("screen=" + s.Device + "|" + s.W + "|" + s.H + "|" + s.Hz + "|" + s.X + "|" + s.Y + "|" + (s.Primary ? "primary" : "secondary"));
            }
            return sb.ToString();
        }

        public sealed class Data
        {
            public string At, DeviceState, LastEnd;
            public List<Screen> Screens = new List<Screen>();
        }

        public static Data Parse(string text)
        {
            var d = new Data();
            foreach (var raw in text.Split('\n'))
            {
                var line = raw.Trim();
                if (line.Length == 0) continue;
                var idx = line.IndexOf('=');
                if (idx <= 0) continue;
                var key = line.Substring(0, idx);
                var val = line.Substring(idx + 1);
                if (key == "at") d.At = val;
                else if (key == "deviceState") d.DeviceState = val;
                else if (key == "lastEnd") d.LastEnd = val;
                else if (key == "screen")
                {
                    var f = val.Split('|');
                    if (f.Length < 7) continue;
                    d.Screens.Add(new Screen
                    {
                        Device = f[0],
                        W = int.Parse(f[1]),
                        H = int.Parse(f[2]),
                        Hz = int.Parse(f[3]),
                        X = int.Parse(f[4]),
                        Y = int.Parse(f[5]),
                        Primary = f[6] == "primary"
                    });
                }
            }
            return d;
        }

        // 在交互会话里回放快照：分辨率、刷新率、位置、主屏标记。返回失败项列表（空 = 全部成功）
        public static List<string> Replay(Data snapshot)
        {
            var errors = new List<string>();
            var present = Capture().Select(s => s.Device).ToList();
            foreach (var s in snapshot.Screens)
            {
                if (!present.Contains(s.Device))
                {
                    errors.Add("屏幕不存在，跳过: " + s.Device);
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
                var rc = ChangeDisplaySettingsEx(s.Device, ref dm, IntPtr.Zero, flags, IntPtr.Zero);
                Log.Info("回放 " + s.Device + " → " + s.W + "x" + s.H + "@" + s.Hz + " @(" + s.X + "," + s.Y + ")"
                         + (s.Primary ? " primary" : "") + " rc=" + rc);
                if (rc != 0) errors.Add(s.Device + " rc=" + rc);
            }
            var apply = ChangeDisplaySettingsEx(null, IntPtr.Zero, IntPtr.Zero, 0, IntPtr.Zero);
            Log.Info("应用显示更改 rc=" + apply);
            if (apply != 0) errors.Add("apply rc=" + apply);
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
            string why;
            var target = Target.Resolve(out why);
            if (target == null)
            {
                Log.Error("拒绝动作 " + cmd + "：" + why + "（不会操作任何非我方设备）");
                // 记录在案但设备实际已经不在场（断开态/被移除）：启用类命令仍要把三条链路真跑一遍，
                // 拿到每一步的真实返回码，再如实报「断开状态，请跑安装器修复」——绝不当成功，也绝不静默。
                if (cmd == "enable_our_vdd" || (cmd == "set_topology" && fields.Length >= 3 && fields[2] == "extend"))
                {
                    var recorded = VddIdentity.Read().DeviceInstanceIdFromRecord;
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
                        return "OK|device=" + target.InstanceId + " hardware=" + target.HardwareIds
                               + " state=" + (DevNode.Started(st) ? "enabled" : (DevNode.Disabled(st) ? "disabled" : "disconnected"))
                               + " setupapiPresent=" + (st.Present ? "yes" : "no")
                               + " pnputilStatus=" + connLine + (disc ? "(1167)" : "")
                               + " problem=" + (st.Problem == uint.MaxValue ? "unreadable" : st.Problem.ToString())
                               + " monitor=" + ident.MonitorInstanceId
                               + " displayId=" + ident.MonitorDeviceInterfacePath()
                               + " hasSnapshot=" + File.Exists(AssistantService.SnapshotFile);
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
                            Log.Error("set_topology(only) 属于独占模式，本卡未开工资格，拒绝执行");
                            return "ERR|unsupported: 独占模式（only）未在本卡开工";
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
        public static readonly string TokenFile = Path.Combine(RootDir, "pipe.token");

        private IntPtr _pipe = IntPtr.Zero;
        private System.Threading.Thread _worker;

        protected override void OnStart(string[] args)
        {
            Log.Init(LogFile);
            Log.Info("服务启动：LocalSystem，仅本地命名管道 " + PipeName + "，不监听外部端口，ACL=SYSTEM+Administrators");
            try { SelfCheck(); }
            catch (Exception e)
            {
                Log.Error("启动自检恢复失败，服务拒绝启动（非零退出，绝不静默）: " + e.Message);
                Environment.Exit(2);
            }
            _pipe = SecurePipe.Create(PipeName);
            _worker = new System.Threading.Thread(PipeLoop) { IsBackground = true };
            _worker.Start();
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
        // 交互会话侧：采集快照并送到服务存储
        public static string Capture()
        {
            Log.Init(AssistantService.LogFile);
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
            Log.Info("交互会话采集快照：屏幕数=" + screens.Count + " 设备态=" + state);
            var reply = PipeCall("snapshot", Convert.ToBase64String(Encoding.UTF8.GetBytes(text)));
            Console.WriteLine(reply);
            return reply.StartsWith("OK") ? "OK" : reply;
        }

        // 交互会话侧：按服务里的快照回放分辨率/位置/主屏
        public static string ReplayFromSnapshot()
        {
            Log.Init(AssistantService.LogFile);
            var reply = PipeCall("get_snapshot", null);
            if (!reply.StartsWith("OK|"))
            {
                Log.Error("取快照失败: " + reply);
                return reply;
            }
            var text = Encoding.UTF8.GetString(Convert.FromBase64String(reply.Substring(3)));
            var data = SunMoonLink.VddAssistant.Snapshot.Parse(text);
            var errors = SunMoonLink.VddAssistant.Snapshot.Replay(data);
            if (errors.Count > 0)
            {
                Log.Error("显示回放有失败项: " + string.Join("; ", errors));
                return "ERR|replay: " + string.Join("; ", errors);
            }
            Console.WriteLine(PipeCall("mark_restored", null));
            Log.Info("显示回放完成，屏幕数=" + SunMoonLink.VddAssistant.Snapshot.Capture().Count);
            return "OK";
        }

        public static string SetMode(string device, int w, int h, int hz)
        {
            Log.Init(AssistantService.LogFile);
            var rc = SunMoonLink.VddAssistant.Snapshot.SetMode(device, w, h, hz);
            return rc == 0 ? "OK" : "ERR|rc=" + rc;
        }

        public static string ExtendRight(string device)
        {
            Log.Init(AssistantService.LogFile);
            var rc = SunMoonLink.VddAssistant.Snapshot.PlaceRightOfPrimary(device);
            return rc == 0 ? "OK" : "ERR|rc=" + rc;
        }

        public static string Dump()
        {
            Log.Init(AssistantService.LogFile);
            var screens = SunMoonLink.VddAssistant.Snapshot.Capture();
            Console.WriteLine("screens=" + screens.Count);
            foreach (var s in screens)
            {
                Console.WriteLine("screen=" + s.Device + " " + s.W + "x" + s.H + "@" + s.Hz
                                  + " pos=(" + s.X + "," + s.Y + ")" + (s.Primary ? " primary" : " secondary"));
            }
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
                                return InSession.ReplayFromSnapshot() == "OK" ? 0 : 1;
                            case "dump":
                                return InSession.Dump() == "OK" ? 0 : 1;
                            case "set-mode":
                                // set-mode <display> <w> <h> <hz>
                                if (args.Length < 6) return 3;
                                return InSession.SetMode(args[2], int.Parse(args[3]), int.Parse(args[4]), int.Parse(args[5])) == "OK" ? 0 : 1;
                            case "extend-right":
                                if (args.Length < 3) return 3;
                                return InSession.ExtendRight(args[2]) == "OK" ? 0 : 1;
                            default:
                                Console.WriteLine("用法: --in-session snapshot|replay|set-mode|extend-right");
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




