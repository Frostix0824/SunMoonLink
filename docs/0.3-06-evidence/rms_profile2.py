import sys, wave, numpy as np
w=wave.open(sys.argv[1],'rb'); n=w.getnframes(); FS=48000
x=np.frombuffer(w.readframes(n),dtype='<i2').astype(np.float32)/32768.0
w.close()
x=x.reshape(-1,2)[:,0]
blk=FS*10
out=open(sys.argv[2],'w')
for i in range(0,len(x)-blk+1,blk):
    seg=x[i:i+blk]
    rms=20*np.log10(np.sqrt((seg**2).mean())+1e-12)
    out.write("%4d %6.1f %.3f\n"%(i//FS,rms,np.abs(seg).max()))
out.close(); print("ok")
