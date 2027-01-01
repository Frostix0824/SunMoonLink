// 0.13-1：系统键捕获纯函数 DecideSysKeysCapture 的逐条断言。
// 运行：node scripts/syskeys-policy-selftest.js （会按需构建本目标并转发输出/退出码）
#include "sml_syskeys_policy.h"

#include <cstdio>

using namespace sml;

static int gPass = 0;
static int gFail = 0;

static void Check(const char* name, bool got, bool want) {
    const bool ok = (got == want);
    if (ok) ++gPass; else ++gFail;
    std::printf("[%s] %s (got=%d want=%d)\n", ok ? "PASS" : "FAIL", name, got ? 1 : 0, want ? 1 : 0);
}

int main() {
    auto D = [](int mode, bool fg, bool full, bool view, bool paused, bool menu) {
        SysKeysCaptureInput in{mode, fg, full, view, paused, menu};
        return DecideSysKeysCapture(in);
    };

    // 「总是」：只看 ① 串流窗口在前台 ② 非仅观看 ③ 画面未暂停；不要求全屏，不看指针锁定/鼠标档位。
    Check("always_windowed_fg_true", D(kSysKeysAlways, true, false, false, false, false), true);
    Check("always_fullscreen_fg_true", D(kSysKeysAlways, true, true, false, false, false), true);
    Check("always_fg_false_releases", D(kSysKeysAlways, false, false, false, false, false), false);
    Check("always_fg_false_fullscreen_releases", D(kSysKeysAlways, false, true, false, false, false), false);
    Check("always_view_only_releases", D(kSysKeysAlways, true, false, true, false, false), false);
    Check("always_paused_releases", D(kSysKeysAlways, true, false, false, true, false), false);
    Check("always_menu_gate_releases", D(kSysKeysAlways, true, false, false, false, true), false);

    // 「关」：任何状态都不捕获。
    Check("off_fg_true_releases", D(kSysKeysOff, true, true, false, false, false), false);
    Check("off_fg_false_releases", D(kSysKeysOff, false, false, false, false, false), false);

    // 「全屏」：只在全屏串流时捕获，其余条件同样生效。
    Check("fullscreen_in_fullscreen_captures", D(kSysKeysFullscreen, true, true, false, false, false), true);
    Check("fullscreen_windowed_releases", D(kSysKeysFullscreen, true, false, false, false, false), false);
    Check("fullscreen_fg_false_releases", D(kSysKeysFullscreen, false, true, false, false, false), false);
    Check("fullscreen_view_only_releases", D(kSysKeysFullscreen, true, true, true, false, false), false);
    Check("fullscreen_paused_releases", D(kSysKeysFullscreen, true, true, false, true, false), false);
    Check("fullscreen_menu_gate_releases", D(kSysKeysFullscreen, true, true, false, false, true), false);

    std::printf("%d PASS, %d FAIL (total %d)\n", gPass, gFail, gPass + gFail);
    return gFail ? 1 : 0;
}
