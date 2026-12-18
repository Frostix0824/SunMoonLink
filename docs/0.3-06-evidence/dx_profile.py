import sys, wave, numpy as np
w=wave.open(sys.argv[1],'rb'); n=w.getnframes(); FS=48000
w.setpos(int(259.3*FS)); raw=w.readframes(int(2.4*FS)); w.close()
x=np.frombuffer(raw,dtype='<i2').astype(np.float32)/32768.0
x=x.reshape(-1,2)[:,0].astype(np.int32)
out=open(sys.argv[2],'w')
hop=480
for b in range(0,len(x)-hop,hop):
    seg=x[b:b+hop]
    d=np.abs(np.diff(seg))
    rms=20*np.log10(np.sqrt(((seg/32768.0)**2).mean())+1e-12)
    out.write("%.3f rms=%6.1f peak=%6d maxdx=%4d at=%d\n"%(259.3+b/FS,rms,np.abs(seg).max(),d.max(),np.argmax(d)))
out.close()
print("done")
