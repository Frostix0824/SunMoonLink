// SunMoonLink 虚拟显示特权助手（0.3-41 第 2 步原型）
// 形态：LocalSystem 本地服务 + 本地命名管道（不监听任何外部端口，管道 ACL 只放行 SYSTEM / Administrators）
// 职责：按记录 + 硬件 ID 认设备 → enable / disable → 快照 / 恢复
// 硬规则：动作前打印目标（设备实例路径 + 硬件 ID + 记录来源）；非我方设备立即拒绝并记日志；禁止按 ROOT\DISPLAY\000N 序号定位
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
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
            Directory.CreateDirectory(Path.GetDirectoryName(_file));
        }

        public static void Write(string level, string message)
        {
            var line = string.Format("[{0:yyyy-MM-dd HH:mm:ss.fff}] [{1}] {2}", DateTime.Now, level, message);
            lock (_lock)
            {
                try { File.AppendAllText(_file, line + Environment.NewLine, Encoding.UTF8); } catch { }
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
    }

    internal static class DeviceEnum
    {
        private const uint DIGCF_PRESENT = 0x02;
        private const uint DIGCF_ALLCLASSES = 0x04;
        private const uint SPDRP_HARDWAREID = 0x00000001;

        [StructLayout(LayoutKind.Sequential)]
        private struct SP_DEVINFO_DATA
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

        public sealed class Found
        {
            public string InstanceId;
            public string HardwareIds;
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
                    result.Add(new Found { InstanceId = sb.ToString(), HardwareIds = hw });
                }
            }
            finally
            {
                SetupDiDestroyDeviceInfoList(set);
            }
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
            p.WaitForExit(30000);
            return p.ExitCode == 0;
        }
    }

    internal sealed class Target
    {
        public string InstanceId;
        public string HardwareIds;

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

            var target = new Target { InstanceId = matches[0].InstanceId, HardwareIds = matches[0].HardwareIds };

            if (!string.IsNullOrEmpty(identity.DeviceInstanceIdFromRecord) &&
                !string.Equals(identity.DeviceInstanceIdFromRecord, target.InstanceId, StringComparison.OrdinalIgnoreCase))
            {
                reason = "记录里的设备实例 " + identity.DeviceInstanceIdFromRecord + " 与本机按硬件 ID 枚举到的 "
                         + target.InstanceId + " 对不上（不按序号猜，直接拒绝）";
                return null;
            }
            if (!target.HardwareIds.ToUpperInvariant().Contains(VddIdentity.AdapterHardwareId.ToUpperInvariant()))
            {
                reason = "设备硬件 ID [" + target.HardwareIds + "] 不含 " + VddIdentity.AdapterHardwareId + "（记录硬件ID=" + identity.HardwareMarker + "）";
                return null;
            }

            Log.Info("动作目标: 设备实例路径=" + target.InstanceId + " 硬件ID=" + target.HardwareIds
                     + " 记录来源=" + VddIdentity.RecordSource + "（记录显示器=" + identity.MonitorInstanceId + "）");
            return target;
        }
    }

    internal static class Snapshot
    {
        public sealed class Display
        {
            public string Device;
            public int Width, Height, Refresh, X, Y;
            public bool Primary;
        }

        private const uint ENUM_CURRENT_SETTINGS = 0xFFFFFFFF;
        private const int ENUM_DISPLAY_DEVICE_ATTACHED_TO_DESKTOP = 0x01;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct DISPLAY_DEVICE
        {
            public uint cb;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceString;
            public uint StateFlags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceID;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceKey;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct DEVMODE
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

        public static List<Display> Capture()
        {
            var list = new List<Display>();
            for (uint i = 0; ; i++)
            {
                var dd = new DISPLAY_DEVICE { cb = (uint)Marshal.SizeOf(typeof(DISPLAY_DEVICE)) };
                if (!EnumDisplayDevices(null, i, ref dd, 0)) break;
                if ((dd.StateFlags & ENUM_DISPLAY_DEVICE_ATTACHED_TO_DESKTOP) == 0) continue;
                var dm = new DEVMODE { dmSize = (ushort)Marshal.SizeOf(typeof(DEVMODE)) };
                if (!EnumDisplaySettings(dd.DeviceName, ENUM_CURRENT_SETTINGS, ref dm)) continue;
                list.Add(new Display
                {
                    Device = dd.DeviceName,
                    Width = (int)dm.dmPelsWidth,
                    Height = (int)dm.dmPelsHeight,
                    Refresh = (int)dm.dmDisplayFrequency,
                    X = dm.dmPositionX,
                    Y = dm.dmPositionY,
                    Primary = (dm.dmPositionX == 0 && dm.dmPositionY == 0)
                });
            }
            return list;
        }

        public static string Serialize(List<Display> displays, string deviceState, string lastEnd)
        {
            var sb = new StringBuilder();
            sb.Append("{");
            sb.Append("\"at\":\"" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "\",");
            sb.Append("\"deviceState\":\"" + deviceState + "\",");
            sb.Append("\"lastEnd\":\"" + lastEnd + "\",");
            sb.Append("\"displays\":[");
            for (int i = 0; i < displays.Count; i++)
            {
                if (i > 0) sb.Append(",");
                var d = displays[i];
                sb.Append("{\"device\":\"" + d.Device + "\",\"w\":" + d.Width + ",\"h\":" + d.Height
                          + ",\"refresh\":" + d.Refresh + ",\"x\":" + d.X + ",\"y\":" + d.Y
                          + ",\"primary\":" + (d.Primary ? "true" : "false") + "}");
            }
            sb.Append("]}");
            return sb.ToString();
        }
    }

    // Win32 命名管道（带 SDDL ACL）：只放行 SYSTEM 与 Administrators
    internal sealed class SecurePipe
    {
        private const uint PIPE_ACCESS_DUPLEX = 0x00000003;
        private const uint FILE_FLAG_OVERLAPPED = 0;
        private const uint PIPE_TYPE_BYTE = 0;
        private const uint PIPE_READMODE_BYTE = 0;
        private const uint PIPE_WAIT = 0;
        private const uint PIPE_UNLIMITED_INSTANCES = 255;
        private const uint GENERIC_READ = 0x80000000;
        private const uint GENERIC_WRITE = 0x40000000;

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
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT, PIPE_UNLIMITED_INSTANCES, 4096, 4096, 0, ref sa);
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
            var buffer = new byte[4096];
            uint read;
            if (!ReadFile(handle, buffer, (uint)buffer.Length, out read, IntPtr.Zero))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "读管道失败");
            var request = Encoding.UTF8.GetString(buffer, 0, (int)read).Trim();

            var reply = Handle(request);
            var bytes = Encoding.UTF8.GetBytes(reply);
            uint written;
            WriteFile(handle, bytes, (uint)bytes.Length, out written, IntPtr.Zero);
            FlushFileBuffers(handle);
            DisconnectNamedPipe(handle);
            return reply;
        }

        public static void Close(IntPtr handle) { CloseHandle(handle); }

        private static string Handle(string request) { return Dispatcher.Handle(request); }
    }

    internal static class Dispatcher
    {
        public static string Handle(string request)
        {
            Log.Info("收到请求: " + request);
            var token = File.Exists(AssistantService.TokenFile)
                ? File.ReadAllText(AssistantService.TokenFile, Encoding.UTF8).Trim() : "";
            var fields = request.Split('|');
            if (fields.Length < 2 || fields[1] != token)
            {
                Log.Error("请求被拒绝：令牌不符");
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
                    return "OK|device=" + target.InstanceId + " hardware=" + target.HardwareIds
                           + " screensInSession0=" + Snapshot.Capture().Count;
                case "snapshot":
                    {
                        Directory.CreateDirectory(AssistantService.RootDir);
                        // 服务在 session 0，看不到桌面；真实快照由交互会话里的调用方提供（cmd|token|<base64 json>）
                        var payload = fields.Length >= 3 && fields[2].Length > 0
                            ? Encoding.UTF8.GetString(Convert.FromBase64String(fields[2])) : "";
                        string text;
                        if (payload.Length == 0)
                        {
                            var self = Snapshot.Capture();
                            Log.Warn("快照请求未带会话内数据，服务在 session 0 自行采集（屏幕数=" + self.Count + "，仅供参考）");
                            text = Snapshot.Serialize(self, "unknown", "dirty");
                        }
                        else
                        {
                            text = payload.Replace("\"lastEnd\":\"clean\"", "\"lastEnd\":\"dirty\"");
                            if (!text.Contains("lastEnd")) text = text.Insert(text.Length - 1, ",\"lastEnd\":\"dirty\"");
                            Log.Info("快照来自交互会话调用方，已落盘: " + AssistantService.SnapshotFile);
                        }
                        File.WriteAllText(AssistantService.SnapshotFile, text, Encoding.UTF8);
                        return "OK|saved";
                    }
                case "enable":
                    {
                        Directory.CreateDirectory(AssistantService.RootDir);
                        if (!File.Exists(AssistantService.SnapshotFile))
                        {
                            Log.Warn("enable 前没有会话前快照（调用方未先发 snapshot）");
                            File.WriteAllText(AssistantService.SnapshotFile,
                                Snapshot.Serialize(Snapshot.Capture(), "disabled", "dirty"), Encoding.UTF8);
                        }
                        else
                        {
                            AssistantService.MarkDirty();
                            Log.Info("enable 前已把会话前快照标记为 dirty（未正常结束），异常中断时自检能发现");
                        }
                        string output;
                        if (!PnP.Run("/enable-device \"" + target.InstanceId + "\"", out output))
                        {
                            Log.Error("enable 失败: " + output);
                            return "ERR|pnputil:" + output;
                        }
                        Log.Info("enable 完成: " + target.InstanceId);
                        return "OK|enabled " + target.InstanceId;
                    }
                case "disable":
                    {
                        string output;
                        if (!PnP.Run("/disable-device \"" + target.InstanceId + "\"", out output))
                        {
                            Log.Error("disable 失败: " + output);
                            return "ERR|pnputil:" + output;
                        }
                        AssistantService.MarkClean();
                        Log.Info("disable 完成: " + target.InstanceId);
                        return "OK|disabled " + target.InstanceId;
                    }
                case "restore":
                    {
                        if (!AssistantService.Restore(out why))
                        {
                            Log.Error("restore 失败: " + why);
                            return "ERR|" + why;
                        }
                        AssistantService.MarkClean();
                        return "OK|restored";
                    }
                default:
                    return "ERR|unknown command";
            }
        }
    }

    internal sealed class AssistantService : ServiceBase
    {
        public new const string ServiceName = "SMLVddAssistant";
        public const string PipeName = "SunMoonLink.VddAssistant";
        public static readonly string RootDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "SunMoonLink", "VddAssistant");
        public static readonly string SnapshotFile = Path.Combine(RootDir, "session-snapshot.json");
        public static readonly string LogFile = Path.Combine(RootDir, "assistant.log");
        public static readonly string TokenFile = Path.Combine(RootDir, "pipe.token");

        private IntPtr _pipe = IntPtr.Zero;
        private System.Threading.Thread _worker;

        protected override void OnStart(string[] args)
        {
            // 0.3-41 原型：服务带自己的 flag 文件，服务管理器用 --service 启动
            Log.Init(LogFile);
            Log.Info("服务启动：LocalSystem，仅本地命名管道 " + PipeName + "，不监听外部端口，ACL=SYSTEM+Administrators");

            try
            {
                SelfCheck();
            }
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
            Log.Info("服务停止（管道线程可能阻塞在 ConnectNamedPipe，直接结束进程，SCM 会记录已停止）");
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
            if (text.Contains("\"lastEnd\":\"clean\"")) { Log.Info("启动自检：上次正常结束，无残留"); return; }
            Log.Warn("启动自检：发现异常残留快照，开始恢复 → " + SnapshotFile);
            string why;
            if (!Restore(out why))
                throw new InvalidOperationException("恢复失败: " + why);
            MarkClean();
            Log.Info("启动自检恢复完成，已标记为正常结束");
        }

        public static void MarkDirty()
        {
            if (!File.Exists(SnapshotFile)) return;
            var text = File.ReadAllText(SnapshotFile, Encoding.UTF8);
            text = System.Text.RegularExpressions.Regex.Replace(text, "\"lastEnd\":\"[^\"]*\"", "\"lastEnd\":\"dirty\"");
            File.WriteAllText(SnapshotFile, text, Encoding.UTF8);
        }

        public static void MarkClean()
        {
            if (!File.Exists(SnapshotFile)) return;
            var text = File.ReadAllText(SnapshotFile, Encoding.UTF8);
            text = System.Text.RegularExpressions.Regex.Replace(text, "\"lastEnd\":\"[^\"]*\"", "\"lastEnd\":\"clean\"");
            File.WriteAllText(SnapshotFile, text, Encoding.UTF8);
        }

        public static bool Restore(out string why)
        {
            why = "";
            try
            {
                var displays = Snapshot.Capture();
                var identity = VddIdentity.Read();
                if (!identity.RecordFound || !string.Equals(identity.Stage, "installed", StringComparison.OrdinalIgnoreCase))
                {
                    why = "记录不可用（found=" + identity.RecordFound + " stage=" + identity.Stage + "），无法确认设备归属";
                    return false;
                }
                var ours = DeviceEnum.ByHardwareId(VddIdentity.AdapterHardwareId);
                if (ours.Count > 1) { why = "枚举到我方设备多于 1 块，拒绝猜测"; return false; }
                Log.Info("恢复：当前屏幕数=" + displays.Count + "，我方 VDD 设备数=" + ours.Count
                         + "（原型只做设备回禁用 + 状态记录，拓扑重建留给正式实现）");
                if (ours.Count == 1)
                {
                    string output;
                    if (!PnP.Run("/disable-device \"" + ours[0].InstanceId + "\"", out output))
                    {
                        // 已经禁用时 pnputil 会报错，这不是失败
                        Log.Warn("恢复时 disable 返回: " + output);
                    }
                }
                return true;
            }
            catch (Exception e) { why = e.Message; return false; }
        }

        public static void RunInteractive()
        {
            Log.Init(LogFile);
            Log.Info("交互模式（与服务工作体相同，用于原型调试）");
            SelfCheck();
            var pipe = SecurePipe.Create(PipeName);
            while (true) { try { SecurePipe.ServeOnce(pipe); } catch (Exception e) { Log.Error("管道异常: " + e.Message); } }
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
            RunSc("stop " + AssistantService.ServiceName, out output);
            RunSc("delete " + AssistantService.ServiceName, out output);
            // sc 要求 binPath= 之后整段是一个参数，内含引号需再套一层
            var binArg = "\"\\\"" + ExePath + "\\\" --service\"";
            var code = RunSc("create " + AssistantService.ServiceName + " binPath= " + binArg
                             + " start= auto obj= LocalSystem", out output);
            Console.WriteLine("sc create: " + output);
            if (code != 0) return code;

            using (var key = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Services\" + AssistantService.ServiceName, true))
            {
                if (key != null) key.SetValue("DisplayName", "SunMoonLink 虚拟显示助手（原型）", RegistryValueKind.String);
            }

            RunSc("start " + AssistantService.ServiceName, out output);
            Console.WriteLine("sc start: " + output);
            return 0;
        }

        private static int Uninstall()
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

            var svc = ServiceController.GetServices().FirstOrDefault(s => s.ServiceName == AssistantService.ServiceName);
            if (svc != null) failed.Add("服务仍存在: " + AssistantService.ServiceName);

            if (failed.Count > 0)
            {
                Console.WriteLine("卸载未干净：" + string.Join(" | ", failed));
                return 2;
            }
            Console.WriteLine("卸载完成：服务已删除、快照目录已删、记录已删");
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
                    return Uninstall();
                case "--console":
                    AssistantService.RunInteractive();
                    return 0;
                default:
                    Console.WriteLine("用法: VddAssistant.exe --service | --install | --uninstall | --console");
                    return 0;
            }
        }
    }
}

