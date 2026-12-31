param([string]$Target='192.168.31.178',[int]$Port=9,[int]$Seconds=12,[int]$Threads=4)
Add-Type -TypeDefinition @'
using System;
using System.Net;
using System.Net.Sockets;
using System.Threading;
public class UdpStress {
  public static long Sent = 0;
  public static void Run(string host, int port, int seconds, int threads) {
    var ep = new IPEndPoint(IPAddress.Parse(host), port);
    var ths = new Thread[threads];
    for (int i = 0; i < threads; i++) {
      ths[i] = new Thread(() => {
        try {
          var c = new UdpClient();
          c.Client.SendBufferSize = 1 << 20;
          var buf = new byte[60000];
          new Random().NextBytes(buf);
          var until = DateTime.UtcNow.AddSeconds(seconds);
          while (DateTime.UtcNow < until) {
            try { c.Send(buf, buf.Length, ep); Interlocked.Add(ref Sent, buf.Length); } catch { }
          }
          c.Close();
        } catch { }
      });
      ths[i].IsBackground = true;
      ths[i].Start();
    }
    foreach (var t in ths) t.Join();
  }
}
'@
[UdpStress]::Run($Target, $Port, $Seconds, $Threads)
"sent bytes: $([UdpStress]::Sent)"
