import sys, wave, numpy as np
w=wave.open(sys.argv[1],'rb'); n=w.getnframes()
x=np.frombuffer(w.readframes(n),dtype='<i2').astype(np.int32); w.close()
x=x.reshape(-1,2)[:,0]
FS=48000
a=int(259.3*FS); b=int(261.8*FS)
seg=x[a:b]
out=open(sys.argv[2],'w')
hop=480
for i in range(0,len(seg)-hop,hop):
    s2=seg[i:i+hop]; d=np.abs(np.diff(s2))
    out.write("%.3f peak=%6d maxdx=%4d at=%d\n"%(259.3+i/FS,np.abs(s2).max(),d.max(),int(np.argmax(d))))
out.close(); print("ok", len(seg))
