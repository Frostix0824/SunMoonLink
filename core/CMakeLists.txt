cmake_minimum_required(VERSION 3.21)
project(SunMoonLinkCore LANGUAGES CXX)

# T04: native video path (H.264 Annex-B -> D3D11VA hardware decode -> D3D11 flip-model present)
# No Electron, no network, no Moonlight. Must build and run standalone.

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE AND NOT CMAKE_CONFIGURATION_TYPES)
    set(CMAKE_BUILD_TYPE Release CACHE STRING "" FORCE)
endif()

set(FFMPEG_ROOT "C:/dev/ffmpeg" CACHE PATH "FFmpeg (shared, GPL) root directory")
# 0.4-B: SDL2 + libopus x64 prebuilt deps (moonlight-qt-deps v22 layout: include/x64/SDL2, include/opus.h,
# lib/x64/{SDL2.lib,SDL2.dll,opus.lib,opus.dll}). Only smcore links these; Electron never does.
set(SDL2_OPUS_DEPS_ROOT "C:/dev/moonlight-qt-deps" CACHE PATH "SDL2 + libopus x64 root (moonlight-qt-deps v22)")

# --- T05: protocol layer (moonlight-common-c + mbedTLS, both vendored as git submodules) ---
# Everything here is STATIC on purpose: smcore.exe must be self-contained. If BUILD_SHARED_LIBS
# leaks in as ON, moonlight-common-c builds a .dll and the whole point is lost.
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)

# mbedTLS 3.6.x LTS, library only. moonlight-common-c talks to it through the PSA API.
set(ENABLE_TESTING OFF CACHE BOOL "" FORCE)
set(ENABLE_PROGRAMS OFF CACHE BOOL "" FORCE)
set(USE_SHARED_MBEDTLS_LIBRARY OFF CACHE BOOL "" FORCE)
set(USE_STATIC_MBEDTLS_LIBRARY ON CACHE BOOL "" FORCE)
set(MBEDTLS_FATAL_WARNINGS OFF CACHE BOOL "" FORCE)
add_subdirectory(third_party/mbedtls EXCLUDE_FROM_ALL)

set(USE_MBEDTLS ON CACHE BOOL "" FORCE)
add_subdirectory(third_party/moonlight-common-c EXCLUDE_FROM_ALL)
# Upstream builds with /W3 /WX (C89 sources, warning-as-error). We never patch vendored code:
# MSVC honours the *last* warning flag on the command line, so /WX- turns the error back off.
if(MSVC)
    target_compile_options(moonlight-common-c PRIVATE /WX-)
    if(TARGET enet)
        target_compile_options(enet PRIVATE /WX-)
    endif()
endif()

add_library(sml_core STATIC
    src/sml_log.cpp
    src/sml_gpu.cpp
    src/sml_renderer.cpp
    src/sml_decoder.cpp
    src/sml_embed.cpp
    src/sml_player.cpp
)

target_include_directories(sml_core PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/src
    ${FFMPEG_ROOT}/include
)

target_compile_definitions(sml_core PUBLIC
    UNICODE
    _UNICODE
    WIN32_LEAN_AND_MEAN
    NOMINMAX
    _CRT_SECURE_NO_WARNINGS
    __STDC_CONSTANT_MACROS
)

if(MSVC)
    target_compile_options(sml_core PRIVATE /utf-8 /W3 /permissive- /MP)
endif()

target_link_libraries(sml_core PUBLIC
    ${FFMPEG_ROOT}/lib/avcodec.lib
    ${FFMPEG_ROOT}/lib/avformat.lib
    ${FFMPEG_ROOT}/lib/avutil.lib
    ${FFMPEG_ROOT}/lib/swresample.lib
    ${FFMPEG_ROOT}/lib/swscale.lib
    d3d11.lib
    dxgi.lib
    d3dcompiler.lib
    user32.lib
    gdi32.lib
)

# Standalone-window demo (smplayer) removed in T05-C: the picture is only ever mounted into a
# host window now, so a second presentation path would just rot.

