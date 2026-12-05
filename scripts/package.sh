#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="${1:-v1.0.0}"
DIST_DIR="$ROOT_DIR/dist"

mkdir -p "$DIST_DIR"
rm -f "$DIST_DIR/BrowserPet-chrome-opera-${VERSION}.zip"
(cd "$ROOT_DIR/extension" && zip -r "$DIST_DIR/BrowserPet-chrome-opera-${VERSION}.zip" . -x "*.DS_Store")
echo "Packaged $DIST_DIR/BrowserPet-chrome-opera-${VERSION}.zip"
