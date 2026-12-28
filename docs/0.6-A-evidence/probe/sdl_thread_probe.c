/* 0.6-A evidence probe B: can sdl2-compat (SDL2 2.32.75 -> SDL3 3.4.21) initialise the
 * audio subsystem on one worker thread (moonlight-common-c audio thread, as smcore does)
 * and the gamecontroller subsystem on the process main thread OR on another worker thread
 * (InputPump::Run-like), and still pump controller events there?
 * Usage: sdl_thread_probe main|worker
 */
#define SDL_MAIN_HANDLED
#include <SDL.h>
#include <process.h>
#include <stdio.h>
#include <windows.h>

static volatile LONG g_audioRc = -999;
static SDL_AudioDeviceID g_dev = 0;

static unsigned __stdcall audio_thread(void* p) {
    (void)p;
    int rc = SDL_InitSubSystem(SDL_INIT_AUDIO);
    if (rc == 0) {
        SDL_AudioSpec want, have; SDL_zero(want);
        want.freq = 48000; want.format = AUDIO_S16SYS; want.channels = 2; want.samples = 1024;
        g_dev = SDL_OpenAudioDevice(NULL, 0, &want, &have, 0);
    }
    InterlockedExchange(&g_audioRc, rc);
    Sleep(2500);
    if (g_dev) SDL_CloseAudioDevice(g_dev);
    SDL_QuitSubSystem(SDL_INIT_AUDIO);
    return 0;
}

static int gamepad_work(const char* where) {
    int rc = SDL_InitSubSystem(SDL_INIT_GAMECONTROLLER);
    printf("[%s] InitSubSystem(GAMECONTROLLER) rc=%d err=%s\n", where, rc, rc ? SDL_GetError() : "-");
    if (rc != 0) return rc;
    int v = SDL_JoystickAttachVirtual(SDL_JOYSTICK_TYPE_GAMECONTROLLER, 6, 16, 1);
    printf("[%s] AttachVirtual=%d err=%s\n", where, v, v < 0 ? SDL_GetError() : "-");
    if (v >= 0) {
        SDL_GameController* g = SDL_GameControllerOpen(v);
        printf("[%s] Open=%s\n", where, g ? "ok" : SDL_GetError());
        if (g) {
            SDL_JoystickSetVirtualButton(SDL_GameControllerGetJoystick(g), SDL_CONTROLLER_BUTTON_A, 1);
            SDL_Event e; int got = 0, btn = 0;
            SDL_PumpEvents();
            while (SDL_PollEvent(&e)) { got++; if (e.type == SDL_CONTROLLERBUTTONDOWN) btn++; }
            printf("[%s] PollEvent total=%d controllerbuttondown=%d buttonA=%d err=%s\n", where, got, btn,
                   SDL_GameControllerGetButton(g, SDL_CONTROLLER_BUTTON_A), SDL_GetError());
            SDL_GameControllerClose(g);
        }
        SDL_JoystickDetachVirtual(v);
    }
    Sleep(400);
    SDL_QuitSubSystem(SDL_INIT_GAMECONTROLLER);
    return 0;
}

static unsigned __stdcall gamepad_thread(void* p) {
    (void)p;
    gamepad_work("gamepad-worker");
    return 0;
}

int main(int argc, char** argv) {
    const char* mode = argc > 1 ? argv[1] : "main";
    HANDLE ha = (HANDLE)_beginthreadex(NULL, 0, audio_thread, NULL, 0, NULL);
    while (InterlockedCompareExchange(&g_audioRc, -999, -999) == -999) Sleep(10);
    printf("[audio-thread] InitSubSystem(AUDIO) rc=%ld err=%s dev=%u\n", g_audioRc,
           g_audioRc ? SDL_GetError() : "-", (unsigned)g_dev);
    if (mode[0] == 'w') {
        HANDLE hg = (HANDLE)_beginthreadex(NULL, 0, gamepad_thread, NULL, 0, NULL);
        WaitForSingleObject(hg, 8000);
        CloseHandle(hg);
    } else {
        gamepad_work("gamepad-main");
    }
    WaitForSingleObject(ha, 8000);
    CloseHandle(ha);
    printf("[done] WasInit=0x%08x\n", SDL_WasInit(0));
    return 0;
}