# T05-A: link check binary for the protocol layer. Deliberately does NOT link sml_core yet,
# so its import table must contain nothing but Windows DLLs (no crypto / moonlight DLLs).
add_executable(smcore
    src/smcore_main.cpp
    src/smcore_crypto.cpp
    src/smcore_http.cpp
    src/sml_input.cpp
    # 0.6-B2：SDL_GameController 手柄采集段（独立线程；先初始化音频再接管手柄）
    src/sml_gamepad.cpp
    # 0.3-06 音频通路：WASAPI 共享模式 + FFmpeg Opus 解码，只挂在 smcore 上，不进 sml_core。
    src/sml_audio.cpp
    # 0.4-B：官方音频实现（moonlight-qt SdlAudioRenderer 原样搬入 + libopus 原生 multistream）+ 实现分发。
    src/sml_audio_official.cpp
    src/sml_audio_dispatch.cpp
    # 0.4-C：本进程音频会话音量（ISimpleAudioVolume）
    src/sml_audio_session.cpp
    third_party/moonlight-qt-audio/sdlaud.cpp
)
target_link_libraries(smcore PRIVATE moonlight-common-c mbedtls mbedx509 ws2_32)
# 0.4-B：SDL2/libopus 只链给 smcore（Electron 侧不依赖）；SDL2.dll/opus.dll 随 smcore.exe 同目录进安装包。
target_compile_definitions(smcore PRIVATE SDL_MAIN_HANDLED)
target_include_directories(smcore PRIVATE
    ${SDL2_OPUS_DEPS_ROOT}/include/x64/SDL2
    ${SDL2_OPUS_DEPS_ROOT}/include
    ${CMAKE_CURRENT_SOURCE_DIR}/third_party/moonlight-qt-audio
    ${CMAKE_CURRENT_SOURCE_DIR}/third_party/moonlight-qt-audio/compat
)
target_link_libraries(smcore PRIVATE
    ${SDL2_OPUS_DEPS_ROOT}/lib/x64/SDL2.lib
    ${SDL2_OPUS_DEPS_ROOT}/lib/x64/opus.lib
)
# Phase C: smcore now decodes and presents, so it links the T04 graph modules.
# 0.3-06：音频走 WASAPI（IAudioClient），需要 ole32（COM）。共享模式，不独占声卡。
target_link_libraries(smcore PRIVATE sml_core dwmapi.lib ole32.lib)
# smcore talks to mbedTLS directly (cert generation + TLS client), so it needs the headers.
target_include_directories(smcore PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/third_party/mbedtls/include)
if(MSVC)
    target_compile_options(smcore PRIVATE /utf-8 /W3 /permissive-)
endif()

# 0.3-06u 私有诊断构建（2026-12-19 裁定）：取证开关（丢包注入 / sync 写盘）只在带这个宏的
# Release 私有构建里存在，发布包不带该宏 → 相关代码编译期剔除。
# 不使用 NDEBUG 判定，理由：取证不能跑 Debug（调度开销会污染音频时序，06o 教训），
# 但也不能让发布包带着注入能力上路。
#   cmake -DSML_PRIVATE_DIAG=ON ...   → 私有诊断构建（build=%s 打 release-private / private=on）
#   不带该宏                          → 发布构建（注入与 sync 被剔除，请求时打拒绝行）
option(SML_PRIVATE_DIAG "私有诊断构建：允许丢包注入/同步写盘等取证开关（不可发布，编译期剔除）" OFF)
if(SML_PRIVATE_DIAG)
    target_compile_definitions(smcore PRIVATE SML_PRIVATE_DIAG=1)
    message(STATUS "SML_PRIVATE_DIAG=ON: 私有诊断构建（含取证开关，禁止发布）")
else()
    message(STATUS "SML_PRIVATE_DIAG=OFF: 发布构建（取证开关编译期剔除）")
endif()

# DEV-ONLY (仅开发用): T04 phase-B file-playback harness. It mounts into a host window via the
# same sml::EmbedHost as smcore, and is NOT part of the installer, so it is not a second
# presentation path — the app only ever spawns smcore.exe.
add_executable(smlrender src/smlrender_main.cpp)
target_link_libraries(smlrender PRIVATE sml_core dwmapi.lib)
if(MSVC)
    target_compile_options(smlrender PRIVATE /utf-8 /W3 /permissive-)
endif()

# Phase B self-check tool: what is really on the composited desktop (desktop duplication,
# because GDI screen capture returns black for flip-model / overlay surfaces).
add_executable(dumpscreen tools/dumpscreen.cpp)
target_compile_definitions(dumpscreen PRIVATE UNICODE _UNICODE WIN32_LEAN_AND_MEAN NOMINMAX)
target_include_directories(dumpscreen PRIVATE ${FFMPEG_ROOT}/include)
target_link_libraries(dumpscreen PRIVATE d3d11.lib dxgi.lib user32.lib)
if(MSVC)
    target_compile_options(dumpscreen PRIVATE /utf-8 /W3 /permissive-)
endif()

# DPI-aware window mover for the follow tests (PowerShell would virtualize the coordinates).
add_executable(winmove tools/winmove.cpp)
target_compile_definitions(winmove PRIVATE UNICODE _UNICODE WIN32_LEAN_AND_MEAN NOMINMAX)
target_link_libraries(winmove PRIVATE user32.lib)

# Keep FFmpeg runtime DLLs next to the exe so it runs without touching PATH.
file(GLOB FFMPEG_DLLS "${FFMPEG_ROOT}/bin/*.dll")
if(FFMPEG_DLLS)
    add_custom_command(TARGET smlrender POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E copy_if_different ${FFMPEG_DLLS} $<TARGET_FILE_DIR:smlrender>
        COMMENT "Copying FFmpeg runtime DLLs next to smlrender.exe")
    add_custom_command(TARGET smcore POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E copy_if_different ${FFMPEG_DLLS} $<TARGET_FILE_DIR:smcore>
        COMMENT "Copying FFmpeg runtime DLLs next to smcore.exe")
endif()

# 0.4-B：SDL2.dll / opus.dll 与 smcore.exe 同目录（安装包 extraResources 的 *.dll 规则会一起带走）。
# SDL2.dll in moonlight-qt-deps v22 is sdl2-compat 2.32.75, which forwards to SDL3.dll,
# so the runtime trio next to smcore.exe is SDL2.dll + SDL3.dll + opus.dll.
set(SDL2_OPUS_RUNTIME_DLLS
    "${SDL2_OPUS_DEPS_ROOT}/lib/x64/SDL2.dll"
    "${SDL2_OPUS_DEPS_ROOT}/lib/x64/SDL3.dll"
    "${SDL2_OPUS_DEPS_ROOT}/lib/x64/opus.dll")
add_custom_command(TARGET smcore POST_BUILD
    COMMAND ${CMAKE_COMMAND} -E copy_if_different ${SDL2_OPUS_RUNTIME_DLLS} $<TARGET_FILE_DIR:smcore>
    COMMAND ${CMAKE_COMMAND} -E make_directory $<TARGET_FILE_DIR:smcore>/SDL_GameControllerDB
    COMMAND ${CMAKE_COMMAND} -E copy_if_different
            ${CMAKE_CURRENT_SOURCE_DIR}/resources/SDL_GameControllerDB/gamecontrollerdb.txt
            $<TARGET_FILE_DIR:smcore>/SDL_GameControllerDB/gamecontrollerdb.txt
    COMMENT "Copying SDL2.dll, opus.dll and SDL_GameControllerDB next to smcore.exe")


# 0.3-06m：修剪/插段决策离线单测（纯函数 + 接缝连续性）。
# 不连真机、不造假饥饿开关；产品二进制里没有这个入口。
add_executable(sml_policy_test tests/trim_policy_test.cpp)
target_include_directories(sml_policy_test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/src)
if(MSVC)
    target_compile_options(sml_policy_test PRIVATE /utf-8 /W3 /permissive-)
endif()

# 0.13-1：系统键捕获纯函数 DecideSysKeysCapture 穷举自检（纯头文件，不连 Windows / 全局状态）。
add_executable(sml_syskeys_test tests/syskeys_policy_test.cpp)
target_include_directories(sml_syskeys_test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/src)
if(MSVC)
    target_compile_options(sml_syskeys_test PRIVATE /utf-8 /W3 /permissive-)
endif()
