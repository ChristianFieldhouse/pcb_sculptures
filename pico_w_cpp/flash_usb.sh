#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
APP_UF2="$DIR/build/whale.uf2"
SERIAL_PORT="${1:-/dev/serial/by-id/usb-Raspberry_Pi_Pico_E6626005A7518F2D-if00}"

"$DIR/build.sh"

find_rp2() {
  for d in /run/media/"$USER"/RPI-RP2 /media/"$USER"/RPI-RP2 /mnt/RPI-RP2; do
    [ -d "$d" ] && echo "$d" && return 0
  done
  return 1
}

MNT="$(find_rp2 || true)"
if [ -z "$MNT" ]; then
  if [ -n "$SERIAL_PORT" ] && [ -e "$SERIAL_PORT" ]; then
    echo "Triggering 1200-baud USB BOOTSEL on $SERIAL_PORT..."
    python3 - "$SERIAL_PORT" <<'PY'
import sys, serial, time
s = serial.Serial(sys.argv[1], 1200)
time.sleep(0.15)
s.close()
PY
  else
    echo "Triggering BOOTSEL via HTTP http://whale.local/api/bootsel..."
    curl -sS -X POST --max-time 3 http://whale.local/api/bootsel || true
  fi
  echo "Waiting for RPI-RP2 drive..."
  for _ in $(seq 1 40); do
    MNT="$(find_rp2 || true)"
    [ -n "$MNT" ] && break
    sleep 0.25
  done
fi

if [ -z "$MNT" ]; then
  echo "ERROR: RPI-RP2 drive not found! Hold BOOTSEL while plugging in." >&2
  exit 1
fi

echo "Flashing $APP_UF2 -> $MNT ..."
sleep 0.5
cp "$APP_UF2" "$MNT/whale.uf2"
sync
echo "USB flash complete! Pico W is rebooting..."
