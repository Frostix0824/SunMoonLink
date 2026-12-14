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
        }

        public static List<Found> ByHardwareId(string adapterHardwareId)
        {
            var result = new List<Found>();
            IntPtr set = SetupDiGetClassDevs(IntPtr.Zero, null, IntPtr.Zero, DIGCF_PRESENT | DIGCF_ALLCLASSES);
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
                    result.Add(new Found { InstanceId = sb.ToString(), HardwareIds = hw, DevInst = data.DevInst, Disabled = disabled });
                }
            }
            finally { SetupDiDestroyDeviceInfoList(set); }
            return result;
        }
    }

    internal static class PnP
    {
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
    }

    internal sealed class Target
    {
        public string InstanceId;
        public string HardwareIds;
        public bool Disabled;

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
            if (matches.Count == 0)
            {
                reason = "按硬件 ID " + VddIdentity.AdapterHardwareId + " 枚举不到设备（记录硬件ID=" + identity.HardwareMarker + "）";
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

            Log.Info("动作目标: 设备实例路径=" + hit.InstanceId + " 硬件ID=" + hit.HardwareIds
                     + " 记录来源=" + VddIdentity.RecordSource + "（记录显示器=" + identity.MonitorInstanceId
                     + "，当前" + (hit.Disabled ? "已禁用" : "已启用") + "）");
            return new Target { InstanceId = hit.InstanceId, HardwareIds = hit.HardwareIds, Disabled = hit.Disabled };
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
                return "ERR|" + why;
            }

            switch (cmd)
            {
                case "status":
                    {
                        var ident = VddIdentity.Read();
                        return "OK|device=" + target.InstanceId + " hardware=" + target.HardwareIds
                               + " state=" + (target.Disabled ? "disabled" : "enabled")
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
                        if (!target.Disabled)
                        {
                            Log.Info("enable_our_vdd：本来就是启用状态，幂等返回");
                            return "OK|already enabled " + target.InstanceId;
                        }
                        if (File.Exists(AssistantService.SnapshotFile)) AssistantService.MarkDirty();
                        else Log.Warn("enable 前没有会话前快照（调用方未先发 snapshot）");
                        string output;
                        if (!PnP.Run("/enable-device \"" + target.InstanceId + "\"", out output))
                        {
                            Log.Error("enable_our_vdd 失败: " + output);
                            return "ERR|pnputil:" + output;
                        }
                        Log.Info("enable_our_vdd 完成: " + target.InstanceId);
                        return "OK|enabled " + target.InstanceId;
                    }
                case "disable_our_vdd":
                    {
                        if (target.Disabled)
                        {
                            Log.Info("disable_our_vdd：本来就是禁用状态，幂等返回");
                            return "OK|already disabled " + target.InstanceId;
                        }
                        string output;
                        if (!PnP.Run("/disable-device \"" + target.InstanceId + "\"", out output))
                        {
                            Log.Error("disable_our_vdd 失败: " + output);
                            return "ERR|pnputil:" + output;
                        }
                        Log.Info("disable_our_vdd 完成: " + target.InstanceId);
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
                            if (target.Disabled)
                            {
                                string output;
                                if (!PnP.Run("/enable-device \"" + target.InstanceId + "\"", out output))
                                    return "ERR|pnputil:" + output;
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
                if (ours.Count != 1) { why = "枚举到我方设备数量=" + ours.Count + "（必须恰好 1 块），拒绝猜测"; return false; }
                var data = Snapshot.Parse(File.ReadAllText(SnapshotFile, Encoding.UTF8));
                var wantEnabled = data.DeviceState == "enabled";
                var isDisabled = ours[0].Disabled;
                if (wantEnabled == !isDisabled)
                {
                    Log.Info("设备态已与快照一致（快照=" + data.DeviceState + "，当前=" + (isDisabled ? "disabled" : "enabled") + "）");
                    return true;
                }
                string output;
                if (wantEnabled)
                {
                    if (!PnP.Run("/enable-device \"" + ours[0].InstanceId + "\"", out output)) { why = "enable 失败: " + output; return false; }
                }
                else
                {
                    if (!PnP.Run("/disable-device \"" + ours[0].InstanceId + "\"", out output)) { why = "disable 失败: " + output; return false; }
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




