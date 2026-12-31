// 0.6-B2：手柄采集段（SDL_GameController）独立线程。
// 只做手柄采集/上报与主机震动等回传，不碰键鼠输入线程（sml_input.cpp）。
#pragma once

#include <atomic>
#include <string>
#include <vector>

namespace sml {

struct GamepadInfo {
    int slot = 0;            // 手柄槽位（多手柄模式 = 0-based 编号；单手柄模式恒为 0）
    int yp = 0;              // 主机侧控制器编号（= slot）
    std::string name;        // 来自 SDL 映射库/设备映射的型号名
    std::string guid;
    std::string mapping;
    unsigned short vid = 0;
    unsigned short pid = 0;
    unsigned char type = 0;
    unsigned short capabilities = 0;
    unsigned int supportedButtons = 0;
    int powerLevel = 0;
};

// 配置意图（主进程 stdin 可能早于手柄线程启动就到达，先存这里；线程读到的永远是当前值）
void GamepadSetConfig(bool multiController, bool swapFaceButtons,
                      bool backgroundGamepad, bool gamepadMouse);

// 启动/停止手柄线程。必须等音频先初始化完成后再调用 Start；Stop 只退出
// JOYSTICK/GAMECONTROLLER 子系统，不碰 SDL_INIT_AUDIO，也不调用 SDL_Quit()。
bool GamepadStart(const std::atomic<bool>* paused,
                  const std::atomic<bool>* watchOnly,
                  const std::atomic<bool>* connected,
                  const std::atomic<bool>* quit,
                  const std::atomic<bool>* menuGate = nullptr);
void GamepadStop();
bool GamepadRunning();

// 当前已识别手柄列表（线程安全，供状态/UI 查询）
std::vector<GamepadInfo> GamepadGetDevices();

// 主机回调转发（由 smcore_main.cpp 注册到 moonlight-common-c）
void GamepadOnRumble(unsigned short controllerNumber, unsigned short lowFreqMotor,
                     unsigned short highFreqMotor);
void GamepadOnRumbleTriggers(unsigned short controllerNumber, unsigned short leftTriggerMotor,
                             unsigned short rightTriggerMotor);
void GamepadOnSetMotionEventState(unsigned short controllerNumber, unsigned char motionType,
                                  unsigned short reportRateHz);
void GamepadOnSetControllerLED(unsigned short controllerNumber, unsigned char r,
                               unsigned char g, unsigned char b);
void GamepadOnSetAdaptiveTriggers(unsigned short controllerNumber, unsigned char eventFlags,
                                  unsigned char typeLeft, unsigned char typeRight,
                                  unsigned char* left, unsigned char* right);

// 仅 SML_GP_TEST=1 时有效的虚拟手柄测试通道（用于链路取证，不是产品功能）。
// 返回 true 表示命令已被识别并排队；无效/未开启时打印拒绝日志。
bool GamepadTestCommand(const std::string& line);

} // namespace sml