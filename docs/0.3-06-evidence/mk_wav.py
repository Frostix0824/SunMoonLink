import sys, wave
src, dst = sys.argv[1], sys.argv[2]
data = open(src,'rb').read()
w = wave.open(dst,'wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(48000); w.writeframes(data); w.close()
print("wav ok", len(data), "bytes ->", dst)
