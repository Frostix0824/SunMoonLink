# 0.6.2-D1 鼠标档位语义返工：复算已存截图的单箭头/双箭头像素证据并打印成文本。
# 输入：docs/0.6.2-evidence/screens 下的成对截图（video_only = ddagrab draw_mouse=0 的纯视频帧；
#       with_mouse = draw_mouse=1 叠加本机系统光标）。
import os, sys
from PIL import Image, ImageChops

sdir = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'screens')

def bright_in(im, box, th=200):
    px = im.convert('RGB').load()
    xs = []; ys = []
    x0, y0, x1, y1 = box
    for y in range(y0, y1):
        for x in range(x0, x1):
            r, g, b = px[x, y]
            if r >= th and g >= th and b >= th:
                xs.append(x); ys.append(y)
    if not xs:
        return 'n=0'
    return 'n=%d bbox=(%d,%d)-(%d,%d) centroid=(%.1f,%.1f)' % (
        len(xs), min(xs), min(ys), max(xs), max(ys), sum(xs)/len(xs), sum(ys)/len(ys))

def diff_bbox(a, b):
    d = ImageChops.difference(a.convert('RGB'), b.convert('RGB'))
    return str(d.getbbox())

pairs = [
    ('t2_client_video_only.png', 't2_client_with_mouse.png', (750, 270, 810, 330), 'client档：预期 video_only 无箭头/with_mouse 有本机箭头'),
    ('t3_video_only.png', 't3_with_mouse.png', (750, 270, 810, 330), 'host档：预期 video_only 已有主机箭头/with_mouse 不画本机箭头'),
    ('t3_video_only_after_wiggle.png', 't3_with_mouse_after_wiggle.png', (750, 270, 810, 330), 'host档 wiggle后（阳性对照：A机光标移动）'),
]
print('screens dir:', os.path.normpath(sdir))
for i in range(0, len(pairs)):
    fa, fb, box, note = pairs[i]
    pa = os.path.join(sdir, fa); pb = os.path.join(sdir, fb)
    if not (os.path.exists(pa) and os.path.exists(pb)):
        print('MISSING', fa, fb); continue
    a = Image.open(pa); b = Image.open(pb)
    print('== %s / %s  size=%s  (%s)' % (fa, fb, a.size, note))
    print('  %s  region%s  %s' % (fa, box, bright_in(a, box)))
    print('  %s  region%s  %s' % (fb, box, bright_in(b, box)))
    print('  diff bbox (video_only vs with_mouse 整帧): %s' % diff_bbox(a, b))