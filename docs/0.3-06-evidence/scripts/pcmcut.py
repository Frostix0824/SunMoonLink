import wave, sys, hashlib

src = sys.argv[1]
dst = sys.argv[2]
secs = float(sys.argv[3]) if len(sys.argv) > 3 else 20.0
rate, ch, width = 48000, 2, 2
nbytes = int(secs * rate) * ch * width
with open(src, 'rb') as f:
    data = f.read(nbytes)
with wave.open(dst, 'wb') as w:
    w.setnchannels(ch)
    w.setsampwidth(width)
    w.setframerate(rate)
    w.writeframes(data)
print(f"{dst} bytes={len(data)+44} samples={len(data)//(ch*width)} secs={len(data)/(rate*ch*width):.3f}")
print("sha256=" + hashlib.sha256(open(dst, 'rb').read()).hexdigest().upper())
