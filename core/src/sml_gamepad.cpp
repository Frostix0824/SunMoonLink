// 0.6-B2：SDL_GameController 采集段。
// 设计约束（docs/0.6-A-evidence/04-智能档与手柄落地.md 第 5c 节）：
//   - 与现有 SdlAudioRenderer 共用同一份 SDL 运行时；音频先初始化（AUDIO），这里只
//     InitSubSystem(JOYSTICK) -> 载入官方 gamecontrollerdb.txt -> InitSubSystem(GAMECONTROLLER)；
//   - 绝不调用 SDL_Init(SDL_INIT_EVERYTHING) / SDL_Quit()，不碰 SDL_INIT_AUDIO 引用计数；
//   - 全进程只有本线程调用 SDL_PumpEvents / SDL_PollEvent。
//   - 只使用 moonlight-common-c 的 LiSendController* 公开接口，不改协议层。
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>

#ifndef SDL_MAIN_HANDLED
#define SDL_MAIN_HANDLED
#endif
#include <SDL.h>

#include <Limelight.h>

#include "sml_gamepad.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdarg>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <thread>

namespace sml {
namespace {

// 官方常量（moonlight-qt gamepad.cpp:9-21 / input.h:MAX_GAMEPADS=16）
constexpr int kMaxGamepads = 16;
constexpr int kMouseEmulationLongPressTime = 750;      // ms
constexpr int kMouseEmulationPollingInterval = 50;     // ms
constexpr float kMouseEmulationMotionMultiplier = 4.0f;
constexpr float kMouseEmulationDeadzone = 2.0f;

const int kButtonMap[] = {
    A_FLAG, B_FLAG, X_FLAG, Y_FLAG,
    BACK_FLAG, SPECIAL_FLAG, PLAY_FLAG,
    LS_CLK_FLAG, RS_CLK_FLAG,
    LB_FLAG, RB_FLAG,
    UP_FLAG, DOWN_FLAG, LEFT_FLAG, RIGHT_FLAG,
    MISC_FLAG,
    PADDLE1_FLAG, PADDLE2_FLAG, PADDLE3_FLAG, PADDLE4_FLAG,
    TOUCHPAD_FLAG,
};

struct PadState {
    SDL_GameController* controller = nullptr;
    SDL_JoystickID jsId = -1;
    short index = 0;
    bool clickpadButtonEmulationEnabled = false;
    bool emulatedClickpadButtonDown = false;
    bool mouseEmulationActive = false;
    unsigned int lastStartDownTime = 0;
    unsigned long long lastMousePollMs = 0;
    unsigned long long lastStateLogMs = 0;

    int buttons = 0;
    short lsX = 0, lsY = 0, rsX = 0, rsY = 0;
    unsigned char lt = 0, rt = 0;

    unsigned char gyroReportPeriodMs = 0;
    float lastGyroEventData[3] = {0, 0, 0};
    unsigned int lastGyroEventTime = 0;
    unsigned char accelReportPeriodMs = 0;
    float lastAccelEventData[3] = {0, 0, 0};
    unsigned int lastAccelEventTime = 0;

    // 0.6-B2 第3步：每槽位设备元信息（多手柄/热插拔后列表仍准确）
    char name[256] = {0};
    char guid[64] = {0};
    unsigned short vid = 0;
    unsigned short pid = 0;
    unsigned char type = 0;
    unsigned short caps = 0;
    unsigned int supportedButtons = 0;
    int powerLevel = -1;
};

std::atomic<bool> g_wantMulti{true};
std::atomic<bool> g_wantSwap{false};
std::atomic<bool> g_wantBg{false};
std::atomic<bool> g_wantMouse{true};

class GamepadPump;
std::atomic<GamepadPump*> g_active{nullptr};

std::mutex g_devMu;
std::vector<GamepadInfo> g_devices;

unsigned long long NowMs() {
    using namespace std::chrono;
    return (unsigned long long)duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count();
}

std::string WideToUtf8(const std::wstring& w) {
    if (w.empty()) return std::string();
    int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), nullptr, 0, nullptr, nullptr);
    if (n <= 0) return std::string();
    std::string s((size_t)n, '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), &s[0], n, nullptr, nullptr);
    return s;
}

std::string ExeDir() {
    wchar_t buf[MAX_PATH * 4];
    DWORD n = GetModuleFileNameW(nullptr, buf, (DWORD)(sizeof(buf) / sizeof(buf[0])));
    if (n == 0 || n >= sizeof(buf) / sizeof(buf[0])) return std::string();
    std::wstring w(buf, n);
    size_t p = w.find_last_of(L"\\/");
    if (p != std::wstring::npos) w.resize(p);
    return WideToUtf8(w);
}

bool FileExistsA(const std::string& p) {
    DWORD a = GetFileAttributesA(p.c_str());
    return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY);
}

std::string FindMappingDb() {
    char envp[1024] = {0};
    DWORD en = GetEnvironmentVariableA("SML_GC_MAPPING_DB", envp, sizeof(envp));
    if (en > 0 && en < sizeof(envp) && FileExistsA(envp)) return std::string(envp);
    const std::string dir = ExeDir();
    const std::string exeSide = dir + "\\SDL_GameControllerDB\\gamecontrollerdb.txt";
    if (FileExistsA(exeSide)) return exeSide;
    const char* rels[] = {
        "SDL_GameControllerDB\\gamecontrollerdb.txt",
        "core\\resources\\SDL_GameControllerDB\\gamecontrollerdb.txt",
        "..\\resources\\SDL_GameControllerDB\\gamecontrollerdb.txt",
    };
    for (const char* r : rels) {
        if (FileExistsA(r)) return std::string(r);
    }
    return exeSide;
}

std::string JsonEsc(const std::string& s) {
    std::string o;
    o.reserve(s.size() + 8);
    for (unsigned char c : s) {
        switch (c) {
        case '"': o += "\\\""; break;
        case '\\': o += "\\\\"; break;
        case '\n': o += "\\n"; break;
        case '\r': o += "\\r"; break;
        case '\t': o += "\\t"; break;
        default:
            if (c < 0x20) {
                char b[8];
                std::snprintf(b, sizeof(b), "\\u%04x", c);
                o += b;
            } else {
                o.push_back((char)c);
            }
        }
    }
    return o;
}

void PrintPadsLocked() {
    std::printf("PADS {\"count\":%zu,\"items\":[", g_devices.size());
    for (size_t i = 0; i < g_devices.size(); ++i) {
        const GamepadInfo& d = g_devices[i];
        if (i) std::printf(",");
        std::printf("{\"slot\":%d,\"name\":\"%s\",\"type\":%u,\"caps\":%u,\"vid\":%u,\"pid\":%u}",
                    d.slot, JsonEsc(d.name).c_str(), (unsigned)d.type,
                    (unsigned)d.capabilities, (unsigned)d.vid, (unsigned)d.pid);
    }
    std::printf("]}\n");
    std::fflush(stdout);
}

void PublishPads() {
    std::lock_guard<std::mutex> l(g_devMu);
    PrintPadsLocked();
}

void LogLine(const char* fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    std::printf("GP ");
    std::vprintf(fmt, ap);
    std::printf("\n");
    std::fflush(stdout);
    va_end(ap);
}

class GamepadPump {
public:
    GamepadPump(const std::atomic<bool>* paused, const std::atomic<bool>* watchOnly,
                const std::atomic<bool>* connected, const std::atomic<bool>* quit,
                const std::atomic<bool>* menuGate)
        : paused_(paused), watchOnly_(watchOnly), connected_(connected), quit_(quit),
          menuGate_(menuGate) {}

