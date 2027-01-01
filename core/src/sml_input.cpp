#include "sml_input.h"

#include <cctype>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>

#include "Limelight.h"
#include "sml_log.h"
#include "sml_syskeys_policy.h"

namespace sml {

// 0.6-B1：本地光标不再改系统光标表（旧版 SetSystemCursor 换成 1x1 透明光标，进程被硬杀后
// 光标永远透明，ClipGuard 也只放裁剪不会恢复）。现在光标由画面窗按窗口隐藏：
// PictureWndProc 收到 WM_SETCURSOR 时，若 g_hidePictureCursor 为真就 SetCursor(blank)；
// 窗口销毁/进程被杀，光标自动回到正常箭头，不要求用户重启电脑。
std::atomic<bool> g_hidePictureCursor{false};

namespace {

// Raw input is event driven: WM_INPUT wakes the loop the moment a button moves, so the only reason
// to wake up on a timer is to sample the cursor position. 8 ms is 125 Hz -- far below one video
// frame at 60 fps, so no visible lag, and it keeps the thread off the CPU instead of polling at
// 900 Hz.
const DWORD kSampleMs = 8;

// Position updates are capped at ~330/s. The host only ever shows a cursor one frame later, so
// anything faster just adds ordered-reliable traffic on the control channel; buttons bypass this.
const double kMinSendIntervalMs = 3.0;

// 0.6.1 口径 C/F：主控端连续 500ms 没有任何鼠标移动/按键/滚轮输入，就停止发送绝对位置，
// 让被控端能自己操作；一有输入立刻恢复。写死 500ms，不加用户开关。
// （0.6.0 及以前的 1 秒保活补发已删：静止时每秒那一包会把被控端光标拉回原位。）
const double kIdleReleaseMs = 500.0;

// 0.6.1-D：主控端鼠标档走 Sunshine 正规光标通道（IDX_CURSOR 0x5509）。请求发送失败时按这个间隔重试，
// 失败日志只打一条（限流），绝不回退到快捷键路径。
// 0.6.3-B 起智能档整档也走这条通道（见 ExplicitClientMouseMode）。
const double kHostCursorRetryMs = 500.0;

// 0.6.3-B：第一判据＝握手能力位。LiGetHostFeatureFlags() 的 bit 0x40 是主机平台能力
// platform_caps::cursor_shape（Sunshine src/platform/common.h），主机仅在
// cursor_channel::producer_available() 为真（采集后端 type=="ddx"||"vdd"）时置位。
// 缺这位（老版本主机、ram 回退后端）→ 智能档整档不发 0x5509，直接按旧行为处理。
const uint32_t kHostCursorFeatureCursorShape = 0x40u;
// 0.6.3-B：第二判据＝发包返回值。mode=1 发送失败按 kHostCursorRetryMs 重试；连续失败达 3 次，
// 或自首次失败累计 1500ms 仍未成功 → 本次会话置 degraded（停发、隐藏本机箭头回到旧行为、不再重试）。
const int kHostCursorFailMax = 3;
const double kHostCursorFailWindowMs = 1500.0;

// 0.6.4-B：s1 修复——全屏浮层(chromeOver_)去抖与透明光标周期重设。
// 快速划过全屏 chromeWin 的悬浮球/状态栏时 chromeOver_ 会瞬时翻真几个 ms，旧逻辑立刻恢复箭头造成闪现；
// 改为连续为真 >=180ms 才算「在浮层上」；离开立即恢复隐藏。其它使用 chromeOver_ 的瞬间量语义不变。
const double kChromeOverDebounceMs = 180.0;
// 全屏时顶层透明 chromeWin 转发 pointermove 会让系统把光标设回标准箭头，与画面窗的透明光标打架；
// 隐藏档位下每隔一个采样周期(8ms)重设一次透明光标，把闪现压到不可见。
const double kCursorReassertMs = 8.0;

struct ButtonMap {
    unsigned short down;
    unsigned short up;
    int slot;   // index into down_[]
    int button; // BUTTON_* from Limelight.h
};

const ButtonMap kButtons[5] = {
    {RI_MOUSE_LEFT_BUTTON_DOWN, RI_MOUSE_LEFT_BUTTON_UP, 0, BUTTON_LEFT},
    {RI_MOUSE_RIGHT_BUTTON_DOWN, RI_MOUSE_RIGHT_BUTTON_UP, 1, BUTTON_RIGHT},
    {RI_MOUSE_MIDDLE_BUTTON_DOWN, RI_MOUSE_MIDDLE_BUTTON_UP, 2, BUTTON_MIDDLE},
    {RI_MOUSE_BUTTON_4_DOWN, RI_MOUSE_BUTTON_4_UP, 3, BUTTON_X1},
    {RI_MOUSE_BUTTON_5_DOWN, RI_MOUSE_BUTTON_5_UP, 4, BUTTON_X2},
};

const wchar_t* kSinkClass = L"SunMoonLinkInputSink";
std::atomic<InputPump*> g_hookPump{nullptr};

// 0.6-B1：判断这个键是否属于会被本地系统截走的系统快捷键。
// 只在 CAPTURE_SYSKEYS 生效时由低级键盘钩子吞掉本地消息并转给主机；不生效时不转发给主机
// （本地系统自己处理，主机不该同时反应——验收 c1）。
bool IsWinKeyVk(int rawVk) { return rawVk == VK_LWIN || rawVk == VK_RWIN; }
bool IsSystemShortcutVk(int rawVk) {
    if (rawVk == 0 || rawVk == 0xFF) return false;
    if (IsWinKeyVk(rawVk) || rawVk == VK_APPS) return true;
    const bool alt = (GetAsyncKeyState(VK_MENU) & 0x8000) != 0;
    const bool ctrl = (GetAsyncKeyState(VK_CONTROL) & 0x8000) != 0;
    if (alt && (rawVk == VK_TAB || rawVk == VK_ESCAPE || rawVk == VK_F4 || rawVk == VK_SPACE)) return true;
    if (ctrl && rawVk == VK_ESCAPE) return true;
    return false;
}

void RestoreSystemCursors() {
    // 从注册表把系统光标还原（用户自定义主题也能还原成他自己的）
    if (!SystemParametersInfoW(SPI_SETCURSORS, 0, nullptr, 0)) {
        LOGE("input: SPI_SETCURSORS failed: %lu", GetLastError());
    } else {
        LOGI("input: 本地光标已恢复");
    }
}

// 修饰键归一化：raw input 给的是左右分开的 VK，协议里只认 VK_SHIFT / VK_CONTROL / VK_MENU / VK_LWIN。
// 左右 Alt / Ctrl 的区别靠 MODIFIER_EXTENDED（E0）表达，不是靠 VK。
int NormalizeVk(int vk) {
    switch (vk) {
        case VK_LSHIFT:
        case VK_RSHIFT:
            return VK_SHIFT;
        case VK_LCONTROL:
        case VK_RCONTROL:
            return VK_CONTROL;
        case VK_LMENU:
        case VK_RMENU:
            return VK_MENU;
        case VK_RWIN:
            return VK_LWIN;
        default:
            return vk;
    }
}

// E0 标志是权威来源（raw input 对右 Ctrl / 右 Alt / 小键盘回车都会置位），但有些键盘/驱动
// 不报 E0，所以再按 VK 兜一层：这些键物理上只有扩展码那一种，漏了方向键就会变成数字。
bool IsExtendedVk(int vk) {
    switch (vk) {
        case VK_INSERT: case VK_DELETE: case VK_HOME: case VK_END:
        case VK_PRIOR:  case VK_NEXT:   case VK_LEFT: case VK_UP:
        case VK_RIGHT:  case VK_DOWN:   case VK_NUMLOCK: case VK_DIVIDE:
        case VK_APPS:
            return true;
        default:
            return false;
    }
}

}  // namespace

// 0.6.3-A3：可配置热键（释放鼠标 / 停流）。
// 全局键位：g_hotkeyRelease / g_hotkeyStop 各一份完整快照（HotkeySpec + 显示文本），
// 读写都用这把锁；读侧一次拷一整份，不做局部字段拼装。
namespace {
std::mutex g_hotkeyMu;
HotkeySlot g_hotkeyRelease;  // 默认未绑定；smcore_main 启动时按 --key-release / 默认值初始化
HotkeySlot g_hotkeyStop;

std::string TrimCopy(const std::string& s) {
    size_t b = 0, e = s.size();
    while (b < e && std::isspace((unsigned char)s[b])) ++b;
    while (e > b && std::isspace((unsigned char)s[e - 1])) --e;
    return s.substr(b, e - b);
}
std::string LowerCopy(const std::string& s) {
    std::string out = s;
    for (char& c : out) c = (char)std::tolower((unsigned char)c);
    return out;
}
bool IsValidUtf8(const std::string& s) {
    size_t i = 0;
    while (i < s.size()) {
        const unsigned char c = (unsigned char)s[i];
        int n = 0;
        if (c < 0x80) n = 1;
        else if ((c & 0xE0) == 0xC0) n = 2;
        else if ((c & 0xF0) == 0xE0) n = 3;
        else if ((c & 0xF8) == 0xF0) n = 4;
        else return false;
        if (i + (size_t)n > s.size()) return false;
        for (int k = 1; k < n; ++k) {
            if (((unsigned char)s[i + k] & 0xC0) != 0x80) return false;
        }
        i += (size_t)n;
    }
    return true;
}
// Windows 窄 argv 来自 ACP（中文系统是 GBK），stdin 管道来自 Node 是 UTF-8；
// 统一成 UTF-8 再解析，两种入口都能认「空格 / 小键盘 N」。
std::string ToUtf8IfNeeded(const std::string& s) {
    if (IsValidUtf8(s)) return s;
    const int wn = MultiByteToWideChar(CP_ACP, 0, s.c_str(), (int)s.size(), nullptr, 0);
    if (wn <= 0) return s;
    std::wstring w((size_t)wn, L'\0');
    MultiByteToWideChar(CP_ACP, 0, s.c_str(), (int)s.size(), &w[0], wn);
    const int un = WideCharToMultiByte(CP_UTF8, 0, w.c_str(), wn, nullptr, 0, nullptr, nullptr);
    if (un <= 0) return s;
    std::string out((size_t)un, '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.c_str(), wn, &out[0], un, nullptr, nullptr);
    return out;
}
bool AsyncKeyDown(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }
bool ModsMatch(const HotkeySpec& s) {
    const bool ctrl = AsyncKeyDown(VK_CONTROL);
    const bool alt = AsyncKeyDown(VK_MENU);
    const bool shift = AsyncKeyDown(VK_SHIFT);
    const bool win = AsyncKeyDown(VK_LWIN) || AsyncKeyDown(VK_RWIN);
    return ctrl == s.ctrl && alt == s.alt && shift == s.shift && win == s.win;
}
bool HotkeyMatchesVk(const HotkeySlot& slot, int vk) {
    return slot.enabled && slot.spec.vk != 0 && slot.spec.vk == vk && ModsMatch(slot.spec);
}
}  // namespace

bool ParseHotkey(const std::string& expr, HotkeySpec* out, std::string* err, std::string* canon) {
    auto fail = [&](const char* why) {
        if (err) *err = why;
        return false;
    };
    if (TrimCopy(expr).empty()) return fail("空表达式");
    const std::string u8 = ToUtf8IfNeeded(expr);
    HotkeySpec spec;
    bool ctrl = false, alt = false, shift = false, win = false;
    int mainVk = 0;
    std::string mainName;
    size_t pos = 0;
    while (true) {
        const size_t plus = u8.find('+', pos);
        const std::string rawTok = (plus == std::string::npos) ? u8.substr(pos) : u8.substr(pos, plus - pos);
        const std::string tok = TrimCopy(rawTok);
        // "+" 两侧不能是空项（ABC++ / 开头或结尾的 + 都不接受）；前后多余空格已由 TrimCopy 容错。
        if (tok.empty()) return fail("键位格式错误（空项）");
        const std::string low = LowerCopy(tok);
        if (low == "ctrl" || low == "control") ctrl = true;
        else if (low == "alt") alt = true;
        else if (low == "shift") shift = true;
        else if (low == "win" || low == "meta" || low == "super") win = true;
        else {
            if (mainVk != 0) return fail("只能有一个主键");
            int vk = 0;
            std::string name;
            if (low == "enter" || low == "return") { vk = VK_RETURN; name = "Enter"; }
            else if (low == "esc" || low == "escape") { vk = VK_ESCAPE; name = "Esc"; }
            else if (low == "delete" || low == "del") { vk = VK_DELETE; name = "Delete"; }
            else if (low == "tab") { vk = VK_TAB; name = "Tab"; }
            else if (low == "backspace") { vk = VK_BACK; name = "Backspace"; }
            else if (low == "空格" || low == "space") { vk = VK_SPACE; name = "空格"; }
            else if (low == "caps lock" || low == "capslock" || low == "caps_lock") { vk = VK_CAPITAL; name = "Caps Lock"; }
            else if (low == "`" || low == "backquote" || low == "grave") { vk = VK_OEM_3; name = "`"; }
            else if (low == "小键盘 enter" || low == "小键盘enter" || low == "numpad enter" || low == "numpadenter") {
                vk = VK_RETURN; name = "Enter";
            } else if (low.size() >= 2 && low[0] == 'f') {
                // F1..F24
                char* endp = nullptr;
                const long n = std::strtol(low.c_str() + 1, &endp, 10);
                if (endp && *endp == '\0' && n >= 1 && n <= 24) {
                    vk = VK_F1 + (int)n - 1;
                    name = "F" + std::to_string((int)n);
                }
            } else if (low.size() == 1 && low[0] >= 'a' && low[0] <= 'z') {
                vk = std::toupper((unsigned char)low[0]);
                name = std::string(1, (char)vk);
            } else if (low.size() == 1 && low[0] >= '0' && low[0] <= '9') {
                vk = (int)low[0];
                name = low;
            } else if (low.rfind("小键盘", 0) == 0) {
                std::string rest = TrimCopy(tok.substr(9));  // "小键盘" UTF-8 占 9 字节
                if (rest.size() == 1 && rest[0] >= '0' && rest[0] <= '9') {
                    vk = VK_NUMPAD0 + (rest[0] - '0');
                    name = "小键盘 " + rest;
                }
            }
            if (vk == 0) return fail("无法识别的主键");
            mainVk = vk;
            mainName = name;
        }
        if (plus == std::string::npos) break;
        pos = plus + 1;
        // 末尾的 "+" 会再切出一个空项，由上面的 tok.empty() 统一拒绝。
    }
    if (mainVk == 0) return fail("不能只用修饰键");
    spec.ctrl = ctrl; spec.alt = alt; spec.shift = shift; spec.win = win; spec.vk = mainVk;
    if (out) *out = spec;
    if (canon) {
        std::string t;
        if (ctrl) t += "Ctrl + ";
        if (alt) t += "Alt + ";
        if (shift) t += "Shift + ";
        if (win) t += "Win + ";
        t += mainName;
        *canon = t;
    }
    return true;
}

bool SetHotkeyRelease(const std::string& expr, std::string* err) {
    HotkeySpec spec; std::string canon;
    if (!ParseHotkey(expr, &spec, err, &canon)) return false;
    std::lock_guard<std::mutex> g(g_hotkeyMu);
    g_hotkeyRelease.enabled = true;
    g_hotkeyRelease.spec = spec;
    g_hotkeyRelease.text = canon;
    return true;
}
bool SetHotkeyStop(const std::string& expr, std::string* err) {
    HotkeySpec spec; std::string canon;
    if (!ParseHotkey(expr, &spec, err, &canon)) return false;
    std::lock_guard<std::mutex> g(g_hotkeyMu);
    g_hotkeyStop.enabled = true;
    g_hotkeyStop.spec = spec;
    g_hotkeyStop.text = canon;
    return true;
}
HotkeySlot GetHotkeyRelease() {
    std::lock_guard<std::mutex> g(g_hotkeyMu);
    return g_hotkeyRelease;
}
HotkeySlot GetHotkeyStop() {
    std::lock_guard<std::mutex> g(g_hotkeyMu);
    return g_hotkeyStop;
}
bool MatchHotkey(const HotkeySpec& spec) {
    if (spec.vk == 0) return false;
    if (!AsyncKeyDown(spec.vk)) return false;
    return ModsMatch(spec);
}

unsigned char InputPump::ModifierMask() const {
    unsigned char m = 0;
    if (keyDown_[VK_SHIFT]) m |= MODIFIER_SHIFT;
    if (keyDown_[VK_CONTROL]) m |= MODIFIER_CTRL;
    if (keyDown_[VK_MENU]) m |= MODIFIER_ALT;
    if (keyDown_[VK_LWIN]) m |= MODIFIER_META;
    return m;
}

void InputPump::SendKey(int vk, bool down, bool ext) {
    unsigned char mods = ModifierMask();
    if (ext) mods |= MODIFIER_EXTENDED;
    const int rc = LiSendKeyboardEvent((short)vk, down ? KEY_ACTION_DOWN : KEY_ACTION_UP, (char)mods);
    std::lock_guard<std::mutex> g(stMu_);
    if (rc < 0) {
        st_.errors++;
        return;
    }
    st_.keys++;
    st_.lastVk = vk;
    st_.lastMods = mods & ~MODIFIER_EXTENDED;
    st_.lastExt = (mods & MODIFIER_EXTENDED) ? 1 : 0;
    const double now = NowMs();
    const double gap = now - lastKeyMs_;
    if (lastKeyMs_ > 0.0 && gap > st_.keyMaxGapMs) st_.keyMaxGapMs = gap;
    lastKeyMs_ = now;
}

// 把"我说按下了"的键全部松开。失焦、停流、解锁请求都走这里 —— 远端不能留着某个键按着，
// 那会表现为人物一直朝一个方向跑、或者整段输入变成大写。
void InputPump::ReleaseAllKeys(const char* why) {
    int n = 0;
    // 先松普通键，再松修饰键（否则中间的抬起会带上"shift 已经不在"的掩码）
    for (int pass = 0; pass < 2; ++pass) {
        for (int vk = 0; vk < 256; ++vk) {
            if (!keyDown_[vk]) continue;
            const bool isMod = (vk == VK_SHIFT || vk == VK_CONTROL || vk == VK_MENU || vk == VK_LWIN);
            if ((pass == 0) == isMod) continue;
            keyDown_[vk] = false;
            SendKey(vk, /*down=*/false, IsExtendedVk(vk));
            n++;
        }
    }
    if (n > 0) {
        std::lock_guard<std::mutex> g(stMu_);
        st_.keyUpForced += n;
        st_.keysHeld = 0;
        LOGI("input: 补松 %d 个键（%s）", n, why ? why : "");
    }
}

InputPump::~InputPump() { Stop(); }

// 0.8-B：主机光标通道 0x5509 回包观测（只读，不改渲染/产品行为）。
// 主机在 flags 新增 0x04（cursor_flag_composited），仅当 visible=0 且 Windows 窗口移动/
// 尺寸调整循环把光标合成进桌面帧时置位：visible=1 正常显示；visible=0 且 composited=1
// 被合成进桌面帧；visible=0 且 composited=0 真不可见。common-c 把 28 字节头回调上来，
// 这里只在状态变化时落一条日志，供确认客户端确实读到了新位。
static void OnHostLocalCursorUpdate(uint8_t flags, uint32_t shape_id, uint16_t width, uint16_t height) {
    const bool visible = (flags & 0x02u) != 0;
    const bool composited = !visible && (flags & 0x04u) != 0;
    const int state = (visible ? 1 : 0) | (composited ? 2 : 0);
    static std::atomic<int> lastState{-1};
    if (lastState.exchange(state) == state) return;
    LOGI("[输入][主机光标] host_cursor_update flags=0x%02x visible=%d cursor_composited=%s shape_id=%u size=%ux%u",
         (unsigned)flags, visible ? 1 : 0, composited ? "true" : "false",
         (unsigned)shape_id, (unsigned)width, (unsigned)height);
}

bool InputPump::Start(HWND overlay, HWND hostRoot, Renderer* renderer,
                      const std::atomic<bool>* connected, std::string* err) {
    if (!overlay || !IsWindow(overlay)) {
        if (err) *err = "overlay window is not valid";
        return false;
    }
    overlay_ = overlay;
    host_.store(hostRoot);
    renderer_ = renderer;
    connected_ = connected;
    // 0.8-B：注册 0x5509 回包观测回调（只读日志，不改光标通道行为）。
    LiSetLocalCursorUpdateCallback(&OnHostLocalCursorUpdate);
    // 0.6-B1：先把上一次硬杀可能留下的裁剪/光标状态恢复，再启动输入线程。
    RestoreDesktopInputState("输入线程启动");

    wake_ = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    ready_ = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    if (!wake_ || !ready_) {
        if (err) *err = "CreateEvent failed";
        Stop();
        return false;
    }
    stop_ = false;
    startOk_ = false;
    thread_ = std::thread([this] { Run(); });

    // Report setup failures (window class, raw input registration) to the caller instead of
    // discovering them later as "the mouse just does nothing".
    const DWORD w = WaitForSingleObject(ready_, 3000);
    const bool ok = (w == WAIT_OBJECT_0) && startOk_.load();
    if (ready_) {
        CloseHandle(ready_);
        ready_ = nullptr;
    }
    if (!ok) {
        if (err) *err = "input thread failed to initialise (raw input sink)";
        Stop();
        return false;
    }
    return true;
}

void InputPump::Stop() {
    if (!thread_.joinable()) {
        if (wake_) {
            CloseHandle(wake_);
            wake_ = nullptr;
        }
        return;
    }
    stop_ = true;
    // 断线/停流也要走同一条释放路径：裁剪放开、本地光标恢复、余量丢掉。
    // input 线程正常退出时也会做，这里兜底，避免线程卡住时把用户桌面锁在一个隐形小窗口里。
    if (lockApplied_.load() || locked_.load()) {
        locked_.store(false);
        ClipCursor(nullptr);
        SystemParametersInfoW(SPI_SETCURSORS, 0, nullptr, 0);
        SetCursorPos(savedPos_.x, savedPos_.y);
        accX_ = 0;
        accY_ = 0;
        lockApplied_.store(false);
        g_hidePictureCursor.store(false);
        LOGI("input: Stop() 兜底解锁，裁剪已放开");
    }
    if (wake_) SetEvent(wake_);
    thread_.join();
    if (wake_) {
        CloseHandle(wake_);
        wake_ = nullptr;
    }
}

// 0.6.2-D2：只服务 IPC unlock（0.2-03 页面/主进程的旧 lock/unlock 通道；关标签、切标签收尾会发），
// 不再在这里提前清 locked_——旧的清零只动 locked_ 不 ExitLock，新的捕获由 lockApplied_ 驱动，那样会漏放裁剪。
// 真正放开裁剪 / 清 lockApplied_ / 清 locked_ 统一由 input 线程在 flush 段（why==0）执行。
// 不置 userReleasedInMode_：IPC unlock 是环境/页面事件，不是「本档内不再自动重捕」的显式释放。
bool InputPump::ReleaseLock() {
    flushWhy_.store(0);
    flushReq_ = true;   // 由 input 线程执行，跨线程只递标志
    return lockApplied_.load() || locked_.load();
}

// 0.6.2-D2：quit 紧跟 unlock 时，主线程在 Stop() 之前等 input 线程把 pending 解锁请求的 flush 段跑完。
// 只影响收到过 unlock 的退出路径；没有 pending 请求时立刻返回，不拖慢正常退出。
void InputPump::DrainPendingUnlock(int maxMs) {
    if (!flushReq_.load() && !flushBusy_.load()) return;
    draining_.store(true);
    const double t0 = NowMs();
    while ((flushReq_.load() || flushBusy_.load()) && NowMs() - t0 < (double)maxMs) {
        Sleep(2);
    }
}

// 断流路径：鼠标按住 + 键盘按住都要松。断网时这些包未必到得了主机（控制通道可能已经死了），
// 但只要还活着就救回来；送不出去也不会比"什么都不发"更糟。
void InputPump::RequestReleaseAll(bool streambreak) {
    if (streambreak) flushWhy_.store(1);
    flushReq_ = true;
}

// 0.2-11 仅观看：进来时把"我按下过"的键和按钮补一次松，之后一个包都不发。
// down_ / keyDown_ 只在 input 线程读写，所以这里只递标志。
void InputPump::SetWatchOnly(bool on) {
    const bool was = watchOnly_.exchange(on);
    if (on && !was) {
        flushWhy_.store(2);
        flushReq_ = true;
    }
}

// 0.10 卡5：菜单闸。与仅观看完全独立：入口处两个原子位各管各的，谁都不改写对方。
// 进闸时和 SetWatchOnly 一样补松已按下的键/鼠标（flushWhy_=4，由 input 线程执行）；
// 复位的同一步清掉「本闸内已报过 UIMENU down」标记，下一次开菜单还能上报首击。
void InputPump::SetMenuGate(bool on) {
    const bool was = menuGate_.exchange(on);
    if (!on) {
        menuFirstDownReported_.store(false);
        // 注意：menuSwallowLeftUp_ 不在这里清 —— 它要在闸复位之后拦住那次首击的左键抬起。
        return;
    }
    if (!was) {
        menuFirstDownReported_.store(false);
        menuSwallowLeftUp_.store(false);
        flushWhy_.store(4);
        flushReq_ = true;
    }
}

// 裁剪守护：ClipCursor 是桌面级的，谁设的谁该放开；进程被硬杀就没人放了（实测光标会一直
// 夹在卡片矩形里）。这里起一个独立小进程盯着父 pid，父一走就把裁剪清掉。
void SpawnClipGuard(const RECT& card) {
    wchar_t exe[MAX_PATH * 2] = {0};
    if (!GetModuleFileNameW(nullptr, exe, MAX_PATH * 2)) return;
    wchar_t cmd[MAX_PATH * 2 + 128];
    swprintf(cmd, sizeof(cmd) / sizeof(cmd[0]),
             L"\"%ls\" --clip-guard %lu %ld %ld %ld %ld", exe,
             (unsigned long)GetCurrentProcessId(), (long)card.left, (long)card.top,
             (long)card.right, (long)card.bottom);
    STARTUPINFOW si{};
    si.cb = sizeof(si);
    PROCESS_INFORMATION pi{};
    // bInheritHandles = FALSE：别把 stdin/stdout 管道带给守护进程，否则宿主读不到 EOF。
    if (CreateProcessW(nullptr, cmd, nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr, nullptr,
                       &si, &pi)) {
        LOGI("input: 裁剪守护已启动 pid=%lu", pi.dwProcessId);
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
    } else {
        LOGI("input: 裁剪守护启动失败 %lu", GetLastError());
    }
}

int RunClipGuard(unsigned parentPid, const RECT& card) {
    HANDLE parent = OpenProcess(SYNCHRONIZE, FALSE, parentPid);
    if (!parent) return 1;
    for (;;) {
        const DWORD w = WaitForSingleObject(parent, 400);
        if (w == WAIT_OBJECT_0) {
            RECT cur{};
            if (GetClipCursor(&cur) && cur.left == card.left && cur.top == card.top &&
                cur.right == card.right && cur.bottom == card.bottom) {
                ClipCursor(nullptr);   // 父进程没来得及放开就走了：替它放
            }
            // 0.6-B1：旧版用 SetSystemCursor 改过全局光标表；这里顺手从注册表还原一次，
            // 保证哪怕旧版本残留也一并清掉（新版本身只按窗口隐藏，不改系统光标表）。
            // 另外按窗口隐藏时，父进程被硬杀后当前光标可能还缓存着透明句柄，这里主动
            // 把当前光标切回标准箭头（不依赖用户先动一下鼠标）。
            SystemParametersInfoW(SPI_SETCURSORS, 0, nullptr, 0);
            SetCursor(LoadCursorW(nullptr, IDC_ARROW));
            CloseHandle(parent);
            return 0;
        }
        if (w == WAIT_FAILED) {
            CloseHandle(parent);
            return 1;
        }
        RECT cur{};
        // 正常人已经自己放开或换了矩形，就别再插手
        if (GetClipCursor(&cur) && (cur.left != card.left || cur.top != card.top ||
                                    cur.right != card.right || cur.bottom != card.bottom)) {
            CloseHandle(parent);
            return 0;
        }
    }
}

// 0.6-B1：新会话/自动重连启动前先把桌面级输入状态兜底还原。
// 上一次进程被硬杀可能留下 ClipCursor 裁剪，或旧版透明系统光标；这里无条件清掉，
// 再继续串流（失败只记日志，不阻断会话）。
void RestoreDesktopInputState(const char* why) {
    RECT cur{};
    const bool clipped = GetClipCursor(&cur) != 0;
    ClipCursor(nullptr);
    const BOOL ok = SystemParametersInfoW(SPI_SETCURSORS, 0, nullptr, 0);
    LOGI("input: 启动兜底恢复桌面输入状态（%s）裁剪=%s SPI_SETCURSORS=%s", why ? why : "",
         clipped ? "已放开" : "无", ok ? "ok" : "fail");
}

// 进入捕获：把本地光标夹在卡片矩形里。
// 0.6.2-D1：中心落点由档位决定——
//   centerCursor=true （智能档相对态）：照旧 SetCursorPos 到卡片中心（相对增量不关心初始位置）；
//   centerCursor=false（使用被控端鼠标档，绝对加锁）：只做 ClipCursor + ClipGuard，不挪光标，
//                     该档「点哪控制哪」，靠捕获完成后立刻发一次绝对位置对齐主机光标。
// 增量跟裁剪无关（raw input 给的是设备位移），所以光标顶到边上继续推，delta 照样往外发。
// 0.6-B1：本地光标的隐藏由画面窗 WM_SETCURSOR 按窗口处理（光标被裁剪在卡片内 = 永远在
// overlay 上），不再调用 SetSystemCursor 改全局系统光标表。
void InputPump::EnterLock(bool centerCursor) {
    GetCursorPos(&savedPos_);
    accX_ = 0;
    accY_ = 0;

    RECT card{};
    if (!overlay_ || !GetWindowRect(overlay_, &card)) {
        card.left = 0;
        card.top = 0;
        card.right = GetSystemMetrics(SM_CXSCREEN);
        card.bottom = GetSystemMetrics(SM_CYSCREEN);
    }
    // 卡片太小时别夹成一条缝（比如刚挂载还没布局）
    if (card.right - card.left < 8 || card.bottom - card.top < 8) {
        const int cx = (card.left + card.right) / 2, cy = (card.top + card.bottom) / 2;
        card.left = cx - 8; card.right = cx + 8;
        card.top = cy - 8; card.bottom = cy + 8;
    }
    ClipCursor(&card);
    SpawnClipGuard(card);
    const int cx = (card.left + card.right) / 2, cy = (card.top + card.bottom) / 2;
    if (centerCursor) SetCursorPos(cx, cy);
    // 0.6.1 口径 A：捕获期间本机箭头保持可见（只显示主控端/本机那个箭头），这里不再把
    // g_hidePictureCursor 置真；本机光标隐不隐藏由 Tick 按档位统一决定。

    LOGI("input: 进入锁定 裁剪=%ld,%ld %ldx%ld 光标回中=%s %d,%d（按档位决定本机光标可见性）",
         card.left, card.top, card.right - card.left, card.bottom - card.top,
         centerCursor ? "是" : "否（被控端档只加裁剪）", cx, cy);
}

// 退出相对模式：放裁剪、恢复光标、还回原位置、丢掉没发出去的余量（否则光标会突然跳一下）。
// 0.6.2-D2：幂等保护——lockApplied_ 与 locked_ 都为假说明本来就没锁，直接 return，
// 避免没锁定也会 SetCursorPos 回旧位置/重复打印退出锁定。判据与线程退出处（lockApplied_ || locked_）一致。
void InputPump::ExitLock(const char* why) {
    if (!lockApplied_.load() && !locked_.load()) return;
    const int dropped = (accX_ != 0 || accY_ != 0) ? (abs(accX_) + abs(accY_)) : 0;
    accX_ = 0;
    accY_ = 0;

    ClipCursor(nullptr);
    RestoreSystemCursors();
    SetCursorPos(savedPos_.x, savedPos_.y);

    {
        std::lock_guard<std::mutex> g(stMu_);
        st_.relDropped += dropped;
    }
    LOGI("input: 退出锁定（%s）丢弃余量 %d px", why ? why : "", dropped);
}

InputPump::Stats InputPump::Snapshot() const {
    std::lock_guard<std::mutex> g(stMu_);
    return st_;
}

// 0.11-I 卡10：判断 w 是不是 root 自己或 root 的后代（子窗口逐级往上找）。
static bool IsSelfOrDescendantOf(HWND w, HWND root) {
    if (!w || !root) return false;
    for (HWND c = w; c; c = GetAncestor(c, GA_PARENT)) {
        if (c == root) return true;
    }
    return false;
}

// 0.11-I 卡10：w 是不是 owner 的附属窗（以 owner 为 owner 的置顶菜单窗等，沿 owner 链往上找）。
static bool IsOwnedByWindow(HWND w, HWND owner) {
    if (!w || !owner) return false;
    for (HWND c = w; c; c = GetWindow(c, GW_OWNER)) {
        if (c == owner) return true;
    }
    return false;
}

bool InputPump::Active() const {
    const HWND host = host_.load();
    if (!overlay_ || !host) return false;
    if (connected_ && !connected_->load()) return false;
    if (!IsWindowVisible(overlay_)) return false;  // host minimised / overlay hidden
    const HWND fg = GetForegroundWindow();
    if (!fg) return false;
    // The overlay never activates (WS_EX_NOACTIVATE), so the foreground window is expected to be
    // the Electron window whose slot we cover. Compare by *process*, not by root window: clicking
    // the page can move focus to a child/other window of the same app, and comparing roots turned
    // that into "user walked away", which silently dropped the second click of every double click.
    //
    // 0.11-I 卡10：多宿主窗口（主窗 + 独立窗）同属一个 Electron 进程，不能再按 PID 判前台：
    // 前台是另一个宿主窗口时，本会话不算前台——否则点独立窗也会被主窗 core 当成「本窗画面内点击」，
    // 既抢走前台（把主窗顶到独立窗上面、打断拖窗），又把这一下点击发给本会话的被控端。
    // 只认本会话自己的宿主窗口 / overlay 自己（含它们的子窗口）以及属于本宿主的置顶窗。
    return IsSelfOrDescendantOf(fg, host) || IsSelfOrDescendantOf(fg, overlay_) || IsOwnedByWindow(fg, host);
}

// 0.13-1：本程序任一顶层窗口在前台都算「串流窗口在前台」。
// 核对实际窗口清单（全部顶层 BrowserWindow 都属 Electron 主进程；core 自身浮窗属本进程）：
//   - 主窗口 / 串流画面窗（host 及其子窗）
//   - 置顶浮层窗（chromeWin，Electron 主进程窗口，focusable=false 但同 PID）
//   - 置顶菜单窗（menuWin，owner=host 由 IsOwnedByWindow 覆盖，也在同一 PID 内）
//   - 0.11 拖出的独立串流窗（detached BrowserWindow，Electron 主进程窗口，同 PID）
//   - smcore 自己的 overlay / 输入窗（overlay_ 及其子窗或本进程 PID）
// 第三方应用进程在前台恒 false。注意：普通鼠标操作（Active/MouseCanAct）仍按本会话宿主隔离，
// 不因本函数放开而把点独立窗的鼠标事件发给主窗那一路。
bool InputPump::OursForeground() const {
    const HWND host = host_.load();
    if (!overlay_ || !host) return false;
    if (connected_ && !connected_->load()) return false;
    if (!IsWindowVisible(overlay_)) return false;  // host minimised / overlay hidden
    const HWND fg = GetForegroundWindow();
    if (!fg) return false;
    if (IsSelfOrDescendantOf(fg, host) || IsOwnedByWindow(fg, host)) return true;
    if (fg == overlay_ || IsSelfOrDescendantOf(fg, overlay_)) return true;
    DWORD fgPid = 0;
    GetWindowThreadProcessId(fg, &fgPid);
    if (!fgPid) return false;
    if (fgPid == GetCurrentProcessId()) return true;  // 本 core 的窗口（overlay / 输入窗 / 兜底）
    DWORD hostPid = 0;
    GetWindowThreadProcessId(host, &hostPid);
    if (hostPid && fgPid == hostPid) return true;     // Electron 主进程的任一顶层窗（主窗/独立窗/浮层/菜单窗）
    return false;
}

// 0.6.4-D：键盘放行判据（替代 0.6.4-A 的 Active() || MouseCanAct()）。
//   1) 0.13-1：本程序任一顶层窗口在前台（OursForeground：主窗/画面窗/浮层/菜单窗/独立窗）→ 放行；
//   2) 兜底口径（第 4 步前台获取在某些环境仍拿不到前台时）：只允许「前台为空 / 桌面 / 任务栏 / 本程序」，
//      前台是任何第三方应用（记事本、浏览器…）时一律不转发。
// MouseCanAct() 只表示「鼠标能否操作画面」，不参与键盘放行——光标停在画面内、前台是别的应用时
// 键盘必须一个字节都不发（否则输入既进前台应用又进被控端 = 双发）。
bool InputPump::KeyboardAllowed() const {
    const HWND host = host_.load();
    if (!overlay_ || !host) return false;
    if (connected_ && !connected_->load()) return false;
    if (!IsWindowVisible(overlay_)) return false;
    const HWND fg = GetForegroundWindow();
    if (!fg) return true;  // 前台为空
    // 0.13-1：前台判定放开——主窗口、串流画面窗、置顶浮层/菜单窗、0.11 拖出的独立串流窗
    // 任何一个顶层窗口在前台都算本程序（不再把独立窗/浮层当第三方）。
    if (OursForeground()) return true;
    DWORD fgPid = 0;
    GetWindowThreadProcessId(fg, &fgPid);
    if (fg == overlay_ || fgPid == GetCurrentProcessId()) return true;
    wchar_t cls[64]{};
    if (GetClassNameW(fg, cls, 64) > 0) {
        if (wcscmp(cls, L"Progman") == 0 || wcscmp(cls, L"WorkerW") == 0 ||
            wcscmp(cls, L"Shell_TrayWnd") == 0 || wcscmp(cls, L"Shell_SecondaryTrayWnd") == 0)
            return true;
    }
    return false;
}

bool InputPump::MouseCanAct() const {
    if (!renderer_) return false;
    if (paused_ && paused_->load()) return false;
    // 0.6.4-A：画面窗隐藏（宿主最小化等）时不算「画面可用」。
    if (!overlay_ || !IsWindowVisible(overlay_)) return false;
    FrameMap m;
    if (!renderer_->GetFrameMap(&m) || !m.valid()) return false;
    POINT p{};
    if (!GetCursorPos(&p)) return false;
    // 0.6.4-A：若前台是别的应用，且光标正落在那个前台窗口的矩形里，说明用户人已经在别的
    // 应用里，不算画面可用。0.6.4-D：此判据只服务于「鼠标能否操作画面」/ HUD mouse=，
    // 不再承担键盘失焦保护（键盘只认 Active()/KeyboardAllowed()，前台是第三方一律不转发）。
    // 不用 WindowFromPoint 判归属：overlay 是 WS_EX_TRANSPARENT，会被跳过，且桌面其它窗口
    // （安装器弹窗等）会干扰命中；这里只看前台窗口矩形，前台仍是我们（Electron/overlay）时直接放行。
    {
        const HWND fg = GetForegroundWindow();
        if (fg && fg != overlay_ && !IsSelfOrDescendantOf(fg, overlay_)) {
            const HWND host = host_.load();
            // 0.11-I 卡10：前台是本会话自己的宿主/属于本宿主的置顶窗 → 直接放行；
            // 其它窗口（含同一个 Electron 进程里的另一个宿主窗＝独立窗）一律按「别的窗口」处理：
            // 光标落在那个前台窗口的矩形里，就不算本画面可用（否则光标划过被独立窗盖住的主窗画面也算可用）。
            const bool ownFamily = IsSelfOrDescendantOf(fg, host) || IsOwnedByWindow(fg, host);
            RECT fr{};
            if (!ownFamily && GetWindowRect(fg, &fr) && p.x >= fr.left && p.x < fr.right &&
                p.y >= fr.top && p.y < fr.bottom)
                return false;
        }
    }
    if (!ScreenToClient(overlay_, &p)) return false;   // 和 Target() 同一套换算
    return p.x >= m.rx && p.x < m.rx + m.rw && p.y >= m.ry && p.y < m.ry + m.rh;
}

// 0.6.1：现在只用于日志回显「光标在不在画面里」（门 接管=）。悬停接管已经删掉：
// 窗口没有焦点时一个位置包都不发（口径 B），点击画面由画面窗自己取回焦点。
// 0.6.4-D：MouseCanAct/HoverOnly 只服务鼠标能否操作画面与回显，不再参与键盘放行。
bool InputPump::HoverOnly() const {
    if (lockApplied_.load()) return false;             // 锁定期间走相对模式，绝对位置一律不发
    return MouseCanAct();
}

bool InputPump::Target(FrameMap* map, int* fx, int* fy, bool allowOutside) const {
    if (!renderer_) return false;
    FrameMap m;
    if (!renderer_->GetFrameMap(&m) || !m.valid()) return false;

    POINT p{};
    if (!GetCursorPos(&p)) return false;
    if (!ScreenToClient(overlay_, &p)) return false;

    int cx = p.x - m.rx;
    int cy = p.y - m.ry;
    const bool inside = (cx >= 0 && cy >= 0 && cx < m.rw && cy < m.rh);
    if (!inside) {
        // A click in a black bar must do nothing at all. Clamping it to the edge is exactly the
        // bug this task exists to kill, so outside means "no target" unless the caller is
        // finishing a drag (a held button keeps tracking, clamped, the way a captured mouse does).
        if (!allowOutside) return false;
        cx = cx < 0 ? 0 : (cx >= m.rw ? m.rw - 1 : cx);
        cy = cy < 0 ? 0 : (cy >= m.rh ? m.rh - 1 : cy);
    }

    // Client pixel centre -> frame pixel. Inverting the draw mapping properly means the "-0.5":
    // frame pixel f is drawn at c = (f + 0.5) * rw / frameW - 0.5, so going back must undo both
    // the half-pixel and the truncation, otherwise every row picks up a constant offset.
    double x = ((double)cx + 0.5) * (double)m.frameW / (double)m.rw - 0.5;
    double y = ((double)cy + 0.5) * (double)m.frameH / (double)m.rh - 0.5;
    int ix = (int)std::lround(x);
    int iy = (int)std::lround(y);
    if (ix < 0) ix = 0;
    if (iy < 0) iy = 0;
    if (ix > m.frameW - 1) ix = m.frameW - 1;
    if (iy > m.frameH - 1) iy = m.frameH - 1;

    if (map) *map = m;
    if (fx) *fx = ix;
    if (fy) *fy = iy;
    return true;
}

void InputPump::SendPosition(const FrameMap& m, int fx, int fy, bool force) {
    const double now = NowMs();
    if (!force) {
        // 0.6.1：取消 1 秒保活补发——静止时每秒那一包会把被控端的光标拉回原位（第一段取证实测
        // 12 秒被拉回 12 次、间隔≈1.0s）。现在只有映射后的坐标变了才发；「停手 500ms 就不发」
        // 由 Tick 里的发送门槛负责。
        const bool same = (fx == lastFx_ && fy == lastFy_);
        if (same) return;
        if (lastSendMs_ > 0.0 && now - lastSendMs_ < kMinSendIntervalMs) return;
    }
    // x/y are in the frame's own pixel grid and frameW/frameH are the reference plane, so the
    // library does the 0-65535 normalisation for us (and applies its own edge workaround).
    const int rc = LiSendMousePositionEvent((short)fx, (short)fy, (short)m.frameW, (short)m.frameH);
    {
        std::lock_guard<std::mutex> g(stMu_);
        st_.frameW = m.frameW;
        st_.frameH = m.frameH;
        st_.rx = m.rx;
        st_.ry = m.ry;
        st_.rw = m.rw;
        st_.rh = m.rh;
        if (rc == 0) {
            st_.movesSent++;
            st_.absSentTotal++;
            st_.lastAbsSendMs = now;
            st_.lastFx = fx;
            st_.lastFy = fy;
            // what physically goes on the wire, for the report
            st_.lastNormX = (int)((long long)fx * 65535 / (m.frameW > 1 ? m.frameW - 1 : 1));
            st_.lastNormY = (int)((long long)fy * 65535 / (m.frameH > 1 ? m.frameH - 1 : 1));
            const double gap = now - lastSendMs_;
            if (lastSendMs_ > 0.0 && gap > st_.maxSendGapMs) st_.maxSendGapMs = gap;
            lastSendMs_ = now;
            lastFx_ = fx;
            lastFy_ = fy;
        } else {
            st_.errors++;
        }
    }
}

// 0.6.3-B：本函数语义＝「本机箭头是否应显示」（只用于画面内本机光标隐藏判定）；
// 不再代表「是否走相对发送」（相对发送只看 RelativeSemanticsNow()，0.6.2-D1 起主控端档是绝对不锁档）。
//   Client（使用主控端鼠标）→ true（恒显示本机箭头）；
//   Host（使用被控端鼠标）  → false（只显示被控端箭头）；
//   Smart（智能）           → (!smartRelative_) || userReleasedInMode_：
//       桌面/判不出（非相对态）显示本机箭头；游戏（相对态）隐藏；Ctrl+Alt+Enter 释放态强制显示。
// 智能档降级（主机不报能力位或本会话发包失败置 degraded）时由隐藏判定那边另行置为隐藏，不靠本函数。
bool InputPump::ClientMouseSemantics() const {
    const int mm = mouseMode_.load();
    if (mm == (int)MouseMode::Client) return true;
    if (mm == (int)MouseMode::Smart) return !smartRelative_.load() || userReleasedInMode_;
    return false;
}

// 0.6.2-D1：当前是否「相对语义」——只有智能档求值为相对态时为真。
// 锁定不再等于相对：使用被控端鼠标档是「绝对加锁」（捕获后仍发绝对位置），
// 使用主控端鼠标档是「绝对不锁」；只有智能档相对态走相对增量。
bool InputPump::RelativeSemanticsNow() const {
    return mouseMode_.load() == (int)MouseMode::Smart && smartRelative_.load();
}

// 0.6.3-B：主机光标通道的档位参与条件改为「使用主控端鼠标」或「智能」两档。
// 口径变更：推翻 0.6.1-C2「智能档自动相对态不碰主机光标」——0.6.3 起智能档整档也走主机光标通道
// （桌面/判不出＝只显示本机箭头，主机不画光标；游戏＝相对移动+锁定+隐藏所有箭头，主机也不画光标）。
// 「使用被控端鼠标」档不碰主机光标通道：主机自己画光标，本机箭头隐藏。
// 函数名沿用历史名称（ExplicitClientMouseMode），不要按名字再改回「只认 Client 档」。
bool InputPump::ExplicitClientMouseMode() const {
    const int mm = mouseMode_.load();
    return mm == (int)MouseMode::Client || mm == (int)MouseMode::Smart;
}

// 0.6.1：刷新本机鼠标输入活动时间戳。鼠标移动（raw input 或光标位置变化）、按键、滚轮都走这里。
void InputPump::NoteInput() {
    const double now = NowMs();
    lastInputMs_ = now;
    std::lock_guard<std::mutex> g(stMu_);
    st_.lastInputMs = now;
}

// 0.6.1-D：是否已经拿到首帧（渲染器已经把画幅几何发布出来）。
// 主机的光标通道开启请求要等采集后端初始化完成才受理（producer_available，ddx/vdd 才为真），
// 刚连上还没出首帧就发会被主机忽略；所以主控端档的 mode=1 等首帧后再发。
bool InputPump::FirstFrameReady() const {
    if (!renderer_) return false;
    FrameMap m{};
    return renderer_->GetFrameMap(&m) && m.valid();
}

// 0.6.3-B：按「档位 + 能力位 + 连接状态 + 首帧」维护主机光标通道（Sunshine IDX_CURSOR 0x5509）。
// 参与档位＝使用主控端鼠标(client) 或 智能(smart)（见 ExplicitClientMouseMode；0.6.3-B 推翻 0.6.1-C2
// 「智能档不碰主机光标」）：
//   connected && !watchOnly && 档位参与 && 有能力位 && 未降级 && 拿到首帧
//     → 发一次 mode=1（载荷 {1,1,0,0}）：主机按会话停画光标（不改 display_cursor），不再把光标叠进视频。
//   「使用被控端鼠标」档 / 离开参与档 / 断流 / 输入线程退出 → 发一次 mode=0（会话结束主机也会自动
//   remove_session 关闭，显式关是双保险）。断流时通道已不在，发不出去也直接清账，等新会话按新状态重来。
//
// 降级判据（0.6.3-B 硬要求，别改回去）：
//   第一判据＝握手能力位（不是发包返回值）：会话建立后读 LiGetHostFeatureFlags() 判 bit 0x40
//   （cursor_shape，主机仅在 cursor_channel::producer_available() 为真即 ddx/vdd 后端时置位）。
//   缺失（老版本主机、ram 回退后端）→ 本次会话不置 hostCursorCapable_，wantOn 恒假，不发 0x5509，
//   由本机箭头隐藏判定走「降级旧行为」：隐藏本机箭头、只显示被控端箭头。
//   为什么必须加这一条：LiSendCursorModePacket 返回 0 只代表包已进 enet 队列，不代表主机受理；
//   主机在 producer 缺失时走 stream.cpp 的静默忽略分支、不回错误。只看返回值，会在 ram 回退后端的
//   主机上出现「客户端显示本机箭头 + 主机仍在画光标」＝双箭头，违反本卡硬约束。
//   能力位每会话重读一次，禁止跨会话缓存（InputPump 随会话进程新建，成员变量天然不跨会话）。
//   第二判据＝发包返回值：有能力位时才发 mode=1。返回 -1（控制流未加密 v2 / 未连接 / send 失败）
//   按 kHostCursorRetryMs 重试；连续失败达 3 次或自首次失败累计 1500ms 仍未成功 → 本次会话置
//   hostCursorDegraded_：停发、本机箭头隐藏回到旧行为、记一条日志，不再反复重试。
void InputPump::UpdateHostCursorState() {
    // 第一判据：握手能力位，只读一次（首次进入本函数时；此时会话已建立、RTSP 握手已完成）。
    if (!hostCursorCapableRead_) {
        hostCursorCapableRead_ = true;
        const uint32_t ff = LiGetHostFeatureFlags();
        hostCursorCapable_ = (ff & kHostCursorFeatureCursorShape) != 0;
        LOGI("[输入][主机光标] 会话能力位 LiGetHostFeatureFlags=0x%x cursor_shape(0x40)=%d → %s",
             ff, hostCursorCapable_ ? 1 : 0,
             hostCursorCapable_
                 ? "智能档/主控端档走主机光标通道（0x5509 mode=1）"
                 : "主机不报 cursor_shape：本次会话智能档不发 0x5509，降级旧行为（隐藏本机箭头，只显示被控端箭头）");
    }
    const bool connected = !connected_ || connected_->load();
    // 0.10 卡5：菜单闸期间同样不算参与（与仅观看一致，菜单打开时不发 0x5509；关菜单后恢复）。
    const bool wantOn = connected && !watchOnly_.load() && !menuGate_.load() && ExplicitClientMouseMode() &&
                        hostCursorCapable_ && !hostCursorDegraded_ && FirstFrameReady();
    const double now = NowMs();
    if (wantOn) {
        if (hostCursorChannelOn_) return;
        if (hostCursorLastTryMs_ > 0.0 && now - hostCursorLastTryMs_ < kHostCursorRetryMs) return;
        hostCursorLastTryMs_ = now;
        const int cursorSendRc = LiSendCursorModePacket(1);
        if (cursorSendRc == 0) {
            hostCursorChannelOn_ = true;
            hostCursorFailLogged_ = false;
            hostCursorFailCount_ = 0;
            hostCursorFirstFailMs_ = 0.0;
            const int mm = mouseMode_.load();
            LOGI("[输入][主机光标] %s档：已发本地光标通道开启请求（IDX_CURSOR 0x5509 mode=1，载荷 {1,1,0,0}；首帧已到，主机将停画光标）",
                 mm == (int)MouseMode::Smart ? "智能" : "主控端鼠标");
        } else {
            // 第二判据：发包返回值。失败累计到门槛就置 degraded，本次会话不再重试。
            hostCursorFailCount_++;
            if (hostCursorFirstFailMs_ <= 0.0) hostCursorFirstFailMs_ = now;
            const double elapsed = now - hostCursorFirstFailMs_;
            if (hostCursorFailCount_ >= kHostCursorFailMax || elapsed >= kHostCursorFailWindowMs) {
                hostCursorDegraded_ = true;
                hostCursorChannelOn_ = false;
                hostCursorLastTryMs_ = 0.0;
                LOGW("[输入][主机光标] 本地光标通道开启请求发送失败（连续 %d 次，自首次失败 %.0fms）：本次会话降级，停发 0x5509，隐藏本机箭头回到旧行为（只显示被控端箭头），不再重试",
                     hostCursorFailCount_, elapsed);
            } else if (!hostCursorFailLogged_) {
                hostCursorFailLogged_ = true;
                LOGW("[输入][主机光标] 本地光标通道开启请求发送失败（控制流未就绪或未加密？），每 %.0fms 重试，不回退快捷键路径；连续 %d 次或累计 %.0fms 未成功即本次会话降级",
                     kHostCursorRetryMs, kHostCursorFailMax, kHostCursorFailWindowMs);
            }
        }
        return;
    }
    if (!hostCursorChannelOn_) return;
    if (!connected) {
        // 断流：主机随会话结束自动关通道，这里尽力发一次 mode=0 后直接清账
        const int rc = LiSendCursorModePacket(0);
        hostCursorChannelOn_ = false;
        hostCursorLastTryMs_ = 0.0;
        hostCursorFailLogged_ = false;
        LOGI("[输入][主机光标] 断流/失联：已尽力发本地光标通道关闭请求（IDX_CURSOR 0x5509 mode=0，返回 %d；主机随会话结束自动关闭）", rc);
        return;
    }
    if (hostCursorLastTryMs_ > 0.0 && now - hostCursorLastTryMs_ < kHostCursorRetryMs) return;
    hostCursorLastTryMs_ = now;
    if (LiSendCursorModePacket(0) == 0) {
        hostCursorChannelOn_ = false;
        hostCursorLastTryMs_ = 0.0;
        hostCursorFailLogged_ = false;
        LOGI("[输入][主机光标] 离开主控端/智能档：已发本地光标通道关闭请求（IDX_CURSOR 0x5509 mode=0，载荷 {1,0,0,0}；主机恢复画光标）");
    } else if (!hostCursorFailLogged_) {
        hostCursorFailLogged_ = true;
        LOGW("[输入][主机光标] 本地光标通道关闭请求发送失败（控制流未就绪？），每 %.0fms 重试，不回退快捷键路径", kHostCursorRetryMs);
    }
}

void InputPump::ReleaseAllButtons() {
    for (const ButtonMap& b : kButtons) {
        if (!down_[b.slot]) continue;
        down_[b.slot] = false;
        LiSendMouseButtonEvent(BUTTON_ACTION_RELEASE, b.button);
    }
}

// 0.6-B1：把画面区内收到的左键按下/抬起转给 Electron 页面（main 收到后 sendInputEvent），
// 页面用既有的 pointerdown → renderer.lock IPC 进入捕获。页面是独立进程，os 级点击穿不过去。
void InputPump::EmitPageClick(bool down) {
    if (!down && !pageClickDown_) return;
    if (down && pageClickDown_) return;
    pageClickDown_ = down;
    std::printf("uipage %s\n", down ? "down" : "up");
    std::fflush(stdout);
}

// 0.6.4-D：画面内左键按下 → 通知 Electron 主进程 win.focus() 把宿主窗口拿回前台。
// 与 uipage 分开：uipage 只给智能档/捕获入口做页面点击注入；uifocus 只负责前台获取。
void InputPump::EmitFocusRequest() {
    std::printf("uifocus down\n");
    std::fflush(stdout);
}

InputPump::SmartDecision InputPump::EvalSmart(bool* fullOut, bool* cursorInOut, bool* focusedOut,
                                               bool* lockedOut, int* appOut, bool* clickedOut) const {
    SmartDecision d;
    const bool full = dispMode_.load() == 1;
    bool valid = false;
    FrameMap m{};
    if (renderer_ && renderer_->GetFrameMap(&m) && m.valid()) valid = true;
    bool cursorIn = false;
    if (valid) {
        POINT p{};
        if (GetCursorPos(&p) && ScreenToClient(overlay_, &p)) {
            cursorIn = p.x >= m.rx && p.x < m.rx + m.rw && p.y >= m.ry && p.y < m.ry + m.rh;
        }
    }
    const bool focused = Active();
    const bool locked = locked_.load();
    const int app = appKind_.load();
    const bool clicked = clickedInPicture_;
    if (fullOut) *fullOut = full;
    if (cursorInOut) *cursorInOut = cursorIn;
    if (focusedOut) *focusedOut = focused;
    if (lockedOut) *lockedOut = locked;
    if (appOut) *appOut = app;
    if (clickedOut) *clickedOut = clicked;
    d.valid = valid;

    const bool connected = !connected_ || connected_->load();
    if (!connected || !valid) {
        d.relative = false;
        d.reason = "state_unreadable_fallback_absolute";
        d.fallback = 1;
        return d;
    }
    if (locked) {
        d.relative = true;
        d.reason = "locked_keep_relative";
        return d;
    }
    if (app == (int)AppKind::Desktop) {
        d.relative = false;
        d.reason = "desktop_default_absolute";
        return d;
    }
    if (app == (int)AppKind::NonDesktop) {
        if (full && focused && cursorIn) {
            d.relative = true;
            d.reason = "non_desktop_fullscreen_relative";
        } else if (full) {
            d.relative = false;
            d.reason = "non_desktop_fullscreen_not_ready_absolute";
        } else {
            d.relative = false;
            d.reason = "non_desktop_windowed_absolute";
        }
        return d;
    }
    if (full && clicked) {
        d.relative = true;
        d.reason = "unknown_fullscreen_clicked_relative";
        return d;
    }
    d.relative = false;
    d.reason = "insufficient_evidence_fallback_absolute";
    d.fallback = 1;
    return d;
}

void InputPump::LogSmart(const SmartDecision& d, bool full, bool cursorIn, bool focused, bool locked,
                         int app, bool clicked) {
    const char* appS = app == (int)AppKind::Desktop ? "desktop"
                       : app == (int)AppKind::NonDesktop ? "non_desktop" : "unknown";
    char rect[64];
    if (d.valid && renderer_) {
        FrameMap m{};
        if (renderer_->GetFrameMap(&m) && m.valid()) {
            std::snprintf(rect, sizeof(rect), "%d,%d,%d,%d", m.rx, m.ry, m.rw, m.rh);
        } else {
            std::snprintf(rect, sizeof(rect), "invalid");
        }
    } else {
        std::snprintf(rect, sizeof(rect), "invalid");
    }
    std::printf("[输入][智能] decision=%s mapping=%s reason=%s fallback=%d full=%d rect=%s cursorIn=%s "
                "locked=%d focused=%d app=%s clicked=%d\n",
                d.relative ? "relative" : "absolute",
                d.relative ? "relative-locked" : "absolute-unlocked", d.reason, d.fallback, full ? 1 : 0,
                rect, d.valid ? (cursorIn ? "1" : "0") : "?", locked ? 1 : 0, focused ? 1 : 0, appS,
                clicked ? 1 : 0);
    std::fflush(stdout);
}

void InputPump::Tick() {
    const double now = NowMs();
    {
        std::lock_guard<std::mutex> g(stMu_);
        st_.ticks++;
        if (lastTickMs_ > 0.0) {
            const double gap = now - lastTickMs_;
            if (gap > st_.maxTickGapMs) st_.maxTickGapMs = gap;
        }
    }
    lastTickMs_ = now;

    // 0.6.1：光标位置变化也算本机鼠标输入活动（raw input 之外，触控板/脚本挪光标也能刷新
    // 空闲释放的 500ms 门槛）。光标没动就什么都不做，静止释放后这里不会把时间戳顶起来。
    {
        POINT cp{};
        if (GetCursorPos(&cp)) {
            // 0.10 卡5：菜单闸内的光标挪动不算「本机输入活动」——否则闸内挪鼠标会刷新 lastInputMs_，
            // 闸复位后立刻触发「停手释放后恢复 → 强制补发一次绝对位置对齐」，把闸内那一下点击的坐标
            // 以位置包形式漏到主机（实测 A 机光标被拉过去）。仅观看不在此列，口径不变。
            if (hasCursorSeen_ && (cp.x != lastCursorX_ || cp.y != lastCursorY_) && !menuGate_.load()) NoteInput();
            lastCursorX_ = cp.x;
            lastCursorY_ = cp.y;
            hasCursorSeen_ = true;
        }
    }

    // 0.6.4-B：本机光标隐藏态（hide=）随 hud 行一起推给界面，全屏浮层窗据此把自身 CSS 光标设为 none，
    // 避免透明置顶 chromeWin 在 pointermove 时把系统光标换回箭头（见本拍下方 hud 输出块）。

    // 0.6-B1：应用来自主进程的配置（切换即生效，不重连）。
    // 0.6.2-D1 档位→行为映射：
    //   使用主控端鼠标(client) = absolute-unlocked（绝对定位、不捕获、不裁剪）
    //   使用被控端鼠标(host)   = absolute-locked  （绝对定位加捕获）
    //   智能(smart)            = 默认 absolute-unlocked，求值为相对态时 relative-locked
    {
        const int req = mouseModeReq_.load();
        if (req != mouseMode_.load()) {
            mouseMode_.store(req);
            const char* name = req == (int)MouseMode::Smart ? "smart"
                               : (req == (int)MouseMode::Host ? "host" : "client");
            const char* behavior = req == (int)MouseMode::Client ? "absolute-unlocked"
                                   : req == (int)MouseMode::Host ? "absolute-locked"
                                   : (smartRelative_.load() ? "relative-locked" : "absolute-unlocked");
            userReleasedInMode_ = false;   // 换档即清「本档强制释放」标志
            pendingCapture_ = false;
            pendingCaptureSmart_ = false;
            if (req == (int)MouseMode::Client) {
                // 0.6.2-D1：主控端档＝绝对定位、不捕获、不裁剪。从锁定档切过来时立刻退出捕获
                // （放开裁剪/还原光标位置），并置 needPosSync_：下一拍立刻发一次绝对位置对齐主机光标。
                locked_.store(false);
                needLockNow_.store(false);
                if (lockApplied_.load()) {
                    ReleaseAllButtons();
                    ExitLock("切到使用主控端鼠标档（绝对不锁）");
                    lockApplied_.store(false);
                }
                needPosSync_.store(true);
                flushWhy_.store(3);
                flushReq_ = true;
            } else if (req == (int)MouseMode::Host) {
                // 0.6.2-D1：被控端档＝绝对定位加捕获。下一拍 want=true 走 EnterLock(false)：
                // 只加裁剪，不把光标挪到画面中心。
                locked_.store(false);
                needLockNow_.store(true);
                flushWhy_.store(3);
                flushReq_ = true;
            }
            LOGI("[输入][模式] mouseMode=%s 行为=%s（切换即生效，不重连）", name, behavior);
        }
        const int sreq = sysKeysModeReq_.load();
        if (sreq != sysKeysMode_.load()) {
            sysKeysMode_.store(sreq);
            LOGI("[输入][系统键] syskeysMode=%s",
                 sreq == (int)SysKeysMode::Off ? "CSK_OFF"
                 : (sreq == (int)SysKeysMode::Fullscreen ? "CSK_FULLSCREEN" : "CSK_ALWAYS"));
        }
    }

    // 0.6.2-D2：已撤掉 Ctrl+Alt+Shift+Z 捕获/释放快捷键（与 Ctrl+Alt+Enter 重叠），Z 组合恢复为普通按键转发。

    // 0.6.3-A3：释放鼠标键位改为从配置读（默认 Ctrl+Alt+Enter，与旧行为一致）。
    // 任何档位任何时刻都生效（含锁定中）；修饰键必须完全一致，取上升沿（caeComboPrev_）。
    // 0.6.4-A 口径：明确两态、释放态保持——
    //   第一次按：必定进入「已释放」（userReleasedInMode_=true 并保持）；补松按键/按钮 + 若在捕获中
    //             立刻 ExitLock + locked_=false + lockApplied_=false；直到「再按一次」或「画面内左键点击」才恢复。
    //   再按一次：清除释放标志（恢复捕获/绝对发送），等效于「画面内左键点击」。
    // 释放 / 恢复两态都由 HUD 行尾的 released/mode 字段推给界面提示（Client 档也有可见反馈）。
    {
        const sml::HotkeySlot relHk = GetHotkeyRelease();
        // 0.6.4-E：释放热键判定来源互斥——钩子在时只认钩子路径在物理按下沿置的 pending（含未捕获的
        // Client/释放态，钩子照常跟踪）；钩子不在（安装失败/无钩子）才退回 AsyncKeyDown 上升沿轮询。
        // 不再在捕获关闭时清 hookHotkeySwallowedDown_：按下跨捕获开关的自动重复不能算成第二次按下。
        const bool combo = relHk.enabled && MatchHotkey(relHk.spec);
        // 0.11-C 卡4：释放热键只归可见会话（隐藏会话不响应，避免两路并行时一起被切到释放态）。
        // 0.11-I 卡10：多宿主窗口下进一步按「本会话宿主在前台」归属（主窗与独立窗各自可见时只归聚焦那一路）。
        const bool hotkeyOwner = HotkeyOwner();
        const bool hookPressed = hookInstalled_.load() ? (hotkeyReleasePending_.exchange(false) && hotkeyOwner) : false;
        const bool pollPressed = !hookInstalled_.load() && hotkeyOwner && combo && !caeComboPrev_;
        if (relHk.enabled && (pollPressed || hookPressed)) {
            const int mmNow = mouseMode_.load();
            const char* mmName = mmNow == (int)MouseMode::Smart ? "smart"
                                  : (mmNow == (int)MouseMode::Host ? "host" : "client");
            if (userReleasedInMode_) {
                userReleasedInMode_ = false;
                needLockNow_.store(true);
                needPosSync_.store(true);
                LOGI("input: 快捷键 %s（再次按下） -> 已恢复鼠标（mouseMode=%s，清除本档释放标志，恢复自动捕获/绝对发送）",
                     relHk.text.c_str(), mmName);
            } else {
                userReleasedInMode_ = true;
                needLockNow_.store(false);
                locked_.store(false);
                ReleaseAllButtons();
                // 0.6.4-A：释放路径与鼠标按钮一起补松键盘（日志 input: 补松 N 个键（快捷键释放鼠标））。
                // 恢复路径不需要补松。
                ReleaseAllKeys("快捷键释放鼠标");
                if (lockApplied_.load()) {
                    ExitLock(relHk.text.c_str());
                    lockApplied_.store(false);
                }
                LOGI("input: 快捷键 %s -> 强制释放鼠标（mouseMode=%s，本档内不再自动捕获，"
                     "直到再按一次 %s 或点击画面）",
                     relHk.text.c_str(), mmName, relHk.text.c_str());
            }
        }
        caeComboPrev_ = combo;
    }

    // 0.6-B1：智能档求值（A 卡 04 的 8 个信号 + 固定顺序）。只在智能档生效。
    {
        const int mm = mouseMode_.load();
        if (mm == (int)MouseMode::Smart) {
            bool full = false, cursorIn = false, focused = false, locked = false, clicked = false;
            int app = (int)AppKind::Unknown;
            const SmartDecision d = EvalSmart(&full, &cursorIn, &focused, &locked, &app, &clicked);
            smartRelative_.store(d.relative);
            const bool changed = !smartLogged_ || d.relative != lastSmartRelative_ ||
                                 std::strcmp(d.reason, lastSmartReason_) != 0;
            if (changed) {
                LogSmart(d, full, cursorIn, focused, locked, app, clicked);
                smartLogged_ = true;
                lastSmartRelative_ = d.relative;
                lastSmartReason_ = d.reason;
            }
        } else {
            smartRelative_.store(false);
            smartLogged_ = false;
            lastSmartRelative_ = false;
            lastSmartReason_ = "";
        }
    }

    // 绝对/相对互斥 + 各档捕获（0.6.2-D1 档位→行为映射，与旧语义相反）：
    //   Client（使用主控端鼠标）= absolute-unlocked：want 恒 false，永不捕获、不裁剪；
    //   Host（使用被控端鼠标）  = absolute-locked ：want=true，进入即捕获且档内保持（失焦/断流除外）；
    //   Smart（智能）           = 按 EvalSmart 求值：相对态 relative-locked（want=true），绝对态 absolute-unlocked。
    // 用户显式强制释放（Ctrl+Alt+Enter）后 userReleasedInMode_=true：本档内 want 强制 false，
    // 直到再按一次 Ctrl+Alt+Enter 或画面内左键点击清除标志。
    {
        const int mm = mouseMode_.load();
        bool want = false;
        if (mm == (int)MouseMode::Host) {
            // 0.6.2-D1：切入/重新捕获时置 needLockNow_，由本拍 want=true 走 EnterLock(false)。
            needLockNow_.exchange(false);
            want = !userReleasedInMode_ && Active();
        } else if (mm == (int)MouseMode::Smart) {
            want = smartRelative_.load() && !userReleasedInMode_;
        } else {
            want = false;
        }
        // 0.6.2-D2：退出收尾等解锁请求时，只禁止「解锁之后再被 want 自动重捕」；
        // 本拍仍锁定中要让 flush 段按 why=0 走 ExitLock("解锁请求")，不能在 want 段先被当成普通退锁。
        if (watchOnly_.load() || menuGate_.load() || (draining_.load() && !lockApplied_.load())) want = false;
        const bool applied = lockApplied_.load();
        if (want != applied) {
            if (want) {
                // 0.6.2-D1：被控端档只加裁剪、不挪光标（绝对加锁）；智能档相对态照旧落中心（相对增量）。
                const bool centerCursor = (mm != (int)MouseMode::Host);
                LOGI("input: 进入捕获 原因=%s 行为=%s 光标回中=%s",
                     centerCursor ? "智能档相对态" : "被控端档进入即捕获",
                     centerCursor ? "relative-locked" : "absolute-locked",
                     centerCursor ? "是" : "否（只加裁剪）");
                EnterLock(centerCursor);
                if (mm == (int)MouseMode::Host) needPosSync_.store(true);  // Host 档捕获完成 → 立即发一次绝对位置对齐
            } else {
                // 0.6.2-D2：退出原因三态——失焦（!Active()）优先于「用户强制释放」，
                // 再其次才是回落/切档；不再按档位一律打「用户强制释放」。
                const char* why;
                if (!Active()) {
                    why = "前台切换（失焦）";
                } else if (userReleasedInMode_) {
                    why = (mm == (int)MouseMode::Smart) ? "用户强制释放（智能档本档内不再自动捕获）"
                          : (mm == (int)MouseMode::Host ? "用户强制释放（被控端档本档内不再自动捕获）"
                                                        : "解锁/切换档位");
                } else {
                    why = "解锁/切换档位";
                }
                ReleaseAllButtons();
                ExitLock(why);
            }
            lockApplied_.store(want);
        }
        // 失焦（Alt+Tab）/断流（Active=false）也算退出锁定：走同一条释放路径，裁剪必须放开。
        if (lockApplied_.load() && !Active()) {
            ReleaseAllButtons();
            ExitLock("前台切换");
            lockApplied_.store(false);
            locked_.store(false);
        }
        {
            std::lock_guard<std::mutex> g(stMu_);
            st_.locked = lockApplied_.load();
        }
    }

    // 0.13-1：系统键捕获判定拆成纯函数 DecideSysKeysCapture（core/src/sml_syskeys_policy.h）。
    // 只看：模式 + ① 串流窗口在前台 ② 非仅观看 ③ 画面未暂停（另叠菜单停发闸：菜单打开系统键留本机）。
    // 不再跟 lockApplied_（指针锁定）或鼠标档位有任何关系。
    {
        const int sk = sysKeysMode_.load();
        const bool fgOurs = OursForeground();
        const bool full = dispMode_.load() == 1;
        const bool pausedNow = paused_ && paused_->load();
        const bool watchNow = watchOnly_.load();
        const bool menuNow = menuGate_.load();
        const bool cap = DecideSysKeysCapture(SysKeysCaptureInput{sk, fgOurs, full, watchNow, pausedNow, menuNow});
        static bool lastCapLogged = false;
        if (cap != lastCapLogged) {
            lastCapLogged = cap;
            LOGI("input: 系统键捕获 %s（mode=%d fg=%d full=%d pause=%d watch=%d menu=%d）",
                 cap ? "生效" : "放行本地", sk, fgOurs ? 1 : 0, full ? 1 : 0,
                 pausedNow ? 1 : 0, watchNow ? 1 : 0, menuNow ? 1 : 0);
        }
        sysKeysCaptureActive_.store(cap);
    }

    // 0.6.3-B：智能档整档也参与主机光标通道（见 ExplicitClientMouseMode），进出参与档（含断流/仅观看）
    // 时切换主机光标通道（IDX_CURSOR 0x5509）。放在智能档求值 / 锁定判定之后，用的是本拍最新的档位与锁定状态。
    // 0.6.2-D1：首帧到达也是「立即对齐」的时机（置 needPosSync_，下一拍绝对路径立刻发一次）。
    if (!firstFrameSeen_ && FirstFrameReady()) {
        firstFrameSeen_ = true;
        needPosSync_.store(true);
    }
    UpdateHostCursorState();

    // 0.6.3-B：画面内本机光标的隐藏判定（按档位 + 智能档三态 + 降级）：
    //   使用主控端鼠标：恒不隐藏（显示本机箭头，主机已被 0x5509 停画光标）。
    //   使用被控端鼠标：恒隐藏（只显示被控端箭头，主机自己画光标）。
    //   智能档（d 卡片口径）：桌面/判不出（非相对态）显示本机箭头；游戏（相对态）隐藏本机箭头
    //     ——主机在智能档整档已被 0x5509 停画光标，所以游戏态一个箭头都没有；Ctrl+Alt+Enter 释放态显示本机箭头。
    //   智能档降级（主机不报 cursor_shape 能力位，或本会话 mode=1 发包失败置 degraded）＝旧行为：
    //     恒隐藏本机箭头，只显示被控端箭头（不双箭头）。
    // 仍由画面窗 WM_SETCURSOR 按窗口执行；状态变化时补一条 WM_SETCURSOR 让光标立刻隐藏/恢复。
    {
        const int mmNow = mouseMode_.load();
        const bool clientSem = ClientMouseSemantics();
        const bool smartDegraded = !hostCursorCapable_ || hostCursorDegraded_;
        const bool hideLocal = !clientSem || (mmNow == (int)MouseMode::Smart && smartDegraded);
        const bool inPic = lockApplied_.load() || MouseCanAct();
        // 0.6.4-B：s1 修复——chromeOver_ 进入沿去抖 180ms（离开立即生效）。
        // 只在隐藏判定里用去抖后的值；OnMove/OnButtons 仍读原始 chromeOver_（瞬时量语义不变）。
        const bool chromeRaw = chromeOver_.load();
        if (!chromeRaw) {
            chromeOverSinceMs_ = 0.0;
            chromeOverDebounced_ = false;
        } else if (chromeOverSinceMs_ <= 0.0) {
            chromeOverSinceMs_ = now;
            chromeOverDebounced_ = false;
        } else if (!chromeOverDebounced_ && now - chromeOverSinceMs_ >= kChromeOverDebounceMs) {
            chromeOverDebounced_ = true;
        }
        const bool chromeBlock = chromeOverDebounced_;
        const bool allowed = hideLocal && Active() && !(paused_ && paused_->load()) && !chromeBlock &&
                             overlay_ && IsWindowVisible(overlay_) && inPic;
        if (allowed != g_hidePictureCursor.load()) {
            g_hidePictureCursor.store(allowed);
            LOGI("input: 画面内本机光标 %s（档位=%s 显示本机箭头=%d 智能相对=%d 已释放=%d 降级=%d 能力位=%d 激活=%d 暂停=%d 浮层=%d 画面内=%d 锁定=%d 去抖=%d）",
                 allowed ? "隐藏" : "恢复",
                 mmNow == (int)MouseMode::Smart ? "smart" : (mmNow == (int)MouseMode::Host ? "host" : "client"),
                 clientSem ? 1 : 0, smartRelative_.load() ? 1 : 0, userReleasedInMode_ ? 1 : 0,
                 smartDegraded ? 1 : 0, hostCursorCapable_ ? 1 : 0, Active() ? 1 : 0,
                 (paused_ && paused_->load()) ? 1 : 0, chromeRaw ? 1 : 0, inPic ? 1 : 0,
                 lockApplied_.load() ? 1 : 0, chromeBlock ? 1 : 0);
            if (overlay_) PostMessageW(overlay_, WM_SETCURSOR, (WPARAM)overlay_, MAKELPARAM(HTCLIENT, WM_MOUSEMOVE));
            lastCursorReassertMs_ = now;
        }
        // 0.6.4-B：s1 修复（机制二）——应隐藏且光标在画面内时周期性重设透明光标，压制全屏 chromeWin 把光标换回箭头。
        if (allowed && overlay_ && now - lastCursorReassertMs_ >= kCursorReassertMs) {
            lastCursorReassertMs_ = now;
            PostMessageW(overlay_, WM_SETCURSOR, (WPARAM)overlay_, MAKELPARAM(HTCLIENT, WM_MOUSEMOVE));
        }
    }

    // 界面状态提示：网页层在窗口失焦时收不到鼠标事件（rAF 被节流），所以"鼠标能不能操作"
    // 只能在这里算好推上去。两态分开：mouse = 光标在画面里（能操作）；
    // keyboard = 键盘在转发（0.6.4-A：窗口前台 Active() 或画面可用 MouseCanAct()，不再只认前台）。
    // 0.6.4-A：原有两个字段格式不动，只在行尾追加 released=<0|1> mode=<client|host|smart>，
    // 给界面画「已释放 / 已恢复」HUD 反馈（含当前档位）。
    // 0.6.4-B：行尾再追加 hide=<0|1>（画面上本机箭头是否应隐藏，取本拍去抖后的 g_hidePictureCursor），
    // 供全屏浮层窗 chromeWin 在隐藏档位下把自身 CSS 光标设为 none，压住它把系统光标换回箭头。
    {
        const bool mouseOk = MouseCanAct();
        // 0.6.4-D：keyboard = 键盘放行判据 KeyboardAllowed()（窗口前台 Active()，或兜底口径的
        // 前台为空/桌面/任务栏/本程序；前台是第三方应用恒为 0）。MouseCanAct 不再参与键盘。
        const bool kbOk = KeyboardAllowed();
        const bool releasedNow = userReleasedInMode_;
        const int mmNow = mouseMode_.load();
        const bool hideNow = g_hidePictureCursor.load();
        if (mouseOk != hudMouse_ || kbOk != hudKb_ || releasedNow != hudReleased_ ||
            mmNow != hudMode_ || hideNow != hudHide_) {
            hudMouse_ = mouseOk;
            hudKb_ = kbOk;
            hudReleased_ = releasedNow;
            hudMode_ = mmNow;
            hudHide_ = hideNow;
            std::printf("hud mouse=%d keyboard=%d released=%d mode=%s hide=%d\n", mouseOk ? 1 : 0,
                        kbOk ? 1 : 0, releasedNow ? 1 : 0,
                        mmNow == (int)MouseMode::Smart ? "smart"
                        : (mmNow == (int)MouseMode::Host ? "host" : "client"),
                        hideNow ? 1 : 0);
            std::fflush(stdout);
        }
    }

    // 0.6.2-D2：解锁请求（IPC unlock，flushWhy_==0）：把"我说按下了"的东西全部松开，免得主机那边一直按着。
    // 这是 render 线程请求、input 线程执行，所以只走一个原子标志，不跨线程动 down_。
    if (flushReq_.load()) {
        flushBusy_.store(true);   // 先打忙标记再取走请求：DrainPendingUnlock 不会在两者之间漏看
        if (flushReq_.exchange(false)) {
            for (const ButtonMap& b : kButtons) {
                if (!down_[b.slot]) continue;
                down_[b.slot] = false;
                LiSendMouseButtonEvent(BUTTON_ACTION_RELEASE, b.button);
            }
            const int why = flushWhy_.exchange(0);   // 0=解锁请求 1=断流 2=进入仅观看 3=快捷键/切换档位 4=进入菜单闸
            ReleaseAllKeys(why == 1 ? "断流" : why == 2 ? "进入仅观看" : why == 3 ? "快捷键/切换档位"
                                                        : why == 4 ? "进入菜单抑制" : "解锁请求");
            if (why == 0) {
                // 0.6.2-D2：IPC unlock 接新捕获流程——锁定态为真就先 ExitLock 放裁剪再清 lockApplied_/locked_
                // （必须先 ExitLock 后清 lockApplied_，否则 ExitLock 的幂等保护会挡掉）；不置 userReleasedInMode_。
                const int mmNow = mouseMode_.load();
                const char* mmName = mmNow == (int)MouseMode::Smart ? "smart"
                                     : (mmNow == (int)MouseMode::Host ? "host" : "client");
                const bool wasApp = lockApplied_.load();
                const bool wasL = locked_.load();
                const bool wasLocked = wasApp || wasL;
                if (wasLocked) {
                    ExitLock("解锁请求");
                    lockApplied_.store(false);
                    locked_.store(false);
                }
                LOGI("input: 解锁请求（mouseMode=%s 原本锁定=%s 已放开裁剪=%s）",
                     mmName, wasLocked ? "是" : "否", wasLocked ? "是" : "否");
            }
            std::lock_guard<std::mutex> g(stMu_);
            st_.stuckFixes++;
        }
        flushBusy_.store(false);
    }

    // 0.6.4-D 键盘闸：恢复严格前台判据（Active() 或兜底口径 KeyboardAllowed：前台为空/桌面/任务栏/本程序）。
    // 不再用 MouseCanAct() 放行键盘——光标停在画面内但前台是记事本/浏览器时必须补松并一个字节都不发，
    // 否则输入同时进前台应用和被控端（双发）。MouseCanAct 只用于鼠标能否操作画面。
    if (!KeyboardAllowed()) {
        ReleaseAllKeys("失焦");
        return;
    }
    if (!Active()) {
        // 兜底口径（前台为空/桌面/任务栏）：键盘照转（OnKey 同判据），鼠标位置/按键保持原口径不发
        //（不改鼠标三档行为），也不补松键盘。
        return;
    }

    // 画面暂停：停发，但一个键都不补松。链路抖几秒就把用户按着的 W 松掉，人物停下比画面
    // 卡一下更糟；恢复后从这里原样接着发，host 侧按键状态一直保持着。
    if (paused_ && paused_->load()) return;

    // 0.2-11 仅观看：绝对位置和相对位移都不发。上面的 flush 已经把按下的键补松了。
    // 0.10 卡5：菜单闸同理——闸内一个位置/移动包都不发，只由 OnButtons 打一行 UIMENU down。
    if (watchOnly_.load() || menuGate_.load()) return;

    // 0.6.2-D1：锁定后的发送路径分流——只有相对语义（智能档相对态）才走相对增量；
    // 被控端档（使用被控端鼠标＝绝对加锁）捕获后仍走下面的绝对发送。
    const int mmPath = mouseMode_.load();
    const bool relativeSem = (mmPath == (int)MouseMode::Smart) && smartRelative_.load();
    if (lockApplied_.load() && relativeSem) {
        if (accX_ != 0 || accY_ != 0) {
            const int dx = accX_, dy = accY_;
            accX_ = 0;
            accY_ = 0;
            if (LiSendMouseMoveEvent((short)dx, (short)dy) < 0) {
                std::lock_guard<std::mutex> g(stMu_);
                st_.errors++;
            } else {
                std::lock_guard<std::mutex> g(stMu_);
                st_.relSends++;
                st_.relDx += dx;
                st_.relDy += dy;
                const long long one = (long long)(abs(dx) > abs(dy) ? abs(dx) : abs(dy));
                if (one > st_.relMaxBatch) st_.relMaxBatch = one;
            }
            lastSendMs_ = now;
        }
        return;
    }

    // 0.6.2-D1：取消 0.6.1 的 `if (ClientMouseSemantics()) return;` 错误门槛（主控端档现在是绝对不锁档）；
    // 只在相对语义时提前 return（相对增量上面已发完；未锁定时也不发绝对）。
    if (relativeSem) return;

    // 0.6.2-D1：停手释放后恢复——停手满 kIdleReleaseMs 停发后，一有新输入（lastInputMs_ 被刷新）
    // 立刻补置 needPosSync_，恢复瞬间强制发一次绝对位置对齐。
    if (idleReleased_ && NowMs() - lastInputMs_ < kIdleReleaseMs) {
        idleReleased_ = false;
        needPosSync_.store(true);
    }

    // 0.6.2-D1：needPosSync_ 为真时跳过 kIdleReleaseMs 与 wasOutside 短路，直接发一次绝对位置对齐；
    // 帧几何还拿不到（首帧前）时保留标志，等下一拍。
    if (needPosSync_.load()) {
        FrameMap sm;
        int sfx = 0, sfy = 0;
        if (Target(&sm, &sfx, &sfy, /*allowOutside=*/true)) {
            needPosSync_.store(false);
            wasOutside_ = false;
            SendPosition(sm, sfx, sfy, /*force=*/true);
            LOGI("input: 已发一次绝对位置对齐 %d,%d", sfx, sfy);
            return;
        }
    }

    // 0.6.1 口径 C：停手满 500ms → 停止发送绝对位置，把被控端的光标让给它自己用；
    // 一有鼠标移动/按键/滚轮（lastInputMs_ 刷新）立刻恢复。500ms 写死，不做开关。
    if (NowMs() - lastInputMs_ >= kIdleReleaseMs) {
        idleReleased_ = true;
        return;
    }

    bool dragging = false;
    for (bool d : down_) dragging = dragging || d;

    FrameMap m;
    int fx = 0, fy = 0;
    if (!Target(&m, &fx, &fy, dragging)) {
        if (!wasOutside_) {
            wasOutside_ = true;
            std::lock_guard<std::mutex> g(stMu_);
            st_.outside++;
        }
        return;
    }
    wasOutside_ = false;
    SendPosition(m, fx, fy, /*force=*/false);
}

void InputPump::OnButtons(unsigned short flags, short wheelDelta) {
    if (paused_ && paused_->load()) return;  // 画面暂停：不收也不发，按住的状态原样保留
    // 0.10 卡5：菜单闸 / 仅观看闸任一为真 → 照旧直接 return、一个包都不发。
    // 唯一例外在 menuGate 上：本闸内第一次「点在画面上的左键按下」打一行 UIMENU down（只打印、
    // 绝不进下面任何发送路径），给渲染层收起置顶菜单用；左键抬起 / 闸内第二下 / 其它键都不报。
    // 即使菜单闸与仅观看同时为真也照样报（组合验收入口：不发包，但点画面仍能收起菜单）。
    // 点在菜单窗自己上的左键不算「点画面」（HitOwnPicture 为假），不报——否则点菜单项会把菜单关掉。
    // 0.10 卡5：上报过 UIMENU down 的那次按下，其配对的左键抬起在闸复位后也要吞掉（见头文件注释），
    // 否则这一下「关菜单的点击」会漏一个只有松开没有按下的按钮包到主机（光标会跳过去）。
    if (menuSwallowLeftUp_.load() &&
        (flags & (RI_MOUSE_LEFT_BUTTON_DOWN | RI_MOUSE_LEFT_BUTTON_UP)) == RI_MOUSE_LEFT_BUTTON_UP) {
        menuSwallowLeftUp_.store(false);
        return;
    }
    if (watchOnly_.load() || menuGate_.load()) {
        if (menuGate_.load() && (flags & RI_MOUSE_LEFT_BUTTON_DOWN) && HitOwnPicture() &&
            !menuFirstDownReported_.exchange(true)) {
            menuSwallowLeftUp_.store(true);
            std::printf("UIMENU down\n");
            std::fflush(stdout);
        }
        return;
    }
    const bool active = Active();
    // 0.6.2-D1：锁定期间位置判定仍保留（被控端档＝绝对加锁，捕获后还要按光标位置发绝对坐标）；
    // 只有相对语义（智能档相对态）锁定后才不需要判位置（光标夹在卡片里、绝对路径已关）。
    const bool locked = lockApplied_.load();
    const int mm = mouseMode_.load();
    FrameMap m;
    int fx = 0, fy = 0;
    const bool posOk = active && !chromeOver_.load() && Target(&m, &fx, &fy, /*allowOutside=*/false);
    const bool inPicture = locked ? active : posOk;
    const double nowMs = NowMs();
    const bool leftDownFlag = (flags & RI_MOUSE_LEFT_BUTTON_DOWN) != 0;
    const bool leftUpFlag = (flags & RI_MOUSE_LEFT_BUTTON_UP) != 0;
    // 0.6.4-D：画面内左键按下（按几何判定，不看 Active）→ 通知 Electron 主进程 win.focus()
    // 把宿主窗口拿回前台。各档位都发，不和 uipage（仅智能档/捕获入口的页面点击注入）混用。
    if (leftDownFlag && !chromeOver_.load()) {
        FrameMap fm{};
        int fx0 = 0, fy0 = 0;
        // 0.11-I 卡10：光看几何不够——另一宿主窗口（独立窗）盖在本画面之上时，这一下点击不是点本画面的。
        // 只有光标处最顶层窗口确是本会话的宿主/overlay 才抢前台，否则点独立窗会被主窗抢走焦点、打断拖窗。
        if (HitOwnPicture() && Target(&fm, &fx0, &fy0, /*allowOutside=*/false)) EmitFocusRequest();
    }
    // 0.6.1：按键 / 滚轮都算本机鼠标输入活动，刷新空闲释放的时间戳（停手释放后一按键立刻恢复）。
    NoteInput();

    // 0.6.2-D1：画面内左键点击清除「本档强制释放」标志（Ctrl+Alt+Enter 释放后，
    // 点击画面是恢复捕获/自动发送的第二个入口；下一拍 want=true 走 EnterLock）。
    // 0.6.4-A：画面可用 MouseCanAct() 时也算「点击画面」（窗口未前台但画面可用也能恢复释放态）。
    if (userReleasedInMode_ && leftDownFlag && (inPicture || MouseCanAct())) {
        userReleasedInMode_ = false;
        needLockNow_.store(true);
        LOGI("input: 画面内左键点击 -> 已恢复鼠标（mouseMode=%s，清除本档释放标志）",
             mm == (int)MouseMode::Smart ? "smart" : (mm == (int)MouseMode::Host ? "host" : "client"));
    }

    // 0.6-B1：捕获入口的首击还在等松开（或页面 IPC 已经把锁定打开了）。
    // 这一击绝不发给被控端：按下已被吃掉，抬起也只收尾。
    if (pendingCapture_ && (leftDownFlag || leftUpFlag)) {
        if (leftDownFlag) {
            std::lock_guard<std::mutex> g(stMu_);
            st_.rawDowns++;
        }
        if (leftUpFlag) {
            {
                std::lock_guard<std::mutex> g(stMu_);
                st_.rawUps++;
            }
            pendingCapture_ = false;
            EmitPageClick(false);
            if (!locked_.load()) {
                locked_.store(true);
                LOGI("input: 捕获入口：松开首击 -> 进入捕获（mouseMode=%s，首击不发给被控端）",
                     mm == (int)MouseMode::Smart ? "smart" : "client");
            }
        }
        return;
    }

    // 0.6-B1：智能档「未知应用全屏首次点击」的捕获入口。
    // 官方 mouse.cpp:37-49：未捕获时首次左键按下不发给被控端，松开时才进入捕获。
    // 0.6.2-D1：使用主控端鼠标档改为绝对不锁档（永不捕获），不再走这个捕获入口。
    const bool smartWillCaptureOnClick =
        (mm == (int)MouseMode::Smart) && !smartRelative_.load() && dispMode_.load() == 1 &&
        appKind_.load() == (int)AppKind::Unknown && !clickedInPicture_;
    const bool captureEntryMode = !locked && smartWillCaptureOnClick;
    if (captureEntryMode) {
        if (leftDownFlag) {
            {
                std::lock_guard<std::mutex> g(stMu_);
                st_.rawDowns++;
            }
            if (inPicture) {
                pendingCapture_ = true;
                clickedInPicture_ = true;
                EmitPageClick(true);
                LOGI("input: 捕获入口：画面内首次左键按下（不发给被控端，等松开进入捕获；mouseMode=%s）",
                     mm == (int)MouseMode::Smart ? "smart" : "client");
            } else {
                std::lock_guard<std::mutex> g(stMu_);
                if (active) st_.outside++;
                else st_.inactive++;
            }
        }
        if (leftUpFlag) {
            std::lock_guard<std::mutex> g(stMu_);
            st_.rawUps++;
            if (!pendingCapture_) st_.outside++;  // 没有对应按下的抬起（比如在画面外松的）
        }
        return;
    }

    // 0.6-B1：未捕获的智能档点击把左键转给 Electron 页面（页面按鼠标模式决定是否走 renderer.lock）。
    // 0.6.2-D1：使用主控端鼠标档＝绝对不锁档，不再向页面注入点击——页面 pointerdown 只对
    // 「使用主控端鼠标」调 renderer.lock，那是旧语义的捕获入口；新语义下该档永不捕获，
    // 点击直接按绝对位置发给主机。使用被控端鼠标档保持老行为，不额外注入页面事件。
    if (!locked && mm == (int)MouseMode::Smart) {
        if (leftDownFlag && inPicture) {
            clickedInPicture_ = true;
            EmitPageClick(true);
        }
        if (leftUpFlag && pageClickDown_) EmitPageClick(false);
    } else if (!locked && leftDownFlag && inPicture) {
        clickedInPicture_ = true;
    }

    // Presses: picture area only. A press in a black bar is dropped and never clamped.
    //
    // One packet can carry DOWN|UP|DOWN for the same button (a fast double click), and Windows
    // does not necessarily hand each transition over in its own WM_INPUT. So every flag is handled
    // on its own -- no else-if -- and a DOWN that arrives while we still think the button is held
    // first gets the release it never saw. Dropping that DOWN is exactly how a double click turns
    // into a single click.
    for (const ButtonMap& b : kButtons) {
        if (!(flags & b.down)) continue;
        {
            std::lock_guard<std::mutex> g(stMu_);
            st_.rawDowns++;
        }
        if (!inPicture) {
            std::lock_guard<std::mutex> g(stMu_);
            if (active) st_.outside++;
            else st_.inactive++;
            continue;
        }
        if (down_[b.slot]) {
            // Stale "held" state: the matching UP never reached us (or arrived out of order).
            // Close it out so this press is a real press, otherwise the host sees one click.
            LiSendMouseButtonEvent(BUTTON_ACTION_RELEASE, b.button);
            down_[b.slot] = false;
            {
                std::lock_guard<std::mutex> g(stMu_);
                st_.stuckFixes++;
            }
        }
        // 0.6.1 口径 D：按键按下前无条件强制补发一次当前位置再发按键——静止释放后被控端光标
        // 可能停在别处（或被被控端本机挪过），不再只在「坐标变了」时才补发。
        // 0.6.2-D1：只有相对语义不发绝对位置；被控端档＝绝对加锁，捕获后按下前同样要先对齐位置。
        if (!RelativeSemanticsNow() && posOk) SendPosition(m, fx, fy, /*force=*/true);
        if (LiSendMouseButtonEvent(BUTTON_ACTION_PRESS, b.button) < 0) {
            std::lock_guard<std::mutex> g(stMu_);
            st_.errors++;
            continue;
        }
        down_[b.slot] = true;
        lastPressMs_[b.slot] = nowMs;
        std::lock_guard<std::mutex> g(stMu_);
        st_.clicks++;
    }

    // Releases: always delivered for a press we sent, even after the cursor left the picture.
    // Skipping them would leave the host with a stuck button, which is worse than a stray click.
    for (const ButtonMap& b : kButtons) {
        if (!(flags & b.up)) continue;
        {
            std::lock_guard<std::mutex> g(stMu_);
            st_.rawUps++;
        }
        if (!down_[b.slot]) continue;
        FrameMap m2;
        int rx = 0, ry = 0;
        // 0.6.2-D1：相对语义才跳过绝对补发；被控端档（绝对加锁）抬起前同样对齐位置。
        if (!RelativeSemanticsNow() && Target(&m2, &rx, &ry, /*allowOutside=*/true)) {
            SendPosition(m2, rx, ry, /*force=*/true);
        }
        if (LiSendMouseButtonEvent(BUTTON_ACTION_RELEASE, b.button) < 0) {
            std::lock_guard<std::mutex> g(stMu_);
            st_.errors++;
        }
        down_[b.slot] = false;
    }

    if ((flags & RI_MOUSE_WHEEL) && wheelDelta != 0 && inPicture) {
        if (LiSendHighResScrollEvent(wheelDelta) < 0) {
            std::lock_guard<std::mutex> g(stMu_);
            st_.errors++;
        } else {
            std::lock_guard<std::mutex> g(stMu_);
            st_.wheel++;
        }
    }
}

// 0.10 卡5：菜单闸内上报 UIMENU down 前判断「这次左键是不是点在画面上」。
// 光标底下的顶层窗口根是 host_（宿主 Electron 主窗）或 overlay 自己 → 点在画面上；
// 根是 Electron 的另一个顶层窗（置顶菜单窗 menuWin，owner 不是 child）、桌面或第三方应用 → 不算。
bool InputPump::HitOwnPicture() const {
    const HWND host = host_.load();
    if (overlay_ && IsWindowVisible(overlay_)) {
        POINT p{};
        if (GetCursorPos(&p)) {
            HWND under = WindowFromPoint(p);
            if (under) {
                if (under == overlay_ || (overlay_ && IsChild(overlay_, under))) return true;
                if (host && (under == host || IsChild(host, under))) return true;
                HWND root = GetAncestor(under, GA_ROOT);
                if (root && (root == overlay_ || (host && root == host))) return true;
            }
        }
    }
    return false;
}

void InputPump::HandleHookedKey(WPARAM wparam, bool up, bool ext) {
    const int rawVk = (int)wparam;
    const int vk = NormalizeVk(rawVk);
    if (!sysKeysCaptureActive_.load()) return;
    if (paused_ && paused_->load()) return;
    if (watchOnly_.load() || menuGate_.load() || !KeyboardAllowed()) return;
    if (up) {
        hookKeyDown_[vk] = false;
        if (IsWinKeyVk(rawVk)) winHeld_ = false;
        if (keyDown_[vk]) {
            keyDown_[vk] = false;
            SendKey(vk, /*down=*/false, ext);
            std::lock_guard<std::mutex> g(stMu_);
            if (st_.keysHeld > 0) st_.keysHeld--;
        }
        hookHandled_[vk] = false;
        return;
    }
    hookKeyDown_[vk] = true;
    hookHandled_[vk] = true;
    if (IsWinKeyVk(rawVk)) winHeld_ = true;
    if (keyDown_[vk]) {
        std::lock_guard<std::mutex> g(stMu_);
        st_.keyRepeats++;
        return;
    }
    keyDown_[vk] = true;
    SendKey(vk, /*down=*/true, ext);
    std::lock_guard<std::mutex> g(stMu_);
    st_.keysHeld++;
}

LRESULT CALLBACK InputPump::LowLevelKeyboardProc(int nCode, WPARAM wp, LPARAM lp) {
    if (nCode != HC_ACTION) return CallNextHookEx(nullptr, nCode, wp, lp);
    InputPump* self = g_hookPump.load();
    if (!self) return CallNextHookEx(nullptr, nCode, wp, lp);
    const KBDLLHOOKSTRUCT* ks = (const KBDLLHOOKSTRUCT*)lp;
    const int rawVk = (int)ks->vkCode;
    const bool up = (wp == WM_KEYUP || wp == WM_SYSKEYUP);
    const int vk = NormalizeVk(rawVk);
    const bool ext = ((ks->flags & LLKHF_EXTENDED) != 0) || IsExtendedVk(vk);
    const bool cap = self->sysKeysCaptureActive_.load();
    // 0.6.4-E：释放鼠标 / 停流热键主键的物理按下/抬起边沿，在钩子路径按 vk 自维护——只要钩子装着就跟踪
    // （捕获未生效时也记，但不吞键，原样 CallNextHookEx），这样「释放态按住热键恢复捕获」后系统继续送来的
    // 自动重复 keydown 只是同一物理按下的重复，不会在捕获切回后又被当成一次新按下而二次触发。
    // 捕获生效时，命中的主键连同抬起一律吞掉（与 0.6.3-A3 原口径一致）；只在物理按下沿置一次 pending，
    // 由 Tick（释放）与主循环（停流）各消费一次。钩子回调只做状态记录，不做释放鼠标/关标签页/写日志。
    {
        // 0.11-C 卡4：热键归属当前可见会话。隐藏会话（overlay 被 0×0 隐藏 / 宿主最小化）不消费
        // 释放鼠标与停流热键——两路并行时系统级钩子每个 core 都收得到按键，不按可见性隔离的话
        // 按一次停流键两路都会置 pending 一起退出。
        // 0.11-I 卡10：按前台归属（同 Tick 里的 HotkeyOwner）——前台是另一个宿主窗口（独立窗/主窗）时本路不置 pending。
        const bool hotkeyOwner = self->HotkeyOwner();
        const HotkeySlot rel = hotkeyOwner ? GetHotkeyRelease() : HotkeySlot{};
        const HotkeySlot stop = hotkeyOwner ? GetHotkeyStop() : HotkeySlot{};
        const bool relMatch = HotkeyMatchesVk(rel, vk);
        const bool stopMatch = HotkeyMatchesVk(stop, vk);
        const bool wasDown = self->hookHotkeySwallowedDown_[vk];
        if (up) {
            if (relMatch || stopMatch || wasDown) {
                self->hookHotkeySwallowedDown_[vk] = false;
                if (cap) return 1;
            }
        } else if (relMatch || stopMatch) {
            if (!wasDown) {
                self->hookHotkeySwallowedDown_[vk] = true;
                if (relMatch) self->hotkeyReleasePending_.store(true);
                if (stopMatch) self->hotkeyStopPending_.store(true);
            }
            if (cap) return 1;
        }
    }
    if (!cap) return CallNextHookEx(nullptr, nCode, wp, lp);
    // 0.6-B1：只有系统快捷键本身（Win/Alt+Tab/Alt+Esc/Alt+F4/Ctrl+Esc/菜单键）以及
    // 已被 Win/系统键按住后的连带按键才在本地吞掉并转发主机；普通键继续走 raw input。
    const bool intercept = IsSystemShortcutVk(rawVk) || self->winHeld_ || self->hookKeyDown_[vk] ||
                           self->hookHandled_[vk];
    if (!intercept) return CallNextHookEx(nullptr, nCode, wp, lp);
    LOGI("input: 系统键捕获转发 vk=0x%02X（%s）", rawVk, up ? "UP" : "DOWN");
    self->HandleHookedKey((WPARAM)rawVk, up, ext);
    // 吞掉本地消息（Alt+Tab / Win 等不再触发本机），键已经由 HandleHookedKey 转给被控端。
    return 1;
}

void InputPump::OnKey(const RAWKEYBOARD& kb) {
    // 0.6-B1：系统键按官方 CSK_OFF/FULLSCREEN/ALWAYS 三态处理：
    // - 捕获生效：低级键盘钩子吞本地消息并由钩子转发主机，raw 事件这里忽略（避免重复包）。
    // - 未捕获：Alt+Tab / Win 等系统快捷键归本地系统，不转发主机（否则 OFF 档主机也反应）。
    // - 其余普通键继续走 raw input 原路径转发。
    const int rawVk = kb.VKey;
    if (rawVk == 0 || rawVk == 0xFF) return;  // 0xFF 是驱动用来报"缓冲区溢出"的假键
    const bool up = (kb.Flags & RI_KEY_BREAK) != 0;
    const bool ext = ((kb.Flags & RI_KEY_E0) != 0) || IsExtendedVk(NormalizeVk(rawVk));
    const int vk = NormalizeVk(rawVk);
    const bool sysActive = sysKeysCaptureActive_.load();
    const bool isWin = IsWinKeyVk(rawVk);
    const bool winPhysDown = ((GetAsyncKeyState(VK_LWIN) | GetAsyncKeyState(VK_RWIN)) & 0x8000) != 0;

    // 0.6.3-A3：与当前释放 / 停流热键完全匹配的按键从转发链剔除（修饰键完全一致才算）；
    // Ctrl+Alt+Shift+Enter、Ctrl+Enter 等不再被当释放键吞掉，照常转发。
    // 不记账：按下被丢，抬起时 keyDown_[vk] 为假自然也不会发。
    {
        const HotkeySlot rel = GetHotkeyRelease();
        const HotkeySlot stop = GetHotkeyStop();
        if (HotkeyMatchesVk(rel, vk) || HotkeyMatchesVk(stop, vk)) return;
    }

    if (hookHandled_[vk]) {
        if (up) hookHandled_[vk] = false;
        return;
    }
    if (sysActive) {
        if (IsSystemShortcutVk(rawVk) || isWin || winHeld_ || winPhysDown) return;  // 钩子负责
    } else {
        if (IsSystemShortcutVk(rawVk) || isWin || winPhysDown) return;  // 系统只给本地，不转发
    }

    // 画面暂停：不收也不发，也不记账。暂停期间按下的键不记账，恢复后才不会补一个"没按过"的 DOWN。
    if (paused_ && paused_->load()) return;

    // 0.2-11 仅观看：一律不记账、不转发。画照收，键鼠一个包都不发。
    // 0.10 卡5：菜单闸同理，键一个都不转发。
    if (watchOnly_.load() || menuGate_.load()) {
        std::lock_guard<std::mutex> g(stMu_);
        st_.inactive++;
        return;
    }

    // 0.6.4-D：键盘闸=KeyboardAllowed()（窗口前台 Active()；兜底只放行前台为空/桌面/任务栏/本程序）。
    // 光标在画面内但前台是记事本/浏览器等第三方应用 → 一个字节都不发，收到的按下不记账，
    // 否则抬起时会对主机发一个"我们从来没按过"的 UP，某些游戏会当成一次真实输入。
    // MouseCanAct() 只表示鼠标能否操作画面，不参与键盘放行。
    if (!KeyboardAllowed()) {
        if (!up) {
            std::lock_guard<std::mutex> g(stMu_);
            st_.inactive++;
        }
        return;
    }

    if (up) {
        if (!keyDown_[vk]) return;
        keyDown_[vk] = false;
        SendKey(vk, /*down=*/false, ext);
        std::lock_guard<std::mutex> g(stMu_);
        if (st_.keysHeld > 0) st_.keysHeld--;
        return;
    }

    if (keyDown_[vk]) {
        // 自动重复交给主机：客户端按住就一直按着，让主机系统自己产生 repeat。
        // （raw input 会把 repeat 也当 MAKE 送过来，这里只计数、不转发。）
        std::lock_guard<std::mutex> g(stMu_);
        st_.keyRepeats++;
        return;
    }
    keyDown_[vk] = true;
    SendKey(vk, /*down=*/true, ext);
    std::lock_guard<std::mutex> g(stMu_);
    st_.keysHeld++;
}

void InputPump::OnRawInput(LPARAM lp) {
    RAWINPUT ri{};
    UINT size = sizeof(ri);
    if (GetRawInputData((HRAWINPUT)lp, RID_INPUT, &ri, &size, sizeof(RAWINPUTHEADER)) == (UINT)-1) {
        return;
    }
    if (ri.header.dwType == RIM_TYPEKEYBOARD) {
        OnKey(ri.data.keyboard);
        return;
    }
    if (ri.header.dwType != RIM_TYPEMOUSE) return;
    const RAWMOUSE& m = ri.data.mouse;

    // 0.6.1：鼠标移动刷新本机鼠标输入活动时间戳（空闲释放 500ms 的门槛靠它）。
    // 0.10 卡5：菜单闸内不刷新（同 Tick 里的注释：避免闸复位时报一个闸内的位置包给主机）。
    if ((m.lLastX != 0 || m.lLastY != 0) && !menuGate_.load()) NoteInput();

    // 相对模式：增量只认 raw input 的 lLastX/lLastY。绝不拿 GetCursorPos 前后相减 ——
    // 光标被裁剪到卡片边上以后差值归零，边缘继续推就成了"推不动"。
    // 这里只累加，发送在 Tick 里一帧一次，避免高回报率鼠标把发送队列塞满。
    // 0.6.2-D1：只有相对语义（智能档相对态）才累计 raw delta；被控端档＝绝对加锁，捕获后仍发绝对位置。
    if (lockApplied_.load() && RelativeSemanticsNow() && !(m.usFlags & MOUSE_MOVE_ABSOLUTE)) {
        accX_ += m.lLastX;
        accY_ += m.lLastY;
    }

    if (m.usButtonFlags == 0) return;  // pure motion: 绝对模式的位置靠 GetCursorPos
    OnButtons(m.usButtonFlags, (short)m.usButtonData);
}

LRESULT CALLBACK InputPump::SinkProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    if (msg == WM_NCCREATE) {
        auto* cs = (CREATESTRUCTW*)lp;
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, (LONG_PTR)cs->lpCreateParams);
        return TRUE;
    }
    InputPump* self = (InputPump*)GetWindowLongPtrW(hwnd, GWLP_USERDATA);
    if (msg == WM_INPUT) {
        if (self) self->OnRawInput(lp);
        // DefWindowProc frees the raw input buffer; skipping it leaks for every event.
        return DefWindowProcW(hwnd, msg, wp, lp);
    }
    return DefWindowProcW(hwnd, msg, wp, lp);
}

