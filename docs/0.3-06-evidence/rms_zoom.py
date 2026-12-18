import sys, wave, numpy as np
w=wave.open(sys.argv[1],'rb'); n=w.getnframes(); FS=48000
w.setpos(int(254*FS)); raw=w.readframes(int(16*FS)); w.close()
x=np.frombuffer(raw,dtype='<i2').astype(np.float32)/32768.0
x=x.reshape(-1,2)[:,0]
hop=FS//100  # 10ms
for i in range(0,len(x)-hop,hop):
    seg=x[i:i+hop]
    rms=20*np.log10(np.sqrt((seg**2).mean())+1e-12)
    print("%.2f rms=%6.1f peak=%.3f"%(254+i/FS, rms, np.abs(seg).max()))