    bool Start(std::string* err) {
        if (running_.load()) return true;
        running_.store(true);
        thread_ = std::thread([this]() { Run(); });
        (void)err;
        return true;
    }

    void Stop() {
        if (!running_.exchange(false)) return;
        if (thread_.joinable()) thread_.join();
        g_active.store(nullptr);
    }

    bool running() const { return running_.load(); }

    std::vector<GamepadInfo> Snapshot() {
        std::lock_guard<std::mutex> l(g_devMu);
        return g_devices;
    }

    void SetConfigFromWant() {
        multi_.store(g_wantMulti.load());
        swap_.store(g_wantSwap.load());
        bg_.store(g_wantBg.load());
        gamepadMouse_.store(g_wantMouse.load());
    }

    bool CanSend() const {
        if (!connected_ || !connected_->load()) return false;
        if (paused_ && paused_->load()) return false;
        if (watchOnly_ && watchOnly_->load()) return false;
        // 0.10 卡5：菜单闸与仅观看同口径——闸内手柄也一个包不发（两个闸位独立，任一位为真即拦）。
        if (menuGate_ && menuGate_->load()) return false;
        if (quit_ && quit_->load()) return false;
        return true;
    }

    bool IsTestMode() const { return testMode_; }

    void SetMotionState(unsigned short controllerNumber, unsigned char motionType,
                        unsigned short reportRateHz);
    void SetLED(unsigned short controllerNumber, unsigned char r, unsigned char g, unsigned char b);
    void SetAdaptiveTriggers(unsigned short controllerNumber, unsigned char eventFlags,
                             unsigned char typeLeft, unsigned char typeRight,
                             unsigned char* left, unsigned char* right);
    void Rumble(unsigned short controllerNumber, unsigned short low, unsigned short high);
    void RumbleTriggers(unsigned short controllerNumber, unsigned short left, unsigned short right);

    bool QueueTestCommand(const std::string& line);

private:
    struct TestCmd {
        int kind = 0; // 1=attach 2=detach 3=button 4=axis
        int id = 0;
        int a = 0;
        int b = 0;
    };

    void Run();
    bool InitSdl();
    void ShutdownSdl();
    void PumpEvents();
    void ProcessEvents();
    void HandleDeviceEvent(const SDL_ControllerDeviceEvent& ev);
    void HandleAxisEvent(const SDL_ControllerAxisEvent& ev);
    void HandleButtonEvent(const SDL_ControllerButtonEvent& ev);
    void HandleSensorEvent(const SDL_ControllerSensorEvent& ev);
    void HandleTouchpadEvent(const SDL_ControllerTouchpadEvent& ev);
    void HandleBatteryEvent(const SDL_JoyBatteryEvent& ev);
    void PollMouseEmulation();
    void FlushTestCommands();
    void ApplyConfigChanges();
    void RecomputeMask();

    PadState* FindState(SDL_JoystickID id);
    PadState* FindSlotByIndex(int index);
    int CountAttached() const;
    void SendState(PadState* s);
    void SendBattery(PadState* s, SDL_JoystickPowerLevel level);
    uint16_t CurrentMask();
    void ApplyMultiRemap();
    void OnDeviceAdded(int deviceIndex);
    void OnDeviceRemoved(SDL_JoystickID instanceId);
    void AddVirtualFromTest(int id, int variant);
    void DetachVirtualFromTest(int id);
    void RefreshDevicesLocked();

    const std::atomic<bool>* paused_ = nullptr;
    const std::atomic<bool>* watchOnly_ = nullptr;
    const std::atomic<bool>* connected_ = nullptr;
    const std::atomic<bool>* quit_ = nullptr;
    const std::atomic<bool>* menuGate_ = nullptr;   // 0.10 卡5：菜单闸（可空）
    std::thread thread_;
    std::atomic<bool> running_{false};

    std::atomic<bool> multi_{true};
    std::atomic<bool> swap_{false};
    std::atomic<bool> bg_{false};
    std::atomic<bool> gamepadMouse_{true};
    bool prevMulti_ = true;
    bool prevBg_ = false;

    PadState slots_[kMaxGamepads];
    uint16_t gamepadMask_ = 0;
    bool sdlReady_ = false;
    bool testMode_ = false;
    std::string dbPath_;
    std::string dbProductName_;

    std::mutex testMu_;
    std::vector<TestCmd> testCmds_;
    struct VirtDevice {
        int id = -1;
        SDL_Joystick* joy = nullptr;
        SDL_JoystickID instance = -1;
        int attachIndex = -1;
        bool attached = false;
    };
    VirtDevice virt_[16];
};

void GamepadPump::Run() {
    g_active.store(this);
    testMode_ = []() {
        char v[8] = {0};
        return GetEnvironmentVariableA("SML_GP_TEST", v, sizeof(v)) > 0 && v[0] == '1';
    }();
    SetConfigFromWant();
    prevMulti_ = multi_.load();
    prevBg_ = bg_.load();
    if (!InitSdl()) {
        running_.store(false);
        g_active.store(nullptr);
        return;
    }
    while (running_.load() && !(quit_ && quit_->load())) {
        SetConfigFromWant();
        ApplyConfigChanges();
        PumpEvents();
        ProcessEvents();
        FlushTestCommands();
        PollMouseEmulation();
        std::this_thread::sleep_for(std::chrono::milliseconds(5));
    }
    // 清理：关闭所有已打开手柄（包括虚拟手柄），退出 GAMECONTROLLER/JOYSTICK，不碰 AUDIO。
    for (int i = 0; i < kMaxGamepads; ++i) {
        if (slots_[i].controller) {
            SDL_GameControllerClose(slots_[i].controller);
            slots_[i].controller = nullptr;
        }
    }
    for (int i = 0; i < 16; ++i) {
        if (virt_[i].attached) {
            if (virt_[i].joy) {
                SDL_JoystickClose(virt_[i].joy);
                virt_[i].joy = nullptr;
            }
            SDL_JoystickDetachVirtual(virt_[i].attachIndex);
            virt_[i].attached = false;
        }
    }
    ShutdownSdl();
    {
        std::lock_guard<std::mutex> l(g_devMu);
        g_devices.clear();
    }
    PublishPads();
    LogLine("thread stop");
    g_active.store(nullptr);
}

bool GamepadPump::InitSdl() {
    SDL_SetHint(SDL_HINT_JOYSTICK_ALLOW_BACKGROUND_EVENTS, bg_.load() ? "1" : "0");
    // 与官方一致的 PS4/PS5 震动 extended report hint（官方 input.cpp:75-80）
    SDL_SetHint(SDL_HINT_JOYSTICK_HIDAPI_PS4_RUMBLE, "1");
    SDL_SetHint(SDL_HINT_JOYSTICK_HIDAPI_PS5_RUMBLE, "1");
    (void)SDL_InitSubSystem(SDL_INIT_JOYSTICK);
    dbPath_ = FindMappingDb();
    int nmap = -1;
    if (FileExistsA(dbPath_)) {
        nmap = SDL_GameControllerAddMappingsFromFile(dbPath_.c_str());
    }
    // 测试虚拟手柄型号从映射库取：读一行官方映射的型号名，作为虚拟设备的 name，
    // 避免把型号字符串写死在代码里（真实手柄同样走 SDL 映射库查询）。
    dbProductName_.clear();
    if (testMode_ && FileExistsA(dbPath_)) {
        FILE* f = std::fopen(dbPath_.c_str(), "rb");
        if (f) {
            char line[2048];
            const char* want = "030000005e0400008e02000000000000,";
            while (std::fgets(line, sizeof(line), f)) {
                if (std::strncmp(line, want, std::strlen(want)) == 0) {
                    const char* p = line + std::strlen(want);
                    const char* comma = std::strchr(p, ',');
                    size_t n = comma ? (size_t)(comma - p) : std::strlen(p);
                    dbProductName_.assign(p, n);
                    break;
                }
            }
            std::fclose(f);
        }
    }
    SDL_FlushEvent(SDL_CONTROLLERDEVICEADDED);
    SDL_FlushEvent(SDL_CONTROLLERDEVICEREMOVED);
    (void)SDL_InitSubSystem(SDL_INIT_GAMECONTROLLER);
    sdlReady_ = true;
    int nj = SDL_NumJoysticks();
    LogLine("init sdl=%d.%d.%d mappings=%d joysticks=%d test=%d db=\"%s\" virtualModel=\"%s\" config(multi=%d swap=%d bg=%d mouse=%d) hint_bg=%s",
            SDL_MAJOR_VERSION, SDL_MINOR_VERSION, SDL_PATCHLEVEL, nmap, nj,
            testMode_ ? 1 : 0, dbPath_.c_str(), dbProductName_.c_str(),
            multi_.load() ? 1 : 0, swap_.load() ? 1 : 0, bg_.load() ? 1 : 0, gamepadMouse_.load() ? 1 : 0,
            SDL_GetHint(SDL_HINT_JOYSTICK_ALLOW_BACKGROUND_EVENTS) ? SDL_GetHint(SDL_HINT_JOYSTICK_ALLOW_BACKGROUND_EVENTS) : "<null>");
    {
        std::lock_guard<std::mutex> l(g_devMu);
        g_devices.clear();
        PrintPadsLocked();
    }
    return true;
}

void GamepadPump::ShutdownSdl() {
    if (!sdlReady_) return;
    SDL_QuitSubSystem(SDL_INIT_GAMECONTROLLER);
    SDL_QuitSubSystem(SDL_INIT_JOYSTICK);
    sdlReady_ = false;
}

void GamepadPump::PumpEvents() {
    SDL_PumpEvents();
}

PadState* GamepadPump::FindState(SDL_JoystickID id) {
    for (int i = 0; i < kMaxGamepads; ++i) {
        if (slots_[i].controller && slots_[i].jsId == id) return &slots_[i];
    }
    return nullptr;
}

PadState* GamepadPump::FindSlotByIndex(int index) {
    for (int i = 0; i < kMaxGamepads; ++i) {
        if (slots_[i].controller && slots_[i].index == index) return &slots_[i];
    }
    return nullptr;
}

int GamepadPump::CountAttached() const {
    int n = 0;
    for (int i = 0; i < kMaxGamepads; ++i) if (slots_[i].controller) ++n;
    return n;
}

void GamepadPump::RefreshDevicesLocked() {
    g_devices.clear();
    for (int i = 0; i < kMaxGamepads; ++i) {
        if (!slots_[i].controller) continue;
        GamepadInfo d;
        d.slot = i;
        d.yp = slots_[i].index;
        d.name = slots_[i].name;
        d.guid = slots_[i].guid;
        d.vid = slots_[i].vid;
        d.pid = slots_[i].pid;
        d.type = slots_[i].type;
        d.capabilities = slots_[i].caps;
        d.supportedButtons = slots_[i].supportedButtons;
        d.powerLevel = slots_[i].powerLevel;
        g_devices.push_back(d);
    }
    PrintPadsLocked();
}

uint16_t GamepadPump::CurrentMask() {
    if (!multi_.load()) return 0x1;
    uint16_t m = 0;
    for (int i = 0; i < kMaxGamepads; ++i) {
        if (slots_[i].controller) m |= (uint16_t)(1u << slots_[i].index);
    }
    return m;
}

void GamepadPump::RecomputeMask() {
    gamepadMask_ = CurrentMask();
}

void GamepadPump::ApplyConfigChanges() {
    const bool mc = multi_.load();
    const bool sw = swap_.load();
    const bool bg = bg_.load();
    const bool gm = gamepadMouse_.load();
    const bool mcChanged = (mc != prevMulti_);
    const bool bgChanged = (bg != prevBg_);
    if (bgChanged) {
        SDL_SetHint(SDL_HINT_JOYSTICK_ALLOW_BACKGROUND_EVENTS, bg ? "1" : "0");
        prevBg_ = bg;
    }
    if (mcChanged) {
        ApplyMultiRemap();
        RecomputeMask();
        if (mc) {
            // 从单手柄切回多手柄：给编号 > 0 的已连接手柄补发到达事件，主机才会分配对应槽位
            for (int i = 0; i < kMaxGamepads; ++i) {
                if (!slots_[i].controller) continue;
                if (CanSend()) {
                    LiSendControllerArrivalEvent((uint8_t)slots_[i].index, gamepadMask_, slots_[i].type,
                                                 slots_[i].supportedButtons, slots_[i].caps);
                }
            }
        }
        {
            std::lock_guard<std::mutex> l(g_devMu);
            RefreshDevicesLocked();
        }
        prevMulti_ = mc;
    }
    if (!gm) {
        for (int i = 0; i < kMaxGamepads; ++i) {
            if (slots_[i].controller && slots_[i].mouseEmulationActive) {
                slots_[i].mouseEmulationActive = false;
                LogLine("mouse emulation inactive slot=%d (gamepadMouse off)", i);
            }
        }
    }
    // 任一开关值变化都留一条可核对的日志（含 SDL 后台事件 hint 实际值）
    static bool lastInit = false;
    static bool lastSw = false, lastGm = true;
    if (!lastInit) {
        lastInit = true; lastSw = sw; lastGm = gm;
    } else if (mcChanged || bgChanged || sw != lastSw || gm != lastGm) {
        lastSw = sw; lastGm = gm;
        const char* h = SDL_GetHint(SDL_HINT_JOYSTICK_ALLOW_BACKGROUND_EVENTS);
        LogLine("config multiController=%d swapFaceButtons=%d backgroundGamepad=%d gamepadMouse=%d hint_bg=%s mask=0x%x",
                mc ? 1 : 0, sw ? 1 : 0, bg ? 1 : 0, gm ? 1 : 0, h ? h : "<null>", (unsigned)gamepadMask_);
    }
}

void GamepadPump::SendState(PadState* s) {
    if (!s || !s->controller) return;
    if (!CanSend()) return;
    int buttons = s->buttons;
    if (s->clickpadButtonEmulationEnabled) {
        if (s->buttons == (BACK_FLAG | SPECIAL_FLAG)) {
            buttons = MISC_FLAG;
            s->emulatedClickpadButtonDown = true;
        } else if (s->emulatedClickpadButtonDown) {
            buttons &= ~MISC_FLAG;
            s->emulatedClickpadButtonDown = false;
        }
    }
    unsigned char lt = s->lt, rt = s->rt;
    short lsX = s->lsX, lsY = s->lsY, rsX = s->rsX, rsY = s->rsY;
    if (!multi_.load()) {
        // 官方单手柄模式：所有手柄状态合并到 controller 0
        for (int i = 0; i < kMaxGamepads; ++i) {
            if (!slots_[i].controller) continue;
            buttons |= slots_[i].buttons;
            if (lt < slots_[i].lt) lt = slots_[i].lt;
            if (rt < slots_[i].rt) rt = slots_[i].rt;
            const int alsx = slots_[i].lsX >= 0 ? slots_[i].lsX : -(int)slots_[i].lsX;
            const int alsy = slots_[i].lsY >= 0 ? slots_[i].lsY : -(int)slots_[i].lsY;
            const int cslsx = lsX >= 0 ? lsX : -(int)lsX;
            const int cslsy = lsY >= 0 ? lsY : -(int)lsY;
            if (alsx > cslsx || alsy > cslsy) { lsX = slots_[i].lsX; lsY = slots_[i].lsY; }
            const int arsx = slots_[i].rsX >= 0 ? slots_[i].rsX : -(int)slots_[i].rsX;
            const int arsy = slots_[i].rsY >= 0 ? slots_[i].rsY : -(int)slots_[i].rsY;
            const int csrsx = rsX >= 0 ? rsX : -(int)rsX;
            const int csrsy = rsY >= 0 ? rsY : -(int)rsY;
            if (arsx > csrsx || arsy > csrsy) { rsX = slots_[i].rsX; rsY = slots_[i].rsY; }
        }
    }
    LiSendMultiControllerEvent(s->index, gamepadMask_, buttons, lt, rt, lsX, lsY, rsX, rsY);
    if (testMode_ || NowMs() - s->lastStateLogMs >= 100) {
        s->lastStateLogMs = NowMs();
        LogLine("tx slot=%d idx=%d mask=0x%x buttons=0x%x lt=%u rt=%u ls=(%d,%d) rs=(%d,%d)",
                (int)(s - slots_), s->index, (unsigned)gamepadMask_, (unsigned)buttons,
                (unsigned)lt, (unsigned)rt, (int)lsX, (int)lsY, (int)rsX, (int)rsY);
    }
}

void GamepadPump::SendBattery(PadState* s, SDL_JoystickPowerLevel level) {
    if (!s || !s->controller || !CanSend()) return;
    unsigned char batteryPercentage = LI_BATTERY_PERCENTAGE_UNKNOWN;
    unsigned char batteryState = LI_BATTERY_STATE_UNKNOWN;
    switch (level) {
    case SDL_JOYSTICK_POWER_UNKNOWN:
        batteryState = LI_BATTERY_STATE_UNKNOWN; batteryPercentage = LI_BATTERY_PERCENTAGE_UNKNOWN; break;
    case SDL_JOYSTICK_POWER_WIRED:
        batteryState = LI_BATTERY_STATE_CHARGING; batteryPercentage = LI_BATTERY_PERCENTAGE_UNKNOWN; break;
    case SDL_JOYSTICK_POWER_EMPTY:
        batteryState = LI_BATTERY_STATE_DISCHARGING; batteryPercentage = 5; break;
    case SDL_JOYSTICK_POWER_LOW:
        batteryState = LI_BATTERY_STATE_DISCHARGING; batteryPercentage = 20; break;
    case SDL_JOYSTICK_POWER_MEDIUM:
        batteryState = LI_BATTERY_STATE_DISCHARGING; batteryPercentage = 50; break;
    case SDL_JOYSTICK_POWER_FULL:
        batteryState = LI_BATTERY_STATE_DISCHARGING; batteryPercentage = 90; break;
    default:
        return;
    }
    LiSendControllerBatteryEvent(s->index, batteryState, batteryPercentage);
    if (testMode_) LogLine("battery idx=%d state=%u pct=%u", (int)s->index, batteryState, batteryPercentage);
}

void GamepadPump::ProcessEvents() {
    SDL_Event ev;
    while (SDL_PollEvent(&ev)) {
        switch (ev.type) {
        case SDL_CONTROLLERDEVICEADDED:
            OnDeviceAdded(ev.cdevice.which);
            break;
        case SDL_CONTROLLERDEVICEREMOVED:
            OnDeviceRemoved(ev.cdevice.which);
            break;
        case SDL_CONTROLLERAXISMOTION:
            HandleAxisEvent(ev.caxis);
            break;
        case SDL_CONTROLLERBUTTONDOWN:
        case SDL_CONTROLLERBUTTONUP:
            HandleButtonEvent(ev.cbutton);
            break;
        case SDL_CONTROLLERSENSORUPDATE:
            HandleSensorEvent(ev.csensor);
            break;
        case SDL_CONTROLLERTOUCHPADDOWN:
        case SDL_CONTROLLERTOUCHPADMOTION:
        case SDL_CONTROLLERTOUCHPADUP:
            HandleTouchpadEvent(ev.ctouchpad);
            break;
        case SDL_JOYBATTERYUPDATED:
            HandleBatteryEvent(ev.jbattery);
            break;
        default:
            break;
        }
    }
}

void GamepadPump::ApplyMultiRemap() {
    // 多手柄模式切换时把已有手柄槽位重新编号（官方：多手柄=槽位编号，单手柄=全部 0）
    const bool mc = multi_.load();
    for (int i = 0; i < kMaxGamepads; ++i) {
        if (!slots_[i].controller) continue;
        short ni = mc ? (short)i : (short)0;
        if (slots_[i].index != ni) {
            slots_[i].index = ni;
            SDL_GameControllerSetPlayerIndex(slots_[i].controller, ni);
        }
    }
}

