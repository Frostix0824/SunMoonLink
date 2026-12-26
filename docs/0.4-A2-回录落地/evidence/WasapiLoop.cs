using System; using System.IO; using System.Threading; using System.Runtime.InteropServices;
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator {}
[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IMMDeviceEnumerator {
 [PreserveSig] int EnumAudioEndpoints(int dataFlow,int stateMask,out IntPtr devices);
 [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow,int role,out IMMDevice device);
 [PreserveSig] int GetDevice(string id,out IMMDevice device);
 [PreserveSig] int RegisterEndpointNotificationCallback(IntPtr cb);
 [PreserveSig] int UnregisterEndpointNotificationCallback(IntPtr cb);
}
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IMMDevice {
 [PreserveSig] int Activate(ref Guid iid,uint clsCtx,IntPtr actParams,out IntPtr pp);
 [PreserveSig] int OpenPropertyStore(uint access,out IPropertyStore ps);
 [PreserveSig] int GetId(out IntPtr id);
 [PreserveSig] int GetState(out uint state);
}
[ComImport, Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IPropertyStore {
 [PreserveSig] int GetCount(out uint c);
 [PreserveSig] int GetAt(uint i,out PROPERTYKEY k);
 [PreserveSig] int GetValue(ref PROPERTYKEY k,out PV v);
}
[StructLayout(LayoutKind.Sequential)] struct PROPERTYKEY { public Guid fmtid; public uint pid; }
[StructLayout(LayoutKind.Sequential)] struct PV { public ushort vt; public ushort a,b,c; public IntPtr p; public IntPtr p2; }
[ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IAudioClient {
 [PreserveSig] int Initialize(int shareMode,uint streamFlags,long bufDur,long period,IntPtr fmt,IntPtr sessionGuid);
 [PreserveSig] int GetBufferSize(out uint frames);
 [PreserveSig] int GetStreamLatency(out long lat);
 [PreserveSig] int GetCurrentPadding(out uint pad);
 [PreserveSig] int IsFormatSupported(int shareMode,IntPtr fmt,out IntPtr closest);
 [PreserveSig] int GetMixFormat(out IntPtr fmt);
 [PreserveSig] int GetDevicePeriod(out long defPer,out long minPer);
 [PreserveSig] int Start();
 [PreserveSig] int Stop();
 [PreserveSig] int Reset();
 [PreserveSig] int SetEventHandle(IntPtr ev);
 [PreserveSig] int GetService(ref Guid iid,out IntPtr pp);
}
[ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IAudioCaptureClient {
 [PreserveSig] int GetBuffer(out IntPtr ppData,out uint frames,out uint flags,out ulong devPos,out ulong qpcPos);
 [PreserveSig] int ReleaseBuffer(uint frames);
 [PreserveSig] int GetNextPacketSize(out uint frames);
}
class WasapiLoop {
 [StructLayout(LayoutKind.Sequential)] struct WFORMAT { public ushort tag, ch; public uint sr, avg; public ushort align, bits, cb; }
 static string DevName(IMMDevice dev){ try{ IntPtr pid; dev.GetId(out pid); IPropertyStore ps; dev.OpenPropertyStore(0,out ps); PROPERTYKEY k=new PROPERTYKEY(); k.fmtid=new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"); k.pid=2; PV v; ps.GetValue(ref k,out v); return v.vt==31?Marshal.PtrToStringUni(v.p):"?"; }catch{return "?";} }
 static void Main(string[] a){
  double sec=double.Parse(a[0]); string outPath=a[1]; string metaPath=outPath+".meta.txt";
  var e=(IMMDeviceEnumerator)new MMDeviceEnumerator(); IMMDevice dev; int hr=e.GetDefaultAudioEndpoint(0,0,out dev); if(hr!=0) throw new Exception("default hr="+hr);
  Guid iid=new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"); IntPtr p; hr=dev.Activate(ref iid,23,IntPtr.Zero,out p); if(hr!=0) throw new Exception("Activate hr="+hr.ToString("X"));
  var ac=(IAudioClient)Marshal.GetTypedObjectForIUnknown(p,typeof(IAudioClient));
  IntPtr fmt; hr=ac.GetMixFormat(out fmt); if(hr!=0) throw new Exception("GetMixFormat hr="+hr.ToString("X"));
  WFORMAT wf=(WFORMAT)Marshal.PtrToStructure(fmt,typeof(WFORMAT));
  int ch=wf.ch, bits=wf.bits; uint sr=wf.sr; int bytesPerFrame=(wf.align>0?wf.align:(ch*(bits/8)));
  hr=ac.Initialize(0,0x00020000,2000000,0,fmt,IntPtr.Zero); if(hr!=0) throw new Exception("Initialize loopback hr="+hr.ToString("X"));
  Guid iidCap=new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"); IntPtr pcap; hr=ac.GetService(ref iidCap,out pcap); if(hr!=0) throw new Exception("GetService hr="+hr.ToString("X"));
  var cap=(IAudioCaptureClient)Marshal.GetTypedObjectForIUnknown(pcap,typeof(IAudioCaptureClient));
  long startTicks=DateTime.UtcNow.Ticks;
  hr=ac.Start(); if(hr!=0) throw new Exception("Start hr="+hr.ToString("X"));
  var fs=new FileStream(outPath,FileMode.Create,FileAccess.Write); long totalFrames=0, silentFrames=0, packets=0, flagDataDisc=0; byte[] zero=new byte[bytesPerFrame*4096];
  DateTime deadline=DateTime.UtcNow.AddSeconds(sec); var sw=System.Diagnostics.Stopwatch.StartNew();
  while(DateTime.UtcNow<deadline || sw.ElapsedMilliseconds < sec*1000){
    uint nxt; hr=cap.GetNextPacketSize(out nxt);
    if(hr==0 && nxt>0){
      while(nxt>0){
        IntPtr data; uint nf, flags; ulong dp,qp; hr=cap.GetBuffer(out data,out nf,out flags,out dp,out qp);
        if(hr!=0) break;
        if(nf>0){ long bytes=(long)nf*bytesPerFrame; if((flags&2)!=0){ silentFrames+=nf; long rem=bytes; while(rem>0){ int k=(int)Math.Min(rem,zero.Length); fs.Write(zero,0,k); rem-=k; } } else { byte[] tmp=new byte[bytes]; Marshal.Copy(data,tmp,0,(int)bytes); fs.Write(tmp,0,(int)bytes); if((flags&4)!=0) flagDataDisc++; } totalFrames+=nf; packets++; }
        cap.ReleaseBuffer(nf);
        hr=cap.GetNextPacketSize(out nxt); if(hr!=0) break;
      }
    }
    Thread.Sleep(3);
  }
  ac.Stop(); fs.Flush(); fs.Close();
  string meta="device="+DevName(dev)+"\r\nformat_tag="+wf.tag+" ch="+ch+" sr="+sr+" bits="+bits+" blockAlign="+wf.align+" bytesPerFrame="+bytesPerFrame+"\r\nbuffer_duration_hns=2000000 streamFlags=0x20000(LOOPBACK)\r\npackets="+packets+" totalFrames="+totalFrames+" silentFrames="+silentFrames+" dataDisc_packets="+flagDataDisc+"\r\ndur="+(totalFrames/(double)sr).ToString("F3")+" start_utc_ticks="+startTicks+" start_utc="+new DateTime(startTicks,DateTimeKind.Utc).ToString("o")+"\r\n";
  File.WriteAllText(metaPath,meta); Console.Write(meta);
 }
}
