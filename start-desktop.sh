#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -d "dist" ]; then
  npm run build
fi
if [ -x "./dist-electron/linux-unpacked/fifa-2026-desktop" ]; then
  exec ./dist-electron/linux-unpacked/fifa-2026-desktop --no-sandbox "$@"
else
  exec npx electron . --no-sandbox "$@"
fi