void GamepadPump::OnDeviceAdded(int deviceIndex) {
    SDL_GameController* gc = SDL_GameControllerOpen(deviceIndex);
    if (!gc) {
        LogLine("add fail deviceIndex=%d err=\"%s\"", deviceIndex, SDL_GetError());
        return;
    }
    for (int i = 0; i < kMaxGamepads; ++i) {
        if (slots_[i].controller == gc) {
            SDL_GameControllerClose(gc);
            return;
        }
    }
    int slot = -1;
    for (int i = 0; i < kMaxGamepads; ++i) {
        if (!slots_[i].controller) { slot = i; break; }
    }
    if (slot < 0) {
        LogLine("add reject full slots=16 err=\"%s\"", SDL_GetError());
        SDL_GameControllerClose(gc);
        return;
    }
    PadState& st = slots_[slot];
    std::memset(&st, 0, sizeof(st));
    st.controller = gc;
    SDL_Joystick* joy = SDL_GameControllerGetJoystick(gc);
    st.jsId = SDL_JoystickInstanceID(joy);
    st.index = multi_.load() ? (short)slot : (short)0;
    if (multi_.load()) SDL_GameControllerSetPlayerIndex(gc, st.index);

    char guidStr[64] = {0};
    SDL_JoystickGetGUIDString(SDL_JoystickGetGUID(joy), guidStr, sizeof(guidStr));
    const char* rawName = SDL_GameControllerName(gc);
    const std::string name = rawName ? rawName : "<null>";
    char* mappingOwned = SDL_GameControllerMapping(gc);
    const std::string mapping = mappingOwned ? mappingOwned : "";
    if (mappingOwned) SDL_free(mappingOwned);
    const uint16_t vid = SDL_GameControllerGetVendor(gc);
    const uint16_t pid = SDL_GameControllerGetProduct(gc);

    // 能力位 / 类型（与官方 gamepad.cpp 逐条一致）
    uint32_t supportedButtonFlags = 0;
    for (size_t i = 0; i < sizeof(kButtonMap) / sizeof(kButtonMap[0]); ++i) {
        if (SDL_GameControllerHasButton(gc, (SDL_GameControllerButton)i)) {
            supportedButtonFlags |= (uint32_t)kButtonMap[i];
        }
    }
    uint16_t caps = 0;
    if (SDL_GameControllerGetBindForAxis(gc, SDL_CONTROLLER_AXIS_TRIGGERLEFT).bindType == SDL_CONTROLLER_BINDTYPE_AXIS ||
        SDL_GameControllerGetBindForAxis(gc, SDL_CONTROLLER_AXIS_TRIGGERRIGHT).bindType == SDL_CONTROLLER_BINDTYPE_AXIS) {
        caps |= LI_CCAP_ANALOG_TRIGGERS;
    }
    if (SDL_GameControllerHasRumble(gc)) caps |= LI_CCAP_RUMBLE;
    if (SDL_GameControllerHasRumbleTriggers(gc)) caps |= LI_CCAP_TRIGGER_RUMBLE;
    if (SDL_GameControllerGetNumTouchpads(gc) > 0) {
        caps |= LI_CCAP_TOUCHPAD;
        if (SDL_GameControllerGetNumTouchpads(gc) > 1) caps |= LI_CCAP_DUAL_TOUCHPAD;
    }
    if (SDL_GameControllerHasSensor(gc, SDL_SENSOR_ACCEL)) caps |= LI_CCAP_ACCEL;
    if (SDL_GameControllerHasSensor(gc, SDL_SENSOR_GYRO)) caps |= LI_CCAP_GYRO;
    SDL_JoystickPowerLevel powerLevel = SDL_JoystickCurrentPowerLevel(joy);
#if SDL_VERSION_ATLEAST(2, 24, 0)
    if (powerLevel != SDL_JOYSTICK_POWER_UNKNOWN || SDL_VERSION_ATLEAST(2, 24, 0)) caps |= LI_CCAP_BATTERY_STATE;
#else
    if (powerLevel != SDL_JOYSTICK_POWER_UNKNOWN) caps |= LI_CCAP_BATTERY_STATE;
#endif
    if (SDL_GameControllerHasLED(gc)) caps |= LI_CCAP_RGB_LED;

    uint8_t type = LI_CTYPE_UNKNOWN;
    switch (SDL_GameControllerGetType(gc)) {
    case SDL_CONTROLLER_TYPE_XBOX360:
    case SDL_CONTROLLER_TYPE_XBOXONE:
        type = LI_CTYPE_XBOX; break;
    case SDL_CONTROLLER_TYPE_PS3:
    case SDL_CONTROLLER_TYPE_PS4:
    case SDL_CONTROLLER_TYPE_PS5:
        type = LI_CTYPE_PS; break;
    case SDL_CONTROLLER_TYPE_NINTENDO_SWITCH_PRO:
#if SDL_VERSION_ATLEAST(2, 24, 0)
    case SDL_CONTROLLER_TYPE_NINTENDO_SWITCH_JOYCON_LEFT:
    case SDL_CONTROLLER_TYPE_NINTENDO_SWITCH_JOYCON_RIGHT:
    case SDL_CONTROLLER_TYPE_NINTENDO_SWITCH_JOYCON_PAIR:
#endif
        type = LI_CTYPE_NINTENDO; break;
    default:
        if (vid == 0x28de) {
            switch (pid) {
            case 0x1101: case 0x1102: case 0x1105: case 0x1106:
            case 0x1142: case 0x1201: case 0x1202: case 0x1205:
            case 0x1302: case 0x1303: case 0x1304: case 0x1305:
                type = LI_CTYPE_STEAM; break;
            default: type = LI_CTYPE_UNKNOWN; break;
            }
        } else {
            type = LI_CTYPE_UNKNOWN;
        }
        break;
    }
    st.clickpadButtonEmulationEnabled =
        (SDL_GameControllerGetBindForButton(gc, SDL_CONTROLLER_BUTTON_TOUCHPAD).bindType == SDL_CONTROLLER_BINDTYPE_NONE) &&
        type == LI_CTYPE_PS;

    if (multi_.load()) gamepadMask_ |= (uint16_t)(1u << st.index);
    else gamepadMask_ = 0x1;

    LogLine("add slot=%d idx=%d name=\"%s\" vid=0x%04x pid=0x%04x type=%u buttons=0x%x caps=0x%x power=%d guid=%s mapping=\"%s\"",
            slot, (int)st.index, name.c_str(), vid, pid, (unsigned)type,
            (unsigned)supportedButtonFlags, (unsigned)caps, (int)powerLevel, guidStr, mapping.c_str());
    // 记录设备元信息，供多手柄/热插拔后的已识别列表使用
    std::strncpy(st.name, name.c_str(), sizeof(st.name) - 1);
    std::strncpy(st.guid, guidStr, sizeof(st.guid) - 1);
    st.vid = vid; st.pid = pid; st.type = type; st.caps = caps;
    st.supportedButtons = supportedButtonFlags; st.powerLevel = (int)powerLevel;
    if (CanSend()) {
        LiSendControllerArrivalEvent((uint8_t)st.index, gamepadMask_, type, supportedButtonFlags, caps);
    }
    if (powerLevel != SDL_JOYSTICK_POWER_UNKNOWN) SendBattery(&st, powerLevel);

    {
        std::lock_guard<std::mutex> l(g_devMu);
        RefreshDevicesLocked();
    }
}

void GamepadPump::OnDeviceRemoved(SDL_JoystickID instanceId) {
    for (int i = 0; i < kMaxGamepads; ++i) {
        PadState& st = slots_[i];
        if (!st.controller || st.jsId != instanceId) continue;
        const short idx = st.index;
        if (st.mouseEmulationActive) {
            st.mouseEmulationActive = false;
            LogLine("mouse emulation inactive slot=%d (removed)", i);
        }
        SDL_GameControllerClose(st.controller);
        st.controller = nullptr;
        if (multi_.load()) gamepadMask_ &= (uint16_t)~(1u << idx);
        else gamepadMask_ = 0x1;
        LogLine("remove slot=%d idx=%d mask=0x%x", i, (int)idx, (unsigned)gamepadMask_);
        if (CanSend()) {
            LiSendMultiControllerEvent((uint8_t)idx, gamepadMask_, 0, 0, 0, 0, 0, 0, 0);
        }
        std::memset(&st, 0, sizeof(st));
        st.powerLevel = -1;
        {
            std::lock_guard<std::mutex> l(g_devMu);
            RefreshDevicesLocked();
        }
        return;
    }
}

void GamepadPump::HandleAxisEvent(const SDL_ControllerAxisEvent& event) {
    PadState* s = FindState(event.which);
    if (!s) return;
    bool dirty = false;
    switch (event.axis) {
    case SDL_CONTROLLER_AXIS_LEFTX:
        dirty |= (s->lsX != event.value); s->lsX = event.value; break;
    case SDL_CONTROLLER_AXIS_LEFTY: {
        const short v = (short)(-std::max<short>(event.value, (short)-32767));
        dirty |= (s->lsY != v); s->lsY = v; break;
    }
    case SDL_CONTROLLER_AXIS_RIGHTX:
        dirty |= (s->rsX != event.value); s->rsX = event.value; break;
    case SDL_CONTROLLER_AXIS_RIGHTY: {
        const short v = (short)(-std::max<short>(event.value, (short)-32767));
        dirty |= (s->rsY != v); s->rsY = v; break;
    }
    case SDL_CONTROLLER_AXIS_TRIGGERLEFT: {
        const unsigned char v = (unsigned char)(event.value * 255UL / 32767);
        dirty |= (s->lt != v); s->lt = v; break;
    }
    case SDL_CONTROLLER_AXIS_TRIGGERRIGHT: {
        const unsigned char v = (unsigned char)(event.value * 255UL / 32767);
        dirty |= (s->rt != v); s->rt = v; break;
    }
    default:
        return;
    }
    if (dirty && !s->mouseEmulationActive) SendState(s);
}

