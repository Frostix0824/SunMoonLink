# Detect the small bright host-drawn cursor cluster in captured 1200x672 video frames.
# Usage: python detect_arrow.py <screens_dir> <prefix> [x0 y0 x1 y1]
#   region defaults to the central black desktop area (x 200..760, y 120..560 in frame coords)
import sys, os, glob
from PIL import Image
sdir = sys.argv[1]
prefix = sys.argv[2]
x0, y0, x1, y1 = (int(v) for v in sys.argv[3:7]) if len(sys.argv) >= 7 else (200, 120, 760, 560)
TH = 200  # brightness threshold (max channel) for cursor white pixels
files = sorted(glob.glob(os.path.join(sdir, prefix + '_*.png')))
print('files', len(files), 'region', (x0, y0, x1, y1))
for f in files:
    im = Image.open(f).convert('RGB')
    px = im.load()
    w, h = im.size
    xs = []; ys = []
    for y in range(max(0, y0), min(h, y1)):
        for x in range(max(0, x0), min(w, x1)):
            r, g, b = px[x, y]
            if r >= TH and g >= TH and b >= TH:
                xs.append(x); ys.append(y)
    if xs:
        xs.sort(); ys.sort()
        cx = sum(xs) / len(xs); cy = sum(ys) / len(ys)
        print('%s n=%d centroid=(%.1f,%.1f) bbox=(%d,%d)-(%d,%d)' % (os.path.basename(f), len(xs), cx, cy, min(xs), min(ys), max(xs), max(ys)))
    else:
        print('%s n=0' % os.path.basename(f))