import sys, wave, numpy as np
path=sys.argv[1]; FS=48000
w=wave.open(path,'rb'); ch=w.getnchannels(); n=w.getnframes()
raw=w.readframes(n); w.close()
x=np.frombuffer(raw,dtype='<i2').astype(np.float32)/32768.0
if ch==2: x=x.reshape(-1,2).mean(axis=1)
amp=float(np.percentile(np.abs(x),99.95))
nat=amp*2*np.pi*660.0/FS
dx=np.abs(np.diff(x))
print("peak-ish amp=%.4f natural slope=%.5f 2x=%.5f n=%.2fs"%(amp,nat,2*nat,len(x)/FS))
th=2*nat
idx=np.where(dx>th)[0]
print("samples over 2x natural: %d"%len(idx))
# 聚类成事件（间隔 > 20ms 视为不同事件）
if len(idx):
    groups=[]; cur=[idx[0]]
    for i in idx[1:]:
        if i-cur[-1] > int(0.02*FS): groups.append(cur); cur=[i]
        else: cur.append(i)
    groups.append(cur)
    print("events: %d"%len(groups))
    for g in groups[:40]:
        print("  t=%.4f  max dx=%.4f (%.1fx)  n=%d"%(g[0]/FS, dx[g].max(), dx[g].max()/nat, len(g)))