void GamepadPump::HandleButtonEvent(const SDL_ControllerButtonEvent& ev) {
    if (ev.button >= (int)(sizeof(kButtonMap) / sizeof(kButtonMap[0]))) return;
    PadState* s = FindState(ev.which);
    if (!s) return;
    int b = ev.button;
    if (swap_.load()) {
        switch (b) {
        case SDL_CONTROLLER_BUTTON_A: b = SDL_CONTROLLER_BUTTON_B; break;
        case SDL_CONTROLLER_BUTTON_B: b = SDL_CONTROLLER_BUTTON_A; break;
        case SDL_CONTROLLER_BUTTON_X: b = SDL_CONTROLLER_BUTTON_Y; break;
        case SDL_CONTROLLER_BUTTON_Y: b = SDL_CONTROLLER_BUTTON_X; break;
        default: break;
        }
    }
    if (ev.state == SDL_PRESSED) {
        s->buttons |= kButtonMap[b];
        if (b == SDL_CONTROLLER_BUTTON_START) {
            s->lastStartDownTime = SDL_GetTicks();
        } else if (s->mouseEmulationActive) {
            // 手柄当鼠标：A/B/X/LB/RB 映射鼠标键，D-pad 映射滚轮/横滚（官方 gamepad.cpp:303-319）
            if (CanSend()) {
                if (b == SDL_CONTROLLER_BUTTON_A) LiSendMouseButtonEvent(BUTTON_ACTION_PRESS, BUTTON_LEFT);
                else if (b == SDL_CONTROLLER_BUTTON_B) LiSendMouseButtonEvent(BUTTON_ACTION_PRESS, BUTTON_RIGHT);
                else if (b == SDL_CONTROLLER_BUTTON_X) LiSendMouseButtonEvent(BUTTON_ACTION_PRESS, BUTTON_MIDDLE);
                else if (b == SDL_CONTROLLER_BUTTON_LEFTSHOULDER) LiSendMouseButtonEvent(BUTTON_ACTION_PRESS, BUTTON_X1);
                else if (b == SDL_CONTROLLER_BUTTON_RIGHTSHOULDER) LiSendMouseButtonEvent(BUTTON_ACTION_PRESS, BUTTON_X2);
                else if (b == SDL_CONTROLLER_BUTTON_DPAD_UP) LiSendScrollEvent(1);
                else if (b == SDL_CONTROLLER_BUTTON_DPAD_DOWN) LiSendScrollEvent(-1);
                else if (b == SDL_CONTROLLER_BUTTON_DPAD_RIGHT) LiSendHScrollEvent(1);
                else if (b == SDL_CONTROLLER_BUTTON_DPAD_LEFT) LiSendHScrollEvent(-1);
            }
            LogLine("mouse btn press b=%d emu=%d", b, s->mouseEmulationActive ? 1 : 0);
        }
    } else {
        s->buttons &= ~kButtonMap[b];
        if (b == SDL_CONTROLLER_BUTTON_START) {
            if (SDL_GetTicks() - s->lastStartDownTime > (Uint32)kMouseEmulationLongPressTime) {
                if (s->mouseEmulationActive) {
                    s->mouseEmulationActive = false;
                    LogLine("mouse emulation inactive slot=%d", (int)(s - slots_));
                    std::printf("GP mouseemu off\n");
                    std::fflush(stdout);
                } else if (gamepadMouse_.load() && CanSend()) {
                    // 先把手柄 Start 松开状态发给主机（官方：因为在模拟鼠标时不再发手柄状态）
                    SendState(s);
                    s->mouseEmulationActive = true;
                    s->lastMousePollMs = NowMs();
                    LogLine("mouse emulation active slot=%d", (int)(s - slots_));
                    std::printf("GP mouseemu on\n");
                    std::fflush(stdout);
                }
            }
        } else if (s->mouseEmulationActive) {
            if (CanSend()) {
                if (b == SDL_CONTROLLER_BUTTON_A) LiSendMouseButtonEvent(BUTTON_ACTION_RELEASE, BUTTON_LEFT);
                else if (b == SDL_CONTROLLER_BUTTON_B) LiSendMouseButtonEvent(BUTTON_ACTION_RELEASE, BUTTON_RIGHT);
                else if (b == SDL_CONTROLLER_BUTTON_X) LiSendMouseButtonEvent(BUTTON_ACTION_RELEASE, BUTTON_MIDDLE);
                else if (b == SDL_CONTROLLER_BUTTON_LEFTSHOULDER) LiSendMouseButtonEvent(BUTTON_ACTION_RELEASE, BUTTON_X1);
                else if (b == SDL_CONTROLLER_BUTTON_RIGHTSHOULDER) LiSendMouseButtonEvent(BUTTON_ACTION_RELEASE, BUTTON_X2);
            }
            LogLine("mouse btn release b=%d", b);
        }
    }
    if (!s->mouseEmulationActive) SendState(s);
}

void GamepadPump::PollMouseEmulation() {
    const unsigned long long now = NowMs();
    for (int i = 0; i < kMaxGamepads; ++i) {
        PadState* s = &slots_[i];
        if (!s->controller || !s->mouseEmulationActive) continue;
        if (now - s->lastMousePollMs < (unsigned long long)kMouseEmulationPollingInterval) continue;
        s->lastMousePollMs = now;
        if (!CanSend()) continue;
        int rawX, rawY;
        // 取左右摇杆输入较强的一侧，Y 取反（官方 mouseEmulationTimerCallback）
        if (std::abs((int)s->lsX) + std::abs((int)s->lsY) > std::abs((int)s->rsX) + std::abs((int)s->rsY)) {
            rawX = s->lsX; rawY = -(int)s->lsY;
        } else {
            rawX = s->rsX; rawY = -(int)s->rsY;
        }
        float deltaX = std::pow(rawX / 32766.0f * kMouseEmulationMotionMultiplier, 3.0f);
        float deltaY = std::pow(rawY / 32766.0f * kMouseEmulationMotionMultiplier, 3.0f);
        deltaX = std::fabs(deltaX) > kMouseEmulationDeadzone ? deltaX - kMouseEmulationDeadzone : 0.0f;
        deltaY = std::fabs(deltaY) > kMouseEmulationDeadzone ? deltaY - kMouseEmulationDeadzone : 0.0f;
        if (deltaX != 0.0f || deltaY != 0.0f) {
            LiSendMouseMoveEvent((short)deltaX, (short)deltaY);
            if (testMode_) LogLine("mouse move dx=%.2f dy=%.2f", deltaX, deltaY);
        }
    }
}

void GamepadPump::HandleSensorEvent(const SDL_ControllerSensorEvent& event) {
    PadState* s = FindState(event.which);
    if (!s) return;
    if (event.sensor == SDL_SENSOR_ACCEL) {
        if (s->accelReportPeriodMs &&
            SDL_TICKS_PASSED(event.timestamp, s->lastAccelEventTime + s->accelReportPeriodMs) &&
            std::memcmp(event.data, s->lastAccelEventData, sizeof(event.data)) != 0) {
            std::memcpy(s->lastAccelEventData, event.data, sizeof(event.data));
            s->lastAccelEventTime = event.timestamp;
            if (CanSend()) {
                LiSendControllerMotionEvent((uint8_t)s->index, LI_MOTION_TYPE_ACCEL,
                                            event.data[0], event.data[1], event.data[2]);
            }
            if (testMode_) LogLine("motion accel %.3f %.3f %.3f", event.data[0], event.data[1], event.data[2]);
        }
    } else if (event.sensor == SDL_SENSOR_GYRO) {
        if (s->gyroReportPeriodMs &&
            SDL_TICKS_PASSED(event.timestamp, s->lastGyroEventTime + s->gyroReportPeriodMs) &&
            std::memcmp(event.data, s->lastGyroEventData, sizeof(event.data)) != 0) {
            std::memcpy(s->lastGyroEventData, event.data, sizeof(event.data));
            s->lastGyroEventTime = event.timestamp;
            if (CanSend()) {
                LiSendControllerMotionEvent((uint8_t)s->index, LI_MOTION_TYPE_GYRO,
                                            event.data[0] * 57.2957795f,
                                            event.data[1] * 57.2957795f,
                                            event.data[2] * 57.2957795f);
            }
            if (testMode_) LogLine("motion gyro %.3f %.3f %.3f", event.data[0] * 57.2957795f,
                                   event.data[1] * 57.2957795f, event.data[2] * 57.2957795f);
        }
    }
}

