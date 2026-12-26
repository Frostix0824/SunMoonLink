# 0.4-D 2b 端到端：A 机播刺激（playat 写日志 t_write，A 时钟）→ N 机立体声混音回录（recmix，记录缓冲起点 t1，N 时钟）
#   时刻统一到 N 时钟：t_N = t_A + offset（offset 由 clockprobe 测得 = N_ticks - A_ticks，A 落后 N）
#   e2e = (t1 + onset_sample/sr) - (t_write_A + offset + 刺激在 wav 里的位置)
#   pulse 模式：刺激在 wav 里位于 pulse_at_ms（pulse_lead1s_50ms.wav = 1.0 s 静音 + 50 ms 1 kHz + 2 s 尾）
#   gate  模式：tone1k_gated.wav 0.5 s 开 0.5 s 关，沿位于 k*1000 ms；主机采集从 wav 0.5 s 起，首个保留的沿是 wav 1.0 s 沿
#   起播槽位：playat 用 waveOutGetPosition 校准（0.4-B2 记录 6.5 ms）；若 last_getpos_hr != 0 则该轮无法校准，误差按 0.4-B2 的 6.5 ms 量级单列
import sys, wave, array, os, re
from datetime import datetime, timedelta

def parse_utc(s):
    s = s.strip().rstrip('Z')
    if '.' in s:
        a, b = s.split('.')
        b = (b + '000000')[:6]
        s = a + '.' + b
    else:
        s = s + '.000000'
    return datetime.strptime(s, '%Y-%m-%dT%H:%M:%S.%f')

def load_wav(path):
    w = wave.open(path, 'rb')
    sr, ch, sw, n = w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes()
    raw = w.readframes(n); w.close()
    assert sw == 2
    a = array.array('h'); a.frombytes(raw)
    L = a[0::2]; R = a[1::2] if ch == 2 else a[0::2]
    return sr, ch, sw, n, L, R

def amp_at(L, R, i):
    l = L[i]; r = R[i]
    l = -l if l < 0 else l
    r = -r if r < 0 else r
    return l if l > r else r

def parse_kv(path, keys):
    out = {}
    for line in open(path, encoding='utf-8', errors='replace'):
        for k in keys:
            m = re.match(r'\s*' + re.escape(k) + r'=(.*)', line)
            if m: out[k] = m.group(1).strip()
    return out

def onset_pulse(L, R, n, thr):
    for i in range(n):
        if amp_at(L, R, i) > thr:
            return i
    return None

def onsets_gate(L, R, n, thr, debounce_s, sr):
    """上升沿：幅度越过 thr 记一个沿；回落到 thr/4 以下并保持 >= debounce_s 才允许下一个沿"""
    edges = []
    state = 'off'; below_run = 0; db = int(debounce_s * sr)
    for i in range(n):
        a = amp_at(L, R, i)
        if state == 'off':
            if a > thr:
                edges.append(i); state = 'on'
        else:
            if a < max(1, thr // 4):
                below_run += 1
                if below_run >= db:
                    state = 'off'; below_run = 0
            else:
                below_run = 0
    return edges

def main():
    mode = sys.argv[1]
    rec_wav = sys.argv[2]; rec_log = sys.argv[3]; playlog = sys.argv[4]
    offset_ms = float(sys.argv[5])
    base_ms = float(sys.argv[6])   # pulse: pulse_at_ms；gate: 首个保留沿在 wav 里的位置（1000 ms）
    thr = int(sys.argv[7]) if len(sys.argv) > 7 else 300
    sr, ch, sw, n, L, R = load_wav(rec_wav)
    rl = parse_kv(rec_log, ['t_start_after_utc', 't0_placeholder', 't_start_before_utc', 'device_name', 'seconds_recorded'])
    pl = parse_kv(playlog, ['t_write_utc', 'delay_ms', 'pulse_at_ms', 'last_getpos_hr', 'last_pos_ms', 'scheduled_start_utc'])
    t1 = parse_utc(rl['t_start_after_utc'])
    tw = parse_utc(pl['t_write_utc'])
    off = timedelta(milliseconds=offset_ms)
    print('== %s' % os.path.basename(rec_wav))
    print('recmix device=%s t_start_after=%s  playat t_write(A clock)=%s' % (rl.get('device_name'), rl['t_start_after_utc'], pl['t_write_utc']))
    print('clock offset(A->N)=%.3f ms ；起播槽位校准：last_getpos_hr=%s last_pos_ms=%s → %s' % (
        offset_ms, pl.get('last_getpos_hr'), pl.get('last_pos_ms'),
        '已校准' if pl.get('last_getpos_hr') == '0' else '未校准（用 0.4-B2 实测 6.5 ms 量级估误差）'))
    if mode == 'pulse':
        print('阈值灵敏度（首个越过阈值的样本序号 / 相对 rec 起点秒）：')
        for t in (100, 300, 800, 2000, 5000):
            i = onset_pulse(L, R, n, t)
            print('  thr=%5d  sample=%7d  t=%.5f s' % (t, i, i / sr))
        i = onset_pulse(L, R, n, thr)
        t_rec = t1 + timedelta(seconds=i / sr)
        t_emit = tw + off + timedelta(milliseconds=base_ms)
        e2e = (t_rec - t_emit).total_seconds() * 1000.0
        print('主值 thr=%d：onset 样本 %d = %.5f s → N 时钟回录时刻 %s' % (thr, i, i / sr, t_rec.isoformat()))
        print('刺激(N 时钟)= t_write + offset + %.0f ms = %s' % (base_ms, t_emit.isoformat()))
        print('e2e(单脉冲) = %.2f ms' % e2e)
        print('峰值幅度(样本) = %d' % max(amp_at(L, R, k) for k in range(i, min(n, i + sr // 10))))
    elif mode == 'gate':
        edges = onsets_gate(L, R, n, thr, 0.1, sr)
        print('检测到上升沿 %d 个（thr=%d，debounce 0.1 s）' % (len(edges), thr))
        vals = []
        for k, i in enumerate(edges):
            t_rec = t1 + timedelta(seconds=i / sr)
            t_emit = tw + off + timedelta(milliseconds=base_ms + 1000.0 * k)
            e = (t_rec - t_emit).total_seconds() * 1000.0
            vals.append(e)
            if k < 3 or k == len(edges) - 1:
                print('  edge#%02d rec=%.5f s → N %s ; 期望(N)=%s ; e2e=%.2f ms' % (k, i / sr, t_rec.isoformat(), t_emit.isoformat(), e))
        gaps = [(edges[k + 1] - edges[k]) / sr for k in range(len(edges) - 1)]
        print('沿间隔 s: min=%.5f max=%.5f' % (min(gaps), max(gaps)))
        print('e2e(门控沿) ms: min=%.2f max=%.2f mean=%.2f median=%.2f（n=%d）' % (
            min(vals), max(vals), sum(vals) / len(vals), sorted(vals)[len(vals) // 2], len(vals)))

if __name__ == '__main__':
    main()