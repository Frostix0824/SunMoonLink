import numpy as np
p=r"D:\dev\SunMoonLink\docs\0.3-06-evidence\T1d32.pcm"
d=np.fromfile(p,dtype='<i2')
print("samples",d.size)
x=d[48000*2*10:48000*2*11].astype(np.float32)/32768.0
L=x[0::2]
print("peak",np.abs(L).max(),"rms",np.sqrt((L**2).mean()))
dx=np.abs(np.diff(L))
print("max dx",dx.max(),"p99",np.percentile(dx,99))
idx=np.argsort(dx)[-5:]
print("top idx", idx, dx[idx])
