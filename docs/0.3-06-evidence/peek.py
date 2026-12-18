import sys, wave, numpy as np
w=wave.open(sys.argv[1],'rb'); n=w.getnframes(); FS=48000
t=float(sys.argv[2]); s=int(t*FS)-60
w.setpos(s); raw=w.readframes(120); w.close()
x=np.frombuffer(raw,dtype='<i2').astype(np.int32).reshape(-1,2)[:,0]
for i,v in enumerate(x):
    print("%.5f %6d %+6d"%( (s+i)/FS, v, x[i]-x[i-1] if i else 0))
