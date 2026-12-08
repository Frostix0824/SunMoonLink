// T05-A: protocol layer scaffold. For now it only proves that
// moonlight-common-c + mbedTLS are linked *statically* into smcore.exe (no crypto DLL),
// and that the crypto backend actually works. Handshake / pairing / decode come next.
#include "Limelight.h"

// Internal header of moonlight-common-c (its include dir is PUBLIC, so this resolves).
// It is compiled as C in the library, hence the extern "C" wrapper.
extern "C" {
#include "PlatformCrypto.h"
}

#include <cstdio>
#include <cstring>

static void usage() {
    std::printf("usage: smcore.exe --host <ip> [--pin <4-digit>]\n");
}

int main(int argc, char** argv) {
    const char* host = nullptr;
    const char* pin = nullptr;
    for (int i = 1; i < argc; ++i) {
        if (!std::strcmp(argv[i], "--host") && i + 1 < argc) {
            host = argv[++i];
        } else if (!std::strcmp(argv[i], "--pin") && i + 1 < argc) {
            pin = argv[++i];
        } else if (!std::strcmp(argv[i], "--help") || !std::strcmp(argv[i], "-h")) {
            usage();
            return 0;
        }
    }

    std::printf("smcore T05-A build\n");
    std::printf("  target host  : %s\n", host ? host : "(not given)");
    std::printf("  pin          : %s\n", pin ? pin : "(not given)");

    // Pull the protocol stack in even though this step never connects; an unreferenced
    // static library would be dropped by the linker and the import table would prove nothing.
    static const void* const kApiRefs[] = {
        (const void*)&LiStartConnection,
        (const void*)&LiStopConnection,
        (const void*)&LiInterruptConnection,
        (const void*)&LiInitializeStreamConfiguration,
    };
    std::printf("  api entries  : %u (first=%p)\n",
                (unsigned)(sizeof(kApiRefs) / sizeof(kApiRefs[0])), kApiRefs[0]);

    STREAM_CONFIGURATION cfg;
    LiInitializeStreamConfiguration(&cfg);
    std::printf("  config       : %dx%d %dfps %d kbps\n", cfg.width, cfg.height, cfg.fps, cfg.bitrate);

    // Crypto self-test: this symbol lives in PlatformCrypto.c and resolves against the
    // *static* mbedcrypto. If it prints 16 bytes, the mbedTLS path is really wired in.
    unsigned char rnd[16] = {0};
    PltGenerateRandomData(rnd, (int)sizeof(rnd));
    char hex[3 * 16 + 1] = {0};
    for (int i = 0; i < (int)sizeof(rnd); ++i) {
        std::snprintf(hex + i * 3, 4, "%02x ", rnd[i]);
    }
    std::printf("  crypto rand  : %s\n", hex);

    std::printf("link check: OK (no network yet)\n");
    return 0;
}
