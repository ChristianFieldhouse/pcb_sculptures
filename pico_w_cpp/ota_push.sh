#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
TARGET="${1:-http://whale.local}"

"$DIR/build.sh"
BIN="$DIR/build/whale_fota_image.bin"
echo "=== Pushing $(stat -c%s "$BIN") bytes to $TARGET/api/ota ==="
curl -sS -X POST -H "Expect:" --data-binary @"$BIN" --max-time 30 "$TARGET/api/ota"
echo ""
