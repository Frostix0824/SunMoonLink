import sys, wave, numpy as np
w=wave.open(sys.argv[1],'rb'); n=w.getnframes()
x=np.frombuffer(w.readframes(n),dtype='<i2').astype(np.float32).reshape(-1,2)[:,0]/32768.0
w.close(); FS=48000
amp=float(np.percentile(np.abs(x),99.95)); nat=amp*2*np.pi*660.0/FS
dx=np.abs(np.diff(x)); idx=np.where(dx>2*nat)[0]
print("thresh=%.5f hits=%d"%(2*nat,len(idx)))
bins={}
for i in idx:
    b=int(i/FS)//10
    bins[b]=bins.get(b,0)+1
print(" ".join("%d:%d"%(b,bins[b]) for b in sorted(bins)))
