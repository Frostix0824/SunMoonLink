import sys, wave, numpy as np
w=wave.open(sys.argv[1],'rb'); n=w.getnframes()
x=np.frombuffer(w.readframes(n),dtype='<i2').astype(np.int32).reshape(-1,2)[:,0]
w.close(); FS=48000
dx=np.abs(np.diff(x))
idx=np.where(dx>1000)[0]
print("count>1000:", len(idx))
print("first 12:", [(round(float(i)/FS,4), int(dx[i])) for i in idx[:12]])
print("last 5:", [(round(float(i)/FS,4), int(dx[i])) for i in idx[-5:]])
i0=idx[0]
print("around", i0)
for k in range(i0-8,i0+8):
    print("%.6f %6d %+5d"%(k/FS, x[k], x[k]-x[k-1]))
