// Minimal thread-safe logger. Writes to a file and optionally mirrors to the console.
// Log text is intentionally ASCII so it stays readable in a Windows console.
#pragma once

#include <string>

namespace sml {

bool LogOpen(const std::string& path, bool mirrorToConsole);
// No file, mirror-only: for callers that already redirected stdout to their own log (smcore).
bool LogOpenConsole();
void LogClose();
const std::string& LogPath();

void LogRaw(const char* level, const char* fmt, ...);
void LogFlush();

// Monotonic milliseconds since process start (QPC based, high resolution).
double NowMs();

// "0x80070057 (E_INVALIDARG)" style text for common HRESULTs.
std::string HrText(long hr);

#define LOGI(...) ::sml::LogRaw("I", __VA_ARGS__)
#define LOGW(...) ::sml::LogRaw("W", __VA_ARGS__)
#define LOGE(...) ::sml::LogRaw("E", __VA_ARGS__)

}  // namespace sml
