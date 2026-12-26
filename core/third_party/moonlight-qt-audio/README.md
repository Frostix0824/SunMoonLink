# moonlight-qt 官方音频渲染器（smcore 音频官方化用）

来源：moonlight-qt（https://github.com/moonlight-stream/moonlight-qt），
commit 3311ef3b425c402994c8332787a3fbc399ad0ae4，GPLv3。

本目录只搬入 smcore 需要的音频渲染器源码，保持上游原文，唯一改动是在文件首尾加
`namespace sml_official { ... }`（避免与 smcore 全局符号冲突）：

- `renderer.h`       ← `app/streaming/audio/renderers/renderer.h`
- `sdlaud.cpp`       ← `app/streaming/audio/renderers/sdlaud.cpp`
- `sdl.h`            ← `app/streaming/audio/renderers/sdl.h`
- `SDL_compat.h`     ← `app/SDL_compat.h`（原样）
- `compat/QtGlobal`  ← 上游 `renderer.h` 引用 `<QtGlobal>` 所需的最小兼容头（`Q_UNUSED` / `Q_UNREACHABLE`）

缓冲大小、30 ms 丢帧阈值、50 ms 排队判定等逻辑一字未动，与上游逐行 diff 见
`docs/0.4-B-音频官方化.md`。

驱动代码（`core/src/sml_audio_official.cpp`）对应上游 `app/streaming/audio/audio.cpp`
的 `arInit` / `arDecodeAndPlaySample` / `initializeAudioRenderer`，解码换成 libopus
原生 multistream（`opus_multistream_decode_float`，NULL 数据做 PLC）。