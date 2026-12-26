import struct, math, os, wave, sys
root = r"C:\Users\Administrator\Desktop\0.4D-A\runs"
for tag in ("02_205354", "03_205429", "04_205515"):
    for nm in ("phys.f32", "default.f32"):
        p = os.path.join(root, tag, nm)
        b = open(p, "rb").read()
        n = len(b) // 8
        if n == 0:
            print(tag, nm, "bytes=0 frames=0 RMS=-inf"); continue
        f = struct.unpack("<%df" % (len(b)//4), b[:n*8])
        L = f[0::2]; R = f[1::2]
        def rms(x): return math.sqrt(sum(v*v for v in x)/len(x))
        rl, rr = rms(L), rms(R)
        r = math.sqrt((rl*rl+rr*rr)/2)
        pk = max(max(abs(v) for v in L), max(abs(v) for v in R))
        db = lambda v: (20*math.log10(v) if v > 0 else float("-inf"))
        print("%s %s frames=%d dur=%.4fs RMS(L)=%.6f(%.3f dBFS) RMS(R)=%.6f(%.3f dBFS) RMS=%.3f dBFS peak=%.6f(%.3f dBFS)" % (tag, nm, n, n/48000, rl, db(rl), rr, db(rr), db(r), pk, db(pk)))
        out = os.path.join(root, tag, nm.replace(".f32", "_16.wav"))
        w = wave.open(out, "wb"); w.setnchannels(2); w.setsampwidth(2); w.setframerate(48000)
        w.writeframes(b"".join(struct.pack("<hh", max(-32768, min(32767, int(v*32767))), max(-32768, min(32767, int(v*32767)))) for v in f)); w.close()
