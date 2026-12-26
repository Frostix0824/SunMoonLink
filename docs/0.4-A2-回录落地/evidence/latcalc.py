import datetime
rec0=datetime.datetime(2026,12,26,1,41,19,650990)
t_write=datetime.datetime(2026,12,26,1,41,32,654326)
s0=676570; sr=48000
i_rec=rec0+datetime.timedelta(seconds=s0/sr)
a_p=t_write+datetime.timedelta(seconds=1.0)
off_A=11.862592; off_I=11.932698
server_rec=i_rec+datetime.timedelta(seconds=off_I); server_pulse=a_p+datetime.timedelta(seconds=off_A)
print('I rec first pulse local',i_rec.isoformat()); print('A pulse local',a_p.isoformat())
print('local_diff_ms',(i_rec-a_p).total_seconds()*1000)
print('latency_ms',((i_rec-a_p).total_seconds()+off_I-off_A)*1000)