void InputPump::Run() {
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_ABOVE_NORMAL);

    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = SinkProc;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpszClassName = kSinkClass;
    if (!RegisterClassExW(&wc) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) {
        LOGE("input: RegisterClassExW failed: %lu", GetLastError());
        if (ready_) SetEvent(ready_);
        return;
    }
    // Invisible, never activated, no taskbar entry, zero size: it exists only to be the raw input
    // target, so nothing it does can show up in the picture or steal a click.
    sink_ = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, kSinkClass,
                            L"SunMoonLink input sink", WS_POPUP, 0, 0, 0, 0, nullptr, nullptr,
                            wc.hInstance, this);
    if (!sink_) {
        LOGE("input: CreateWindowExW failed: %lu", GetLastError());
        if (ready_) SetEvent(ready_);
        return;
    }

    RAWINPUTDEVICE rid[2]{};
    rid[0].usUsagePage = 0x01;  // generic desktop
    rid[0].usUsage = 0x02;      // mouse
    rid[0].dwFlags = RIDEV_INPUTSINK;  // also while we are not the foreground window; Active() gates
    rid[0].hwndTarget = sink_;
    // T07 verification hook only: the Win key, so "按 Win 弹开始菜单" can be proven end to end.
    // Every other key is ignored for now (task 4 owns the real keyboard mapping).
    rid[1].usUsagePage = 0x01;
    rid[1].usUsage = 0x06;  // keyboard
    rid[1].dwFlags = RIDEV_INPUTSINK;
    rid[1].hwndTarget = sink_;
    if (!RegisterRawInputDevices(rid, 2, sizeof(RAWINPUTDEVICE))) {
        LOGE("input: RegisterRawInputDevices failed: %lu", GetLastError());
        DestroyWindow(sink_);
        sink_ = nullptr;
        if (ready_) SetEvent(ready_);
        return;
    }
    // 把注册参数原样打出来：RIDEV_INPUTSINK 是不是真的生效，别只靠"现在能用"。
    // INPUTSINK = 不是前台也能收到；没有它就只在窗口有焦点时才有 WM_INPUT。
    for (int i = 0; i < 2; ++i) {
        LOGI("input: raw#%d usUsagePage=0x%04X usUsage=0x%04X dwFlags=0x%08lX%s hwndTarget=0x%p", i,
             rid[i].usUsagePage, rid[i].usUsage, (unsigned long)rid[i].dwFlags,
             (rid[i].dwFlags & RIDEV_INPUTSINK) ? " (RIDEV_INPUTSINK)" : "", (void*)rid[i].hwndTarget);
    }

    // 0.6-B1：低级键盘钩子（WH_KEYBOARD_LL）。raw input 只能旁听不能拦截；要让 Alt+Tab / Win
    // 只去被控端不触发本机，必须在系统处理前吞掉。钩子装在 input 线程（本线程有消息循环），
    // 只在 sysKeysCaptureActive_ 为真时拦截，其余时间原样放行。
    g_hookPump.store(this);
    kbHook_ = SetWindowsHookExW(WH_KEYBOARD_LL, &InputPump::LowLevelKeyboardProc,
                                GetModuleHandleW(nullptr), 0);
    if (kbHook_) {
        hookInstalled_.store(true);
        LOGI("input: 低级键盘钩子已安装（系统键捕获：捕获生效时吞本地消息并转发主机）");
    } else {
        hookInstalled_.store(false);
        LOGE("input: 低级键盘钩子安装失败 %lu（系统键捕获三态将只能本地处理）", GetLastError());
    }

    lastTickMs_ = NowMs();
    startOk_ = true;
    if (ready_) SetEvent(ready_);

    MSG msg;
    while (!stop_.load()) {
        // Wake on raw input at once; otherwise wake once per sample period to read the cursor.
        const DWORD w = MsgWaitForMultipleObjectsEx(1, &wake_, kSampleMs, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
        if (w == WAIT_OBJECT_0) break;  // wake_ signalled -> Stop()
        while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
            if (msg.message == WM_QUIT) {
                stop_ = true;
                break;
            }
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        if (stop_.load()) break;
        const double now = NowMs();
        if (now - lastTickMs_ >= (double)kSampleMs) Tick();
    }

    if (kbHook_) {
        UnhookWindowsHookEx(kbHook_);
        kbHook_ = nullptr;
    }
    hookInstalled_.store(false);
    g_hookPump.store(nullptr);

    // Undo the registration and destroy the window on the thread that created it.
    if (lockApplied_.load() || locked_.load()) {
        ExitLock("线程退出");
        lockApplied_.store(false);
        locked_.store(false);
    }
    rid[0].dwFlags = RIDEV_REMOVE;
    rid[0].hwndTarget = nullptr;
    rid[1].dwFlags = RIDEV_REMOVE;
    rid[1].hwndTarget = nullptr;
    RegisterRawInputDevices(rid, 2, sizeof(RAWINPUTDEVICE));
    if (sink_) {
        DestroyWindow(sink_);
        sink_ = nullptr;
    }
    // Release anything still held so the host is not left with a stuck button.
    for (const ButtonMap& b : kButtons) {
        if (down_[b.slot]) {
            LiSendMouseButtonEvent(BUTTON_ACTION_RELEASE, b.button);
            down_[b.slot] = false;
        }
    }
    // 同一个理由，键盘也要松开：断流/退出时远端不能留着一个按下的键。
    ReleaseAllKeys("线程退出");

    // 0.6.1-D：退出（关标签 / 停流收尾）时若本地光标通道还开着，显式发一次 mode=0 关闭
    // （会话结束主机也会自动 remove_session 关，这里是双保险）。
    if (hostCursorChannelOn_) {
        const int rc = LiSendCursorModePacket(0);
        hostCursorChannelOn_ = false;
        LOGI("[输入][主机光标] 输入线程退出：已发本地光标通道关闭请求（IDX_CURSOR 0x5509 mode=0，返回 %d）", rc);
    }
}

