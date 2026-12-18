import numpy as np
from numpy.fft import rfft
for name in ["T1d26","T1d32"]:
    p=rf"D:\dev\SunMoonLink\docs\0.3-06-evidence\{name}.pcm"
    d=np.fromfile(p,dtype='<i2')
    L=d[48000*2*10:48000*2*12].reshape(-1,2)[:,0].astype(np.float32)/32768
    S=np.abs(rfft(L)); f=np.fft.rfftfreq(L.size,1/48000)
    top=np.argsort(S)[-6:][::-1]
    print(name, [(round(float(f[i]),1), round(float(S[i]/S.max()),3)) for i in top])
    print("  dx p99", float(np.percentile(np.abs(np.diff(L)),99)))
