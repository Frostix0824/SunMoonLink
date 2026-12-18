import sys, wave, numpy as np
w=wave.open(sys.argv[1],'rb'); n=w.getnframes(); FS=48000
x=np.frombuffer(w.readframes(n),dtype='<i2').astype(np.float32)/32768.0
w.close()
x=x.reshape(-1,2)[:,0]
blk=FS*10
for i in range(0,len(x),blk):
    seg=x[i:i+blk]
    if len(seg)<FS: break
    rms=20*np.log10(np.sqrt((seg**2).mean())+1e-12)
    print("%4d-%4ds rms=%6.1f dB  peak=%.3f"%(i//FS,(i//FS)+10,rms,np.abs(seg).max()))
