// devwatch: 轮询三个角色的默认播放设备，变化时带本地时间戳追加写入 out 文件
// 用法: devwatch.exe <out.tsv> <seconds> [interval_ms]
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

class DevWatch {
 [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorComObject { }
 [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IMMDeviceEnumerator {
  int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
  int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
 }
 [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IMMDevice {
  int Activate(ref Guid iid, uint clsCtx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object i);
  int OpenPropertyStore(uint access, out IPropertyStore props);
  int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
  int GetState(out uint state);
 }
 [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IPropertyStore {
  int GetCount(out uint c); int GetAt(uint i, out PROPERTYKEY k); int GetValue(ref PROPERTYKEY k, out PROPVARIANT v);
 }
 [StructLayout(LayoutKind.Sequential)] struct PROPERTYKEY { public Guid fmtid; public uint pid; }
 [StructLayout(LayoutKind.Sequential)] struct PROPVARIANT { public ushort vt, r1, r2, r3; public IntPtr p; public int p2; }

 static string Friendly(IMMDevice d) {
  IPropertyStore ps; d.OpenPropertyStore(0, out ps); PROPERTYKEY k; k.fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"); k.pid = 14; PROPVARIANT v; ps.GetValue(ref k, out v);
  return v.vt == 31 ? Marshal.PtrToStringUni(v.p) : "(vt=" + v.vt + ")";
 }
 static string Query(IMMDeviceEnumerator en, int role, out string id) {
  IMMDevice dd;
  int hr = en.GetDefaultAudioEndpoint(0, role, out dd);
  if (hr != 0) { id = "-"; return "<none:0x" + hr.ToString("X8") + ">"; }
  dd.GetId(out id);
  return Friendly(dd);
 }
 static void Main(string[] a) {
  string outFile = a[0]; double secs = double.Parse(a[1]); int interval = a.Length > 2 ? int.Parse(a[2]) : 100;
  IMMDeviceEnumerator en = (IMMDeviceEnumerator)new MMDeviceEnumeratorComObject();
  var sw = System.Diagnostics.Stopwatch.StartNew();
  string last = null;
  using (var w = new StreamWriter(new FileStream(outFile, FileMode.Append, FileAccess.Write, FileShare.ReadWrite), new System.Text.UTF8Encoding(false))) {
   w.AutoFlush = true;
   while (sw.Elapsed.TotalSeconds < secs) {
    string id;
    string c = Query(en, 0, out id);
    string m = Query(en, 1, out id);
    string cm = Query(en, 2, out id);
    string line = c + "\t" + m + "\t" + cm + "\t" + id;
    if (line != last) {
     last = line;
     w.WriteLine(DateTime.Now.ToString("HH:mm:ss.fff") + "\t" + DateTime.Now.Ticks + "\t" + line);
    }
    Thread.Sleep(interval);
   }
  }
 }
}
