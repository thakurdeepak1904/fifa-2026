#!/usr/bin/env bash
# Launch FIFA 2026 Desktop Edition.
#   ./start-desktop.sh                         build if needed, then start the app
#   ./start-desktop.sh --install-desktop-entry install a menu launcher for this checkout
set -euo pipefail
cd "$(dirname "$0")"
APP_DIR="$(pwd)"

if [ "${1:-}" = "--install-desktop-entry" ]; then
  # fifa-2026-desktop.desktop is a template: fill in this checkout's real path.
  dest_dir="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
  mkdir -p "$dest_dir"
  sed "s#@APPDIR@#${APP_DIR}#g" fifa-2026-desktop.desktop > "$dest_dir/fifa-2026-desktop.desktop"
  chmod +x "$dest_dir/fifa-2026-desktop.desktop"
  echo "Installed $dest_dir/fifa-2026-desktop.desktop"
  exit 0
fi

# Rebuild when there is no usable renderer build (missing, or emptied by a failed build).
if [ ! -f "dist/index.html" ]; then
  npm run build
fi
if [ -x "./dist-electron/linux-unpacked/fifa-2026-desktop" ]; then
  exec ./dist-electron/linux-unpacked/fifa-2026-desktop --no-sandbox "$@"
else
  exec npx electron . --no-sandbox "$@"
fi
