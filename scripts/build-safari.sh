#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
OUT_DIR="$ROOT_DIR/safari-project"

echo "Converting BrowserPet extension to Safari Web Extension project..."
rm -rf "$OUT_DIR"
xcrun safari-web-extension-converter "$ROOT_DIR/extension" \
  --project-location "$OUT_DIR" \
  --app-name "BrowserPet for Safari" \
  --bundle-identifier "com.browserpet.safari" \
  --macos-only \
  --no-open \
  --force

echo "Safari Web Extension Xcode project generated at: $OUT_DIR"
echo "Open it in Xcode and press Run to enable BrowserPet in Safari!"
