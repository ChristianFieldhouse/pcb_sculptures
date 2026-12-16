#!/usr/bin/env bash
set -e

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT=8765
URL="http://localhost:${PORT}"

# If already running on this port, just open the browser
if python3 -c "import socket; s=socket.socket(); s.settimeout(0.3); exit(0 if s.connect_ex(('127.0.0.1', ${PORT}))==0 else 1)" 2>/dev/null; then
  echo "PCB Sculpture Studio is already running at ${URL}"
  xdg-open "${URL}" >/dev/null 2>&1 &
  sleep 1
  exit 0
fi

echo "Starting PCB Sculpture Studio at ${URL}"
echo "Close this window or press Ctrl+C to stop the server."

(sleep 0.6 && xdg-open "${URL}" >/dev/null 2>&1) &
exec python3 -m http.server "${PORT}" --directory "${DIR}"
