import numpy as np, wave, sys, datetime
work=r'C:\Users\26736\AppData\Local\Doubao\User Data\Default\.doubao\agent_mode\workspace\0.4A-work'
w=wave.open(work+r'\stereomix_latency22s.wav','rb'); sr=w.getframerate(); ch=w.getnchannels(); n=w.getnframes()
x=np.frombuffer(w.readframes(n),dtype='<i2').astype(np.float64)/32768.0; x=x.reshape(-1,ch); m=x.mean(axis=1)
print('wav sr',sr,'ch',ch,'frames',n,'dur',n/sr)
# find first sample with abs > 0.01 after 2s, using 1ms rms envelope
win=48
nblk=len(m)//win
env=np.sqrt((m[:nblk*win].reshape(nblk,win)**2).mean(axis=1))
idx=np.where(env>0.01)[0]
print('env>0.01 first10',idx[:10])
first=int(idx[0])*win
print('first env idx s',first/sr)
# refine to first sample > 0.01
seg=np.abs(m[first:first+sr])
j=int(np.where(seg>0.01)[0][0]); s0=first+j
print('first sample above 0.01 at sample',s0,'s=',s0/sr)
# pulse peak position & width
th=np.abs(m)>0.05
uu=np.where(th)[0]
print('first >0.05 sample',uu[0],uu[0]/sr,'last',uu[-1],uu[-1]/sr,'count',len(uu))
# print envelope around pulse in 5ms
for k in range(max(0,(s0-480)//240), min(len(m)//240,(s0+4800)//240)):
    v=np.sqrt(np.mean(m[k*240:(k+1)*240]**2))
    print(f'{k*240/sr:.4f}s rms={v:.4f}')
# times
rec0=datetime.datetime.fromisoformat('2026-12-26T01:41:19.6509909+00:00')
t_write=datetime.datetime.fromisoformat('2026-12-26T01:41:32.6543260+00:00')
i_rec=rec0+datetime.timedelta(seconds=s0/sr)
print('I rec first pulse local',i_rec.isoformat())
off_A=11.862592; off_I=11.932698
server_rec=i_rec+datetime.timedelta(seconds=off_I)
server_pulse=t_write+datetime.timedelta(seconds=1.000)+datetime.timedelta(seconds=off_A)
lat=(server_rec-server_pulse).total_seconds()
print('server_rec',server_rec.isoformat(),'server_pulse_est',server_pulse.isoformat(),'latency_ms',lat*1000)
# raw local diff
local=(i_rec - (t_write+datetime.timedelta(seconds=1))).total_seconds()
print('local_diff_ms',local*1000,'plus offset diff', (off_I-off_A)*1000)