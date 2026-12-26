import numpy as np, sys
p=sys.argv[1]
x=np.fromfile(p,dtype='<f4').reshape(-1,2); sr=48000; m=x.mean(axis=1)
print('frames',len(x),'dur',len(x)/sr)
for i in range(0,min(9,len(m)//(sr//2))):
    s=i*sr//2; e=s+sr//2; seg=m[s:e]
    rms=np.sqrt(np.mean(seg**2)); pk=np.max(np.abs(seg))
    sp=np.abs(np.fft.rfft(seg*np.hanning(len(seg)))); f=np.fft.rfftfreq(len(seg),1/sr)
    sp2=sp.copy(); sp2[f<100]=0; top=[]
    for _ in range(4):
        j=int(np.argmax(sp2)); top.append((round(float(f[j]),1), round(float(20*np.log10(sp2[j]/len(seg)*2+1e-12)),1))); sp2[max(0,j-12):j+13]=0
    print(f'blk{i:02d} t={s/sr:.2f} rms={rms:.6f} ({20*np.log10(rms+1e-12):.2f}dBFS) peak={pk:.6f} top={top}')