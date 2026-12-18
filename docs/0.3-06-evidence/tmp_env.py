import wave,struct,sys
w=wave.open(r"D:\dev\SunMoonLink\docs\0.3-06-evidence\T1d26.wav");
w.setpos(int(533.95*48000))
import array
a=array.array('h'); a.frombytes(w.readframes(int(0.30*48000)))
n=len(a)//2
# per 5ms peak
for i in range(0,n,240):
    blk=a[2*i:2*(i+240):2]
    if not blk: break
    pk=max(abs(x) for x in blk)
    print(f"{533.95+i/48000:9.4f} pk={pk:6d} {'#'*(pk//400)}")
