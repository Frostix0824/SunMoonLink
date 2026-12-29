param([int]$Ms = 1500, [string]$Out = 'C:\Windows\Temp\keymon064.txt')
Add-Type @'
using System;using System.Runtime.InteropServices;using System.Threading;
public class KeyMon064B {
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
  public static string Run(int ms){
    var sb=new System.Text.StringBuilder(); string prev=""; var sw=System.Diagnostics.Stopwatch.StartNew();
    while(sw.ElapsedMilliseconds<ms){
      string cur="";
      foreach(var kv in new (int,string)[]{(0x11,"CTRL"),(0x12,"ALT"),(0x0D,"ENTER"),(0x5B,"WIN")}){ bool d=(GetAsyncKeyState(kv.Item1)&0x8000)!=0; if(d) cur+=kv.Item2+","; }
      if(cur!=prev){ sb.Append(sw.ElapsedMilliseconds+"ms:["+cur+"] "); prev=cur; }
      Thread.Sleep(3);
    }
    return sb.ToString();
  }
}
'@
[KeyMon064B]::Run($Ms) | Set-Content -LiteralPath $Out -Encoding ascii
