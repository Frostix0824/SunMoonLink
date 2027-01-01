#pragma once

// 0.13-1：系统键捕获判定（纯函数，不读任何全局状态）。
//
// 口径（与界面文案一致）：
//   - CSK_OFF（0）：系统快捷键全归本机；
//   - CSK_FULLSCREEN（1）：只在全屏串流时捕获；
//   - CSK_ALWAYS（2）：只要「串流窗口在前台 + 非仅观看 + 画面未暂停」三条同时满足就捕获，
//     不再跟指针锁定、鼠标档位（智能/主控端/被控端）有任何关系。
// 另：菜单闸（menuGate）是 0.13-1 停发链的输入总闸，菜单打开期间整体停发、系统键留在本机；
// viewOnly / paused / menuGate / !foregroundOurs 任一命中都放行本地。
//
// 本头文件不依赖 Windows / 全局变量，既给 sml_input.cpp 的 Tick 每拍调用，
// 也由 core/tests/syskeys_policy_test.cpp 逐条穷举断言（scripts/syskeys-policy-selftest.js 跑）。
namespace sml {

// 与 InputPump::SysKeysMode 同序同值。
enum SysKeysCaptureMode : int {
    kSysKeysOff = 0,
    kSysKeysFullscreen = 1,
    kSysKeysAlways = 2
};

struct SysKeysCaptureInput {
    int mode;              // kSysKeysOff / kSysKeysFullscreen / kSysKeysAlways
    bool foregroundOurs;   // 串流窗口（本程序任一顶层窗口）在前台
    bool fullscreen;       // 当前是否全屏串流（dispMode==1）
    bool viewOnly;         // 仅观看
    bool paused;           // 画面暂停
    bool menuGate;         // 菜单停发闸（0.13-1 停发链）
};

inline bool DecideSysKeysCapture(const SysKeysCaptureInput& in) {
    if (!in.foregroundOurs) return false;
    if (in.viewOnly) return false;
    if (in.paused) return false;
    if (in.menuGate) return false;
    if (in.mode == kSysKeysOff) return false;
    if (in.mode == kSysKeysFullscreen) return in.fullscreen;
    return true; // CSK_ALWAYS：只由上面三条（前台/非仅观看/未暂停）决定
}

} // namespace sml
