import re, wave, numpy as np, os
ev=r'D:\dev\SunMoonLink\docs\0.4-A2-回录落地\evidence'
w=wave.open(os.path.join(ev,'stereomix_latency22s.wav') if os.path.exists(os.path.join(ev,'stereomix_latency22s.wav')) else r'C:\Users\26736\AppData\Local\Doubao\User Data\Default\.doubao\agent_mode\workspace\0.4A-work\stereomix_latency22s.wav','rb')
sr=w.getframerate(); ch=w.getnchannels(); m=np.frombuffer(w.readframes(w.getnframes()),dtype='<i2').astype(float).reshape(-1,ch).mean(axis=1)/32768.0; w.close()
win=48; nb=len(m)//win; env=np.sqrt((m[:nb*win].reshape(nb,win)**2).mean(axis=1)); first=int(np.where(env>0.01)[0][0])*win
seg=np.abs(m[first:first+sr]); s0=first+int(np.where(seg>0.01)[0][0])
print('wav sr',sr,'ch',ch,'dur',len(m)/sr,'first_sample_above_0.01=',s0,'t_in_rec_s=',s0/sr)
import datetime
def parse_iso(s): 
    s=s.strip().rstrip('Z'); head=s.split('.')[0]; frac=s.split('.')[1] if '.' in s else ''; frac=(frac+'000000')[:6]; return datetime.datetime.strptime(head+'.'+frac,'%Y-%m-%dT%H:%M:%S.%f')
play=open(os.path.join(ev,'A_pulse_lead1s_50ms.playlog.txt'),encoding='utf-8',errors='ignore').read()
t_write=parse_iso(re.search(r't_write_utc=(.*)',play).group(1))
rec=open(os.path.join(ev,'rec_latency.txt'),encoding='utf-8',errors='ignore').read()
rec0=parse_iso(re.search(r'waveInStart_utc=(.*)',rec).group(1))
i_rec=rec0+datetime.timedelta(seconds=s0/sr); a_p=t_write+datetime.timedelta(seconds=1.0)
off_A=11.862579; off_I=11.932692  # bestRTT median ms from clock_stats
lat=((i_rec-a_p).total_seconds()+off_I-off_A)
print('A t_write_utc=',t_write.isoformat(),' A pulse est (t_write+1000ms)=',a_p.isoformat())
print('I waveInStart_utc=',rec0.isoformat(),' I rec pulse local=',i_rec.isoformat())
print('local_diff_ms=',(i_rec-a_p).total_seconds()*1000)
print('offset_A(server-local)=+%.3f ms offset_I=+%.3f ms'%(off_A*1000,off_I*1000))
print('latency_ms = local_diff + (off_I-off_A) = %.3f ms'%(lat*1000))

