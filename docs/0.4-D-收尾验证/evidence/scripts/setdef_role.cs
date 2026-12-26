using System; using System.Runtime.InteropServices;
class P {
 [ComImport, Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")] class PolicyConfigClient { }
 [ComImport, Guid("f8679f50-850a-41cf-9c72-430f290290c8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IPolicyConfig {
  int GetMixFormat(IntPtr a, IntPtr b); int GetDeviceFormat(IntPtr a, int b, IntPtr c); int ResetDeviceFormat(IntPtr a); int SetDeviceFormat(IntPtr a, IntPtr b, IntPtr c);
  int GetProcessingPeriod(IntPtr a, int b, IntPtr c, IntPtr d); int SetProcessingPeriod(IntPtr a, IntPtr b); int GetShareMode(IntPtr a, IntPtr b); int SetShareMode(IntPtr a, IntPtr b);
  int GetPropertyValue(IntPtr a, IntPtr b, IntPtr c); int SetPropertyValue(IntPtr a, IntPtr b, IntPtr c);
  int SetDefaultEndpoint(IntPtr id, int role); int SetEndpointVisibility(IntPtr id, int visible);
 }
 static void Main(string[] a) {
  // 用法: setdef_role.exe <endpointId> <role 0=console 1=multimedia 2=communications>
  try {
   IPolicyConfig pc = (IPolicyConfig)(new PolicyConfigClient());
   IntPtr pid = Marshal.StringToHGlobalUni(a[0]);
   int role = int.Parse(a[1]);
   int hr = pc.SetDefaultEndpoint(pid, role);
   Console.WriteLine("SetDefaultEndpoint(" + a[0] + ", role=" + role + ") hr=0x" + hr.ToString("X8"));
  } catch (Exception e) { Console.WriteLine("EX: " + e.GetType().FullName + ": " + e.Message); }
 }
}
