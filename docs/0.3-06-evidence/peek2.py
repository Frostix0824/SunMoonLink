import sys, wave, numpy as np
w=wave.open(sys.argv[1],'rb'); n=w.getnframes()
x=np.frombuffer(w.readframes(n),dtype='<i2').astype(np.int32).reshape(-1,2)[:,0]
w.close(); FS=48000
t=float(sys.argv[2]); c=int(t*FS)
for i in range(c-6,c+18):
    print("%.6f %6d %+5d"%(i/FS, x[i], x[i]-x[i-1]))
