import sys, wave, math, array, os

def load(path):
    w = wave.open(path, "rb")
    ch, sw, sr, n = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
    raw = w.readframes(n); w.close()
    a = array.array("h"); a.frombytes(raw)
    L = a[0::2]; R = a[1::2]
    return sr, ch, sw, L, R

def seg_rms(L, R, sr, t0, t1):
    a, b = int(t0*sr), int(t1*sr)
    b = min(b, len(L))
    s = 0.0; pk = 0
    for i in range(a, b):
        l = L[i]; r = R[i]
        s += (l*l + r*r) * 0.5
        m = abs(l) if abs(l) > abs(r) else abs(r)
        if m > pk: pk = m
    n = max(1, b-a)
    rms = math.sqrt(s/n) / 32768.0
    peak = pk / 32768.0
    return rms, peak, (b-a)/sr

def db(v): return 20*math.log10(v) if v > 0 else float("-inf")

if __name__ == "__main__":
    for p in sys.argv[1:]:
        sr, ch, sw, L, R = load(p)
        dur = len(L)/sr
        print("== %s  sr=%d ch=%d sw=%d dur=%.3fs frames=%d" % (os.path.basename(p), sr, ch, sw, dur, len(L)))
        # per-second RMS
        secs = []
        for k in range(int(dur)):
            r, pk, d = seg_rms(L, R, sr, k, k+1)
            secs.append("%d:%.1f" % (k, db(r)))
        print("  per-sec dBFS: " + " ".join(secs))
        # active region: seconds where rms > -60 dBFS
        act = [k for k in range(int(dur)) if db(seg_rms(L, R, sr, k, k+1)[0]) > -60]
        if act:
            t0, t1 = act[0]+1, act[-1]   # skip 1st active second (attack), stop at start of last
            if t1 <= t0: t0, t1 = act[0], act[-1]+1
            r, pk, d = seg_rms(L, R, sr, t0, t1)
            print("  active span=%.1f..%.1f s; steady window=%d..%d s len=%.1f s: RMS=%.6f (%.3f dBFS) peak=%.6f (%.3f dBFS)" % (act[0], act[-1]+1, t0, t1, d, r, db(r), pk, db(pk)))
        else:
            print("  no active region above -60 dBFS")
