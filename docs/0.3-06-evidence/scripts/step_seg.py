import sys, wave, numpy as np
p = sys.argv[1]
w=wave.open(p,'rb'); n=w.getnframes(); ch=w.getnchannels(); rate=w.getframerate()
d=np.frombuffer(w.readframes(n),dtype=np.int16).astype(np.float32)/32768.0
d=d.reshape(-1,ch).mean(axis=1)
amp=float(np.percentile(np.abs(d),99.5)) or 1.0
step=np.abs(np.diff(d))/amp
win=int(rate*0.02)
env=np.sqrt(np.convolve(d**2,np.ones(win)/win,mode='same'))
db=20*np.log10(np.maximum(env,1e-9))
thr=np.percentile(db,90)-10
active=db>thr
# 连续非静音段
runs=[];i=0
while i<len(active):
    if active[i]:
        j=i
        while j<len(active) and active[j]: j+=1
        if (j-i)/rate>=1.0: runs.append((i,j))
        i=j
    else: i+=1
best=max(runs,key=lambda r:r[1]-r[0])
i0,i1=best
seg=step[i0:i1-1]
print("amp %.3f 自然正弦步进 %.4f"%(amp, 2*np.pi*660/rate))
print("最长连续非静音段 %.2f s (t=%.2f..%.2f) max_step=%.4f gt0.15=%d gt0.20=%d"%((i1-i0)/rate, i0/rate, i1/rate, seg.max(), (seg>0.15).sum(), (seg>0.20).sum()))
# 全体非静音样本里的台阶统计（去掉段边界 30 ms）
mask=np.zeros(len(step),dtype=bool)
for a,b in runs:
    mask[a+int(0.03*rate):b-int(0.03*rate)]=True
s=step[mask]
print("非静音样本 max_step=%.4f gt0.15=%d gt0.20=%d gt0.5=%d"%(s.max(),(s>0.15).sum(),(s>0.20).sum(),(s>0.5).sum()))
