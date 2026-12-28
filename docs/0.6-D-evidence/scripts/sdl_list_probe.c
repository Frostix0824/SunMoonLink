/* 0.6-D 实体手柄补验：只读 SDL 枚举探针（不附加虚拟手柄、不写任何状态）
 * 与 core 同一套 SDL2.lib/SDL2.dll/SDL3.dll（sdl2-compat 2.32.75 -> SDL3）
 * 列出 SDL_NumJoysticks() 的每个索引：名称、GUID、VID/PID、是否 game controller、能力位。
 * 用法：C:\dev\moonlight-qt-deps\lib\x64 下带 SDL2.dll/SDL3.dll 运行
 */
#define SDL_MAIN_HANDLED
#include <SDL.h>
#include <stdio.h>

int main(void) {
    SDL_SetHint(SDL_HINT_JOYSTICK_ALLOW_BACKGROUND_EVENTS, "1");
    SDL_version linked;
    SDL_GetVersion(&linked);
    printf("SDL compiled=%d.%d.%d linked=%d.%d.%d revision=%s\n",
           SDL_MAJOR_VERSION, SDL_MINOR_VERSION, SDL_PATCHLEVEL,
           linked.major, linked.minor, linked.patch,
           SDL_GetRevision() ? SDL_GetRevision() : "(null)");
    if (SDL_InitSubSystem(SDL_INIT_GAMECONTROLLER) != 0) {
        printf("SDL_InitSubSystem(GAMECONTROLLER) FAILED: %s\n", SDL_GetError());
        return 1;
    }
    int n = SDL_NumJoysticks();
    printf("NumJoysticks=%d\n", n);
    for (int i = 0; i < n; i++) {
        SDL_JoystickGUID g = SDL_JoystickGetDeviceGUID(i);
        char guid[64]; SDL_JoystickGetGUIDString(g, guid, sizeof(guid));
        const char* jname = SDL_JoystickNameForIndex(i);
        int isgc = SDL_IsGameController(i);
        Uint16 vid = SDL_JoystickGetDeviceVendor(i);
        Uint16 pid = SDL_JoystickGetDeviceProduct(i);
        printf("#%d joystick=\"%s\" guid=%s vid=0x%04x pid=0x%04x isGameController=%d",
               i, jname ? jname : "<null>", guid, vid, pid, isgc);
        if (isgc) {
            const char* gname = SDL_GameControllerNameForIndex(i);
            SDL_GameController* gc = SDL_GameControllerOpen(i);
            if (gc) {
                SDL_Joystick* j = SDL_GameControllerGetJoystick(gc);
                printf(" gcName=\"%s\" type=%d rumble=%d rumbleTriggers=%d led=%d accel=%d gyro=%d touchpads=%d power=%d",
                       gname ? gname : "<null>",
                       (int)SDL_GameControllerGetType(gc),
                       SDL_GameControllerHasRumble(gc),
                       SDL_GameControllerHasRumbleTriggers(gc),
                       SDL_GameControllerHasLED(gc),
                       SDL_GameControllerHasSensor(gc, SDL_SENSOR_ACCEL),
                       SDL_GameControllerHasSensor(gc, SDL_SENSOR_GYRO),
                       SDL_GameControllerGetNumTouchpads(gc),
                       (int)SDL_JoystickCurrentPowerLevel(j));
                SDL_GameControllerClose(gc);
            } else {
                printf(" open FAILED: %s", SDL_GetError());
            }
        }
        printf("\n");
    }
    SDL_QuitSubSystem(SDL_INIT_GAMECONTROLLER);
    return 0;
}