void GamepadPump::HandleTouchpadEvent(const SDL_ControllerTouchpadEvent& event) {
    PadState* s = FindState(event.which);
    if (!s) return;
    uint8_t eventType;
    switch (event.type) {
    case SDL_CONTROLLERTOUCHPADDOWN: eventType = LI_TOUCH_EVENT_DOWN; break;
    case SDL_CONTROLLERTOUCHPADUP: eventType = LI_TOUCH_EVENT_UP; break;
    case SDL_CONTROLLERTOUCHPADMOTION: eventType = LI_TOUCH_EVENT_MOVE; break;
    default: return;
    }
    if (!CanSend()) return;
    LiSendControllerTouchEvent2((uint8_t)s->index, eventType, (uint8_t)event.touchpad,
                                event.finger, event.x, event.y, event.pressure);
    if (testMode_) LogLine("touch idx=%d pad=%d finger=%d type=%u x=%.3f y=%.3f p=%.3f",
                           (int)s->index, (int)event.touchpad, (int)event.finger, (unsigned)eventType,
                           event.x, event.y, event.pressure);
}

void GamepadPump::HandleBatteryEvent(const SDL_JoyBatteryEvent& event) {
    PadState* s = FindState(event.which);
    if (!s) return;
    SendBattery(s, event.level);
}

void GamepadPump::SetMotionState(unsigned short controllerNumber, unsigned char motionType,
                                 unsigned short reportRateHz) {
    if (controllerNumber >= kMaxGamepads) return;
    PadState& s = slots_[controllerNumber];
    if (!s.controller) return;
    unsigned short limit = 0;
    char lim[32] = {0};
    DWORD ln = GetEnvironmentVariableA("SENSOR_REPORT_RATE_LIMIT_HZ", lim, sizeof(lim));
    if (ln > 0 && ln < sizeof(lim)) {
        limit = (unsigned short)std::strtoul(lim, nullptr, 10);
        if (limit && reportRateHz > limit) reportRateHz = limit;
    }
    const unsigned char periodMs = reportRateHz ? (unsigned char)(1000 / reportRateHz) : 0;
    if (motionType == LI_MOTION_TYPE_ACCEL) {
        s.accelReportPeriodMs = periodMs;
        SDL_GameControllerSetSensorEnabled(s.controller, SDL_SENSOR_ACCEL, reportRateHz ? SDL_TRUE : SDL_FALSE);
    } else if (motionType == LI_MOTION_TYPE_GYRO) {
        s.gyroReportPeriodMs = periodMs;
        SDL_GameControllerSetSensorEnabled(s.controller, SDL_SENSOR_GYRO, reportRateHz ? SDL_TRUE : SDL_FALSE);
    }
    LogLine("motion state controller=%u type=%u hz=%u enabled=%d", controllerNumber,
            (unsigned)motionType, (unsigned)reportRateHz, reportRateHz ? 1 : 0);
}

void GamepadPump::SetLED(unsigned short controllerNumber, unsigned char r, unsigned char g, unsigned char b) {
    if (controllerNumber >= kMaxGamepads) return;
    PadState& s = slots_[controllerNumber];
    if (!s.controller) return;
    SDL_GameControllerSetLED(s.controller, r, g, b);
    LogLine("led controller=%u rgb=%u,%u,%u", controllerNumber, r, g, b);
}

void GamepadPump::SetAdaptiveTriggers(unsigned short controllerNumber, unsigned char eventFlags,
                                      unsigned char typeLeft, unsigned char typeRight,
                                      unsigned char* left, unsigned char* right) {
    if (controllerNumber >= kMaxGamepads) return;
    PadState& s = slots_[controllerNumber];
    if (!s.controller) return;
    LogLine("adaptive trigger controller=%u flags=0x%x typeL=%u typeR=%u supported=%d",
            controllerNumber, (unsigned)eventFlags, (unsigned)typeLeft, (unsigned)typeRight,
            SDL_GameControllerGetType(s.controller) == SDL_CONTROLLER_TYPE_PS5 ? 1 : 0);
    if (SDL_GameControllerGetType(s.controller) != SDL_CONTROLLER_TYPE_PS5) return;
    // 官方 DualSenseOutputReport 布局（input.h:41-73）
    struct DualSenseOutputReport {
        uint8_t validFlag0;
        uint8_t validFlag1;
        uint8_t motorRight;
        uint8_t motorLeft;
        uint8_t reserved[4];
        uint8_t muteButtonLed;
        uint8_t powerSaveControl;
        uint8_t rightTriggerEffectType;
        uint8_t rightTriggerEffect[DS_EFFECT_PAYLOAD_SIZE];
        uint8_t leftTriggerEffectType;
        uint8_t leftTriggerEffect[DS_EFFECT_PAYLOAD_SIZE];
        uint8_t reserved2[6];
        uint8_t validFlag2;
        uint8_t reserved3[2];
        uint8_t lightbarSetup;
        uint8_t ledBrightness;
        uint8_t playerLeds;
        uint8_t lightbarRed;
        uint8_t lightbarGreen;
        uint8_t lightbarBlue;
    };
    DualSenseOutputReport report;
    std::memset(&report, 0, sizeof(report));
    report.validFlag0 = (uint8_t)((eventFlags & DS_EFFECT_RIGHT_TRIGGER) | (eventFlags & DS_EFFECT_LEFT_TRIGGER));
    report.rightTriggerEffectType = typeRight;
    if (right) std::memcpy(report.rightTriggerEffect, right, sizeof(report.rightTriggerEffect));
    report.leftTriggerEffectType = typeLeft;
    if (left) std::memcpy(report.leftTriggerEffect, left, sizeof(report.leftTriggerEffect));
    SDL_GameControllerSendEffect(s.controller, &report, sizeof(report));
}

void GamepadPump::Rumble(unsigned short controllerNumber, unsigned short low, unsigned short high) {
    if (controllerNumber >= kMaxGamepads) return;
    PadState& s = slots_[controllerNumber];
    if (!s.controller) return;
    SDL_GameControllerRumble(s.controller, low, high, 30000);
    LogLine("rumble controller=%u low=%u high=%u", controllerNumber, low, high);
}

void GamepadPump::RumbleTriggers(unsigned short controllerNumber, unsigned short left, unsigned short right) {
    if (controllerNumber >= kMaxGamepads) return;
    PadState& s = slots_[controllerNumber];
    if (!s.controller) return;
    SDL_GameControllerRumbleTriggers(s.controller, left, right, 30000);
    LogLine("rumble triggers controller=%u left=%u right=%u", controllerNumber, left, right);
}

bool GamepadPump::QueueTestCommand(const std::string& line) {
    if (!testMode_) return false;
    std::lock_guard<std::mutex> l(testMu_);
    int id = -1, a = 0, b = 0;
    if (std::sscanf(line.c_str(), "gpvirt add %d", &id) == 1) {
        testCmds_.push_back({1, id, 0, 0});
        return true;
    }
    if (std::sscanf(line.c_str(), "gpvirt detach %d", &id) == 1) {
        testCmds_.push_back({2, id, 0, 0});
        return true;
    }
    if (std::sscanf(line.c_str(), "gpvirt button %d %d %d", &id, &a, &b) == 3) {
        testCmds_.push_back({3, id, a, b});
        return true;
    }
    if (std::sscanf(line.c_str(), "gpvirt axis %d %d %d", &id, &a, &b) == 3) {
        testCmds_.push_back({4, id, a, b});
        return true;
    }
    return false;
}

void GamepadPump::FlushTestCommands() {
    std::vector<TestCmd> cmds;
    {
        std::lock_guard<std::mutex> l(testMu_);
        cmds.swap(testCmds_);
    }
    for (const TestCmd& c : cmds) {
        switch (c.kind) {
        case 1: AddVirtualFromTest(c.id, c.a); break;
        case 2: DetachVirtualFromTest(c.id); break;
        case 3: {
            VirtDevice& v = virt_[c.id & 15];
            if (v.attached && v.joy && c.a >= 0 && c.a < SDL_CONTROLLER_BUTTON_MAX) {
                SDL_JoystickSetVirtualButton(v.joy, c.a, c.b ? 1 : 0);
                LogLine("virt button id=%d button=%d value=%d", c.id, c.a, c.b ? 1 : 0);
            }
            break;
        }
        case 4: {
            VirtDevice& v = virt_[c.id & 15];
            if (v.attached && v.joy && c.a >= 0 && c.a < SDL_CONTROLLER_AXIS_MAX) {
                SDL_JoystickSetVirtualAxis(v.joy, c.a, (Sint16)c.b);
                LogLine("virt axis id=%d axis=%d value=%d", c.id, c.a, c.b);
            }
            break;
        }
        default: break;
        }
    }
}

void GamepadPump::AddVirtualFromTest(int id, int variant) {
    if (id < 0 || id >= 16) return;
    VirtDevice& v = virt_[id];
    if (v.attached) {
        LogLine("virt add rejected id=%d already attached", id);
        return;
    }
    SDL_VirtualJoystickDesc desc;
    SDL_zero(desc);
    desc.version = SDL_VIRTUAL_JOYSTICK_DESC_VERSION;
    desc.type = SDL_JOYSTICK_TYPE_GAMECONTROLLER;
    desc.naxes = SDL_CONTROLLER_AXIS_MAX;
    desc.nbuttons = SDL_CONTROLLER_BUTTON_MAX;
    desc.nhats = 1;
    desc.vendor_id = (variant == 1) ? 0x054c : 0x045e;
    desc.product_id = (variant == 1) ? 0x09cc : 0x028e;
    desc.name = dbProductName_.empty() ? (variant == 1 ? "Sony PS4 Controller" : "Xbox 360 Controller")
                                       : dbProductName_.c_str();
    desc.axis_mask = (1u << SDL_CONTROLLER_AXIS_MAX) - 1u;
    desc.button_mask = (1u << SDL_CONTROLLER_BUTTON_MAX) - 1u;
    int idx = SDL_JoystickAttachVirtualEx(&desc);
    if (idx < 0) {
        LogLine("virt attach fail id=%d err=\"%s\"", id, SDL_GetError());
        return;
    }
    SDL_Joystick* j = SDL_JoystickOpen(idx);
    if (!j) {
        LogLine("virt open fail id=%d err=\"%s\"", id, SDL_GetError());
        SDL_JoystickDetachVirtual(idx);
        return;
    }
    v.id = id;
    v.joy = j;
    v.instance = SDL_JoystickInstanceID(j);
    v.attachIndex = idx;
    v.attached = true;
    LogLine("virt attached id=%d sdlIndex=%d instance=%lld model=%s (SML_GP_TEST virtual device)",
            id, idx, (long long)v.instance, desc.name);
}

void GamepadPump::DetachVirtualFromTest(int id) {
    if (id < 0 || id >= 16) return;
    VirtDevice& v = virt_[id];
    if (!v.attached) {
        LogLine("virt detach ignored id=%d not attached", id);
        return;
    }
    if (v.joy) {
        SDL_JoystickClose(v.joy);
        v.joy = nullptr;
    }
    SDL_JoystickDetachVirtual(v.attachIndex);
    v.attached = false;
    LogLine("virt detached id=%d", id);
}

GamepadPump* Active() {
    return reinterpret_cast<GamepadPump*>(g_active.load());
}

} // namespace

void GamepadSetConfig(bool multiController, bool swapFaceButtons,
                      bool backgroundGamepad, bool gamepadMouse) {
    g_wantMulti.store(multiController);
    g_wantSwap.store(swapFaceButtons);
    g_wantBg.store(backgroundGamepad);
    g_wantMouse.store(gamepadMouse);
}

bool GamepadStart(const std::atomic<bool>* paused, const std::atomic<bool>* watchOnly,
                  const std::atomic<bool>* connected, const std::atomic<bool>* quit,
                  const std::atomic<bool>* menuGate) {
    if (g_active.load()) return true;
    GamepadPump* p = new GamepadPump(paused, watchOnly, connected, quit, menuGate);
    if (!p->Start(nullptr)) {
        delete p;
        return false;
    }
    // Active() 在 Run 线程里设置；这里等待其生效，避免紧接的配置命令落到空指针。
    for (int i = 0; i < 200 && !g_active.load(); ++i) {
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    return true;
}

void GamepadStop() {
    GamepadPump* p = Active();
    if (!p) return;
    p->Stop();
    delete p;
    g_active.store(nullptr);
}

bool GamepadRunning() {
    GamepadPump* p = Active();
    return p && p->running();
}

std::vector<GamepadInfo> GamepadGetDevices() {
    GamepadPump* p = Active();
    if (!p) return {};
    return p->Snapshot();
}

void GamepadOnRumble(unsigned short controllerNumber, unsigned short lowFreqMotor,
                     unsigned short highFreqMotor) {
    if (GamepadPump* p = Active()) p->Rumble(controllerNumber, lowFreqMotor, highFreqMotor);
}
void GamepadOnRumbleTriggers(unsigned short controllerNumber, unsigned short leftTriggerMotor,
                             unsigned short rightTriggerMotor) {
    if (GamepadPump* p = Active()) p->RumbleTriggers(controllerNumber, leftTriggerMotor, rightTriggerMotor);
}
void GamepadOnSetMotionEventState(unsigned short controllerNumber, unsigned char motionType,
                                  unsigned short reportRateHz) {
    if (GamepadPump* p = Active()) p->SetMotionState(controllerNumber, motionType, reportRateHz);
}
void GamepadOnSetControllerLED(unsigned short controllerNumber, unsigned char r,
                               unsigned char g, unsigned char b) {
    if (GamepadPump* p = Active()) p->SetLED(controllerNumber, r, g, b);
}
void GamepadOnSetAdaptiveTriggers(unsigned short controllerNumber, unsigned char eventFlags,
                                  unsigned char typeLeft, unsigned char typeRight,
                                  unsigned char* left, unsigned char* right) {
    if (GamepadPump* p = Active()) p->SetAdaptiveTriggers(controllerNumber, eventFlags, typeLeft, typeRight, left, right);
}

bool GamepadTestCommand(const std::string& line) {
    GamepadPump* p = Active();
    if (!p) return false;
    return p->QueueTestCommand(line);
}

} // namespace sml