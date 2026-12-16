#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
TOOLS="${PICO_TOOLS_DIR:-$HOME/.local/pico-tools}"
export PICO_SDK_PATH="${PICO_SDK_PATH:-$TOOLS/pico-sdk}"
export PICO_FOTA_BOOTLOADER_PATH="${PICO_FOTA_BOOTLOADER_PATH:-$TOOLS/pico_fota_bootloader}"
export PATH="$TOOLS/cmake/bin:$TOOLS/bin:$TOOLS/arm-gnu-toolchain/bin:$PATH"

# Regenerate gzipped portal_gz.hpp from portal.html
python3 - "$DIR" <<'PY'
import sys, gzip, pathlib
d = pathlib.Path(sys.argv[1])
html = (d / "portal.html").read_bytes()
gz = gzip.compress(html, compresslevel=9)
out = d / "portal_gz.hpp"
lines = [
    "#pragma once\n#include <cstdint>\n#include <cstddef>\n",
    f"static constexpr size_t PORTAL_GZ_LEN = {len(gz)};\n",
    "static const uint8_t PORTAL_GZ[] = {\n",
]
for i in range(0, len(gz), 20):
    lines.append("  " + ",".join(f"0x{b:02x}" for b in gz[i:i+20]) + ",\n")
lines.append("};\n")
content = "".join(lines)
if not out.exists() or out.read_text() != content:
    out.write_text(content)
    print(f"Updated portal_gz.hpp ({len(html)} B -> {len(gz)} B gz)")
PY

cmake -S "$DIR" -B "$DIR/build" -G Ninja -DCMAKE_BUILD_TYPE=Release
ninja -C "$DIR/build"
echo "=== Build Outputs ==="
ls -lh "$DIR/build/whale.uf2" "$DIR/build/whale_fota_image.bin" "$DIR/build/pico_fota_bootloader/pico_fota_bootloader.uf2" 2>/dev/null || ls -lh "$DIR/build/"