void InputPump::LogStats() {
    Stats s = Snapshot();
    const double now = NowMs();
    const double dt = (prevMs_ > 0.0 && now > prevMs_) ? (now - prevMs_) / 1000.0 : 5.0;
    s.tickHz = (double)(s.ticks - prevTicks_) / dt;
    s.moveHz = (double)(s.movesSent - prevMoves_) / dt;
    prevMs_ = now;
    prevTicks_ = s.ticks;
    prevMoves_ = s.movesSent;

    const double scale = (s.frameW > 1) ? 65535.0 / (double)(s.frameW - 1) : 0.0;
    POINT hp{};
    GetCursorPos(&hp);
    // 0.6.1：末次绝对位置发送 / 末次本机输入距现在多久（ms，-1 = 本次会话从未发生）。
    const long long absAgo = s.lastAbsSendMs > 0.0 ? (long long)(now - s.lastAbsSendMs) : -1;
    const long long inAgo = s.lastInputMs > 0.0 ? (long long)(now - s.lastInputMs) : -1;
    LOGI("[输入] 绝对模式 | 采样 %.0f/s | 位置 %.0f/s | 最大间隔 采样 %.1fms / 发送 %.1fms | "
         "落点 %d,%d -> 归一化 %d,%d (帧 %dx%d 矩形 %d,%d %dx%d, x%.4f) | 黑边/界外丢弃 %lld | "
         "按键 %lld / 滚轮 %lld | 错误 %lld | 原始 down %lld / up %lld / 补释放 %lld | "
         "拒:前台 %lld / 界外 %lld | 键盘 %lld | 门 激活=%d 接管=%d 可见=%d 暂停=%d 光标=%d,%d | "
         "累计绝对发送 %lld / 末次发送距今 %lldms | 末次本机输入距今 %lldms",
         s.tickHz, s.moveHz, s.maxTickGapMs, s.maxSendGapMs, s.lastFx, s.lastFy, s.lastNormX,
         s.lastNormY, s.frameW, s.frameH, s.rx, s.ry, s.rw, s.rh, scale, s.outside, s.clicks,
         s.wheel, s.errors, s.rawDowns, s.rawUps, s.stuckFixes, s.inactive, s.outside, s.keys,
         Active() ? 1 : 0, HoverOnly() ? 1 : 0,
         (overlay_ && IsWindowVisible(overlay_)) ? 1 : 0,
         (paused_ ? (paused_->load() ? 1 : 0) : -1), hp.x, hp.y, s.absSentTotal, absAgo, inAgo);

    // 任务 A：键盘。转发次数是按下+抬起合计；"重复丢弃"证明自动重复是主机在产生，不是我们造的。
    LOGI("[输入] 键盘 | 转发 %lld 次 | 按住 %d | 重复丢弃 %lld | 补松 %lld | "
         "最后 VK 0x%02X mods=0x%02X%s | 最大间隔 %.1fms",
         s.keys, s.keysHeld, s.keyRepeats, s.keyUpForced, s.lastVk, s.lastMods,
         s.lastExt ? " (扩展)" : "", s.keyMaxGapMs);

    if (s.locked || s.relSends > 0) {
        LOGI("[输入] 相对模式 锁定=%s | 包 %lld | 累计 %lld,%lld px | 单包最大 %lld px | "
             "丢弃余量 %lld px",
             s.locked ? "是" : "否", s.relSends, s.relDx, s.relDy, s.relMaxBatch, s.relDropped);
    }
}

}  // namespace sml
