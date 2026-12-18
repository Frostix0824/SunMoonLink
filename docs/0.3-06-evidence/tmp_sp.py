import numpy as np
p=r"D:\dev\SunMoonLink\docs\0.3-06-evidence\T1d32.pcm"
d=np.fromfile(p,dtype='<i2')
seg=d[48000*2*10:48000*2*10+400].reshape(-1,2)
print("L:", seg[:40,0])
print("R:", seg[:40,1])
# spectrum
from numpy.fft import rfft
L=d[48000*2*10:48000*2*12].reshape(-1,2)[:,0].astype(np.float32)/32768
S=np.abs(rfft(L)); f=np.fft.rfftfreq(L.size,1/48000)
top=np.argsort(S)[-8:][::-1]
print("top freqs", [(round(float(f[i]),1), round(float(S[i]/S.max()),3)) for i in top])
print("energy>10k vs total", float((S[f>10000]**2).sum()/(S**2).sum()))
