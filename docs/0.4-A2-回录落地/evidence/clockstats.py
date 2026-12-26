import csv, statistics as st
def load(p):
    rows=list(csv.DictReader(open(p,encoding='utf-8-sig')))
    r=[(float(x['rtt_ms']),float(x['offset_ms'])) for x in rows]
    return r
out=[]
for name,p in [('A',r'clockprobe_A.txt'),('I',r'clockprobe_I.txt')]:
    d=load(p); rtts=[a for a,b in d]; offs=[b for a,b in d]; mn=min(rtts); best=[b for a,b in d if a<=mn+1.0]
    s=f'{name}: n={len(d)} rtt min/avg/max={mn:.3f}/{sum(rtts)/len(rtts):.3f}/{max(rtts):.3f} ms; offset(server-local) median_all={st.median(offs):.3f} ms; bestRTT<=min+1ms n={len(best)} median={st.median(best):.3f} min={min(best):.3f} max={max(best):.3f} ms; all offset min/max={min(offs):.3f}/{max(offs):.3f}'
    print(s); out.append(s)
A=load(r'clockprobe_A.txt'); I=load(r'clockprobe_I.txt')
def best(d):
    mn=min(a for a,b in d); return st.median([b for a,b in d if a<=mn+1.0])
oa,oi=best(A),best(I)
s=f'offset_I - offset_A = {oi-oa:.3f} ms -> I local clock = A local clock - {(oi-oa):.3f} ms'
print(s); out.append(s)
open('clock_stats.txt','w',encoding='utf-8').write('\n'.join(out)+'\n')
