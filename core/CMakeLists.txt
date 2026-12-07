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

add_library(sml_core STATIC
    src/sml_log.cpp
    src/sml_gpu.cpp
    src/sml_renderer.cpp
    src/sml_decoder.cpp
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
    d3d11.lib
    dxgi.lib
    d3dcompiler.lib
    user32.lib
    gdi32.lib
)

add_executable(smplayer src/main.cpp)
target_link_libraries(smplayer PRIVATE sml_core)
if(MSVC)
    target_compile_options(smplayer PRIVATE /utf-8 /W3 /permissive-)
endif()

# Keep FFmpeg runtime DLLs next to the exe so it runs without touching PATH.
file(GLOB FFMPEG_DLLS "${FFMPEG_ROOT}/bin/*.dll")
if(FFMPEG_DLLS)
    add_custom_command(TARGET smplayer POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E copy_if_different ${FFMPEG_DLLS} $<TARGET_FILE_DIR:smplayer>
        COMMENT "Copying FFmpeg runtime DLLs next to smplayer.exe")
endif()
