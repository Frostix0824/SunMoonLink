#include "sml_log.h"

#include <cstdarg>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <windows.h>

namespace sml {

namespace {

std::mutex g_mu;
FILE* g_file = nullptr;
bool g_console = false;
std::string g_path;
LARGE_INTEGER g_qpcFreq{};
LARGE_INTEGER g_qpcStart{};

void EnsureClock() {
    static bool init = false;
    if (!init) {
        QueryPerformanceFrequency(&g_qpcFreq);
        QueryPerformanceCounter(&g_qpcStart);
        init = true;
    }
}

}  // namespace

double NowMs() {
    EnsureClock();
    LARGE_INTEGER now{};
    QueryPerformanceCounter(&now);
    return (double)(now.QuadPart - g_qpcStart.QuadPart) * 1000.0 / (double)g_qpcFreq.QuadPart;
}

std::string HrText(long hr) {
    char buf[128];
    switch ((unsigned long)hr) {
        case 0x00000000UL: return "S_OK";
        case 0x087A0001UL: return "0x087A0001 (DXGI_STATUS_OCCLUDED)";
        case 0x80070057UL: return "0x80070057 (E_INVALIDARG)";
        case 0x8007000EUL: return "0x8007000E (E_OUTOFMEMORY)";
        case 0x80004005UL: return "0x80004005 (E_FAIL)";
        case 0x80070005UL: return "0x80070005 (E_ACCESSDENIED)";
        case 0x8000000AUL: return "0x8000000A (E_PENDING)";
        case 0x887A0001UL: return "0x887A0001 (DXGI_ERROR_INVALID_CALL)";
        case 0x887A0002UL: return "0x887A0002 (DXGI_ERROR_NOT_FOUND)";
        case 0x887A0004UL: return "0x887A0004 (DXGI_ERROR_UNSUPPORTED)";
        case 0x887A0005UL: return "0x887A0005 (DXGI_ERROR_DEVICE_REMOVED)";
        case 0x887A0006UL: return "0x887A0006 (DXGI_ERROR_DEVICE_HUNG)";
        case 0x887A0007UL: return "0x887A0007 (DXGI_ERROR_DEVICE_RESET)";
        case 0x887A0020UL: return "0x887A0020 (DXGI_ERROR_DRIVER_INTERNAL_ERROR)";
        case 0x887A0022UL: return "0x887A0022 (DXGI_ERROR_NOT_CURRENTLY_AVAILABLE)";
        default: break;
    }
    sprintf_s(buf, sizeof(buf), "0x%08lX", (unsigned long)hr);
    return buf;
}

bool LogOpen(const std::string& path, bool mirrorToConsole) {
    EnsureClock();
    std::lock_guard<std::mutex> lk(g_mu);
    g_path = path;
    g_file = fopen(path.c_str(), "w");
    g_console = mirrorToConsole;
    if (!g_file) {
        if (g_console) {
            fprintf(stderr, "[log] cannot open %s\n", path.c_str());
        }
        return false;
    }
    return true;
}

bool LogOpenConsole() {
    EnsureClock();
    std::lock_guard<std::mutex> lk(g_mu);
    g_console = true;   // no file: the caller already owns stdout (smcore redirects it to --log)
    return true;
}

void LogClose() {
    std::lock_guard<std::mutex> lk(g_mu);
    if (g_file) {
        fflush(g_file);
        fclose(g_file);
        g_file = nullptr;
    }
}

const std::string& LogPath() { return g_path; }

void LogFlush() {
    std::lock_guard<std::mutex> lk(g_mu);
    if (g_file) fflush(g_file);
}

void LogRaw(const char* level, const char* fmt, ...) {
    char msg[4096];
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(msg, sizeof(msg), fmt, ap);
    va_end(ap);

    std::lock_guard<std::mutex> lk(g_mu);
    const double t = NowMs();
    if (g_file) {
        fprintf(g_file, "[%10.3f] %s %s\n", t / 1000.0, level, msg);
        if (strcmp(level, "W") == 0 || strcmp(level, "E") == 0) fflush(g_file);
    }
    if (g_console) {
        printf("[%8.3f] %s %s\n", t / 1000.0, level, msg);
        if (strcmp(level, "W") == 0 || strcmp(level, "E") == 0) fflush(stdout);
    }
}

}  // namespace sml
