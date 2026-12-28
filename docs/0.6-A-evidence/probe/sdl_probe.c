/* 0.6-A evidence probe: SDL_GameController runtime/API availability with the
 * exact SDL2.lib/SDL2.dll/SDL3.dll stack that core/CMakeLists.txt links.
 * Read-only probe: does not touch product code, config, or the running client.
 * Build (MSVC x64):
 *   cl /nologo /W3 /I C:\dev\moonlight-qt-deps\include\x64\SDL2 sdl_probe.c ^
 *      /Fe:sdl_probe.exe /link /LIBPATH:C:\dev\moonlight-qt-deps\lib\x64 SDL2.lib
 * Run with C:\dev\moonlight-qt-deps\lib\x64 (SDL2.dll + SDL3.dll) on PATH.
 */
#define SDL_MAIN_HANDLED
#include <SDL.h>
#include <stdio.h>

static void mark(const char* name, const void* p) {
    printf("[sym] %-46s %s\n", name, p ? "PRESENT" : "MISSING");
}

int main(int argc, char** argv) {
    (void)argc; (void)argv;
    SDL_version linked;
    SDL_GetVersion(&linked);
    printf("[ver] compiled_against=%d.%d.%d  linked_runtime=%d.%d.%d  revision=%s\n",
           SDL_MAJOR_VERSION, SDL_MINOR_VERSION, SDL_PATCHLEVEL,
           linked.major, linked.minor, linked.patch,
           SDL_GetRevision() ? SDL_GetRevision() : "(null)");
    printf("[hint] SDL3_VERSION=%s  SDL_JOYSTICK_HIDAPI=%s  VIDEO_DRIVER=%s\n",
           SDL_GetHint("SDL3_VERSION") ? SDL_GetHint("SDL3_VERSION") : "(null)",
           SDL_GetHint("SDL_JOYSTICK_HIDAPI") ? SDL_GetHint("SDL_JOYSTICK_HIDAPI") : "(null)",
           SDL_GetHint("SDL_VIDEODRIVER") ? SDL_GetHint("SDL_VIDEODRIVER") : "(null)");

    /* 1) Every gamepad-related symbol the 0.6-B2 work would call must be exported by SDL2.lib */
    mark("SDL_GameControllerAddMapping", (const void*)SDL_GameControllerAddMapping);
    mark("SDL_GameControllerAddMappingsFromRW", (const void*)SDL_GameControllerAddMappingsFromRW);
    mark("SDL_GameControllerMapping", (const void*)SDL_GameControllerMapping);
    mark("SDL_GameControllerMappingForGUID", (const void*)SDL_GameControllerMappingForGUID);
    mark("SDL_GameControllerOpen", (const void*)SDL_GameControllerOpen);
    mark("SDL_GameControllerClose", (const void*)SDL_GameControllerClose);
    mark("SDL_GameControllerNameForIndex", (const void*)SDL_GameControllerNameForIndex);
    mark("SDL_GameControllerGetJoystick", (const void*)SDL_GameControllerGetJoystick);
    mark("SDL_GameControllerGetAttached", (const void*)SDL_GameControllerGetAttached);
    mark("SDL_GameControllerGetVendor", (const void*)SDL_GameControllerGetVendor);
    mark("SDL_GameControllerGetProduct", (const void*)SDL_GameControllerGetProduct);
    mark("SDL_GameControllerGetType", (const void*)SDL_GameControllerGetType);
    mark("SDL_GameControllerHasRumble", (const void*)SDL_GameControllerHasRumble);
    mark("SDL_GameControllerRumble", (const void*)SDL_GameControllerRumble);
    mark("SDL_GameControllerHasRumbleTriggers", (const void*)SDL_GameControllerHasRumbleTriggers);
    mark("SDL_GameControllerRumbleTriggers", (const void*)SDL_GameControllerRumbleTriggers);
    mark("SDL_GameControllerHasLED", (const void*)SDL_GameControllerHasLED);
    mark("SDL_GameControllerSetLED", (const void*)SDL_GameControllerSetLED);
    mark("SDL_GameControllerHasSensor", (const void*)SDL_GameControllerHasSensor);
    mark("SDL_GameControllerSetSensorEnabled", (const void*)SDL_GameControllerSetSensorEnabled);
    mark("SDL_GameControllerGetSensorData", (const void*)SDL_GameControllerGetSensorData);
    mark("SDL_GameControllerGetNumTouchpads", (const void*)SDL_GameControllerGetNumTouchpads);
    mark("SDL_GameControllerGetNumTouchpadFingers", (const void*)SDL_GameControllerGetNumTouchpadFingers);
    mark("SDL_GameControllerGetTouchpadFinger", (const void*)SDL_GameControllerGetTouchpadFinger);
    mark("SDL_GameControllerHasButton", (const void*)SDL_GameControllerHasButton);
    mark("SDL_GameControllerGetButton", (const void*)SDL_GameControllerGetButton);
    mark("SDL_GameControllerGetAxis", (const void*)SDL_GameControllerGetAxis);
    mark("SDL_GameControllerGetPlayerIndex", (const void*)SDL_GameControllerGetPlayerIndex);
    mark("SDL_GameControllerSetPlayerIndex", (const void*)SDL_GameControllerSetPlayerIndex);
    mark("SDL_GameControllerSendEffect", (const void*)SDL_GameControllerSendEffect);
    mark("SDL_GameControllerFromInstanceID", (const void*)SDL_GameControllerFromInstanceID);
    mark("SDL_JoystickCurrentPowerLevel", (const void*)SDL_JoystickCurrentPowerLevel);
    mark("SDL_JoystickGetDeviceGUID", (const void*)SDL_JoystickGetDeviceGUID);
    mark("SDL_JoystickAttachVirtual", (const void*)SDL_JoystickAttachVirtual);
    mark("SDL_JoystickDetachVirtual", (const void*)SDL_JoystickDetachVirtual);
    mark("SDL_JoystickSetVirtualAxis", (const void*)SDL_JoystickSetVirtualAxis);
    mark("SDL_JoystickSetVirtualButton", (const void*)SDL_JoystickSetVirtualButton);

    /* 2) Coexistence at subsystem level: AUDIO first (what sml_audio_official does), then GAMECONTROLLER */
    printf("[init] initial WasInit=0x%08x\n", SDL_WasInit(0));
    if (SDL_InitSubSystem(SDL_INIT_AUDIO) != 0) {
        printf("[init] SDL_InitSubSystem(AUDIO) FAILED: %s\n", SDL_GetError());
    } else {
        printf("[init] after AUDIO WasInit=0x%08x (AUDIO=%s)\n", SDL_WasInit(0),
               (SDL_WasInit(SDL_INIT_AUDIO) & SDL_INIT_AUDIO) ? "on" : "off");
    }
    if (SDL_InitSubSystem(SDL_INIT_GAMECONTROLLER) != 0) {
        printf("[init] SDL_InitSubSystem(GAMECONTROLLER) FAILED: %s\n", SDL_GetError());
    } else {
        printf("[init] after GAMECONTROLLER WasInit=0x%08x (AUDIO=%s GAMECONTROLLER=%s JOYSTICK=%s EVENTS=%s)\n",
               SDL_WasInit(0),
               (SDL_WasInit(SDL_INIT_AUDIO) & SDL_INIT_AUDIO) ? "on" : "off",
               (SDL_WasInit(SDL_INIT_GAMECONTROLLER) & SDL_INIT_GAMECONTROLLER) ? "on" : "off",
               (SDL_WasInit(SDL_INIT_JOYSTICK) & SDL_INIT_JOYSTICK) ? "on" : "off",
               (SDL_WasInit(SDL_INIT_EVENTS) & SDL_INIT_EVENTS) ? "on" : "off");
    }
    printf("[audio] drivers=%d default_out=%s\n", SDL_GetNumAudioDrivers(),
           SDL_GetCurrentAudioDriver() ? SDL_GetCurrentAudioDriver() : "(none)");
    SDL_AudioSpec want, have;
    SDL_zero(want);
    want.freq = 48000; want.format = AUDIO_S16SYS; want.channels = 2; want.samples = 1024;
    SDL_AudioDeviceID dev = SDL_OpenAudioDevice(NULL, 0, &want, &have, 0);
    if (dev == 0) printf("[audio] OpenAudioDevice FAILED: %s\n", SDL_GetError());
    else { printf("[audio] OpenAudioDevice OK freq=%d fmt=0x%x ch=%d samples=%d (stays paused, closed immediately)\n", have.freq, have.format, have.channels, have.samples); SDL_CloseAudioDevice(dev); }

    /* 3) Physical controllers visible right now */
    int n = SDL_NumJoysticks();
    printf("[pad] NumJoysticks=%d\n", n);
    for (int i = 0; i < n; i++) {
        SDL_JoystickGUID g = SDL_JoystickGetDeviceGUID(i);
        char guid[64]; SDL_JoystickGetGUIDString(g, guid, sizeof(guid));
        int isgc = SDL_IsGameController(i);
        printf("[pad] #%d name=%s guid=%s isGameController=%d\n", i, SDL_JoystickNameForIndex(i), guid, isgc);
        if (isgc) {
            SDL_GameController* gc = SDL_GameControllerOpen(i);
            if (gc) {
                SDL_Joystick* j = SDL_GameControllerGetJoystick(gc);
                printf("[pad]   opened: attached=%d vendor=0x%04x product=0x%04x type=%d power=%d\n",
                       SDL_GameControllerGetAttached(gc), SDL_GameControllerGetVendor(gc),
                       SDL_GameControllerGetProduct(gc), SDL_GameControllerGetType(gc),
                       SDL_JoystickCurrentPowerLevel(j));
                printf("[pad]   caps: rumble=%d rumble_triggers=%d led=%d accel=%d gyro=%d touchpads=%d mapping=%s\n",
                       SDL_GameControllerHasRumble(gc), SDL_GameControllerHasRumbleTriggers(gc),
                       SDL_GameControllerHasLED(gc), SDL_GameControllerHasSensor(gc, SDL_SENSOR_ACCEL),
                       SDL_GameControllerHasSensor(gc, SDL_SENSOR_GYRO),
                       SDL_GameControllerGetNumTouchpads(gc),
                       SDL_GameControllerMapping(gc) ? "yes" : "no");
                SDL_GameControllerClose(gc);
            } else printf("[pad]   open FAILED: %s\n", SDL_GetError());
        }
    }

    /* 4) Virtual controller: proves open/mapping/events/rumble paths work in this runtime
     *    even when no physical gamepad is attached to the test host. */
    int v = SDL_JoystickAttachVirtual(SDL_JOYSTICK_TYPE_GAMECONTROLLER, 6, 16, 1);
    printf("[virt] AttachVirtual -> index=%d err=%s\n", v, v < 0 ? SDL_GetError() : "-");
    if (v >= 0) {
        SDL_GameController* vg = SDL_GameControllerOpen(v);
        printf("[virt] isGC=%d open=%s\n", SDL_IsGameController(v), vg ? "ok" : SDL_GetError());
        if (vg) {
            printf("[virt] mapping=%s\n", SDL_GameControllerMapping(vg) ? SDL_GameControllerMapping(vg) : "(null)");
            printf("[virt] caps: rumble=%d rumble_triggers=%d led=%d accel=%d gyro=%d touchpads=%d\n",
                   SDL_GameControllerHasRumble(vg), SDL_GameControllerHasRumbleTriggers(vg),
                   SDL_GameControllerHasLED(vg), SDL_GameControllerHasSensor(vg, SDL_SENSOR_ACCEL),
                   SDL_GameControllerHasSensor(vg, SDL_SENSOR_GYRO),
                   SDL_GameControllerGetNumTouchpads(vg));
            SDL_JoystickSetVirtualAxis(SDL_GameControllerGetJoystick(vg), SDL_CONTROLLER_AXIS_LEFTX, 16000);
            SDL_JoystickSetVirtualButton(SDL_GameControllerGetJoystick(vg), SDL_CONTROLLER_BUTTON_A, 1);
            int evcount = 0, axiscount = 0, btncount = 0, addcount = 0;
            SDL_Event e;
            SDL_PumpEvents();
            while (SDL_PollEvent(&e)) {
                evcount++;
                if (e.type == SDL_CONTROLLERAXISMOTION) axiscount++;
                if (e.type == SDL_CONTROLLERBUTTONDOWN || e.type == SDL_CONTROLLERBUTTONUP) btncount++;
                if (e.type == SDL_CONTROLLERDEVICEADDED) addcount++;
            }
            printf("[virt] events after PumpEvents+PollEvent: total=%d axis=%d button=%d deviceadded=%d  axis_value(LEFTX)=%d button(A)=%d\n",
                   evcount, axiscount, btncount, addcount,
                   SDL_GameControllerGetAxis(vg, SDL_CONTROLLER_AXIS_LEFTX),
                   SDL_GameControllerGetButton(vg, SDL_CONTROLLER_BUTTON_A));
            SDL_GameControllerClose(vg);
        }
        SDL_JoystickDetachVirtual(v);
    }

    SDL_QuitSubSystem(SDL_INIT_GAMECONTROLLER);
    SDL_QuitSubSystem(SDL_INIT_AUDIO);
    printf("[done] WasInit=0x%08x\n", SDL_WasInit(0));
    return 0;
}

