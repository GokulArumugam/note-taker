#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=$(node -p "require('./package.json').version")
TAG="v${VERSION}"

echo "Building Note Taker ${TAG} (universal macOS)..."
./scripts/build.sh

BUNDLE="src-tauri/target/universal-apple-darwin/release/bundle"
DMG="$BUNDLE/dmg/NoteTaker_${VERSION}_universal.dmg"

# Never publish a download that other Macs will refuse to open.
if ! xcrun stapler validate "$DMG" >/dev/null 2>&1 && [[ "${ALLOW_UNNOTARIZED:-0}" != 1 ]]; then
  echo "This DMG is not notarized, so Gatekeeper will block it on other Macs." >&2
  echo "Set up signing (see scripts/build.sh), or publish anyway with ALLOW_UNNOTARIZED=1." >&2
  exit 1
fi

# The arm64 name is kept as an alias (same universal DMG) so existing download
# links and scripts/install.sh keep working.
mkdir -p release
cp "$DMG" "release/NoteTaker_${VERSION}_universal.dmg"
cp "$DMG" "release/NoteTaker-macOS.dmg"
cp "$DMG" "release/NoteTaker-macOS-arm64.dmg"
(cd release && shasum -a 256 "NoteTaker_${VERSION}_universal.dmg" NoteTaker-macOS.dmg NoteTaker-macOS-arm64.dmg > SHA256SUMS.txt)

echo "Installing to /Applications/Note Taker.app..."
pkill -x "note-taker" 2>/dev/null || true
rm -rf "/Applications/Note Taker.app" "$HOME/Applications/Note Taker.app"
ditto "$BUNDLE/macos/Note Taker.app" "/Applications/Note Taker.app"
rm -rf "$BUNDLE/macos/Note Taker.app"
xattr -dr com.apple.quarantine "/Applications/Note Taker.app" 2>/dev/null || true

echo "Uploading GitHub Release ${TAG}..."
gh release upload "$TAG" \
  "release/NoteTaker_${VERSION}_universal.dmg" \
  "release/NoteTaker-macOS.dmg" \
  "release/NoteTaker-macOS-arm64.dmg" \
  "release/SHA256SUMS.txt" --clobber \
  || gh release create "$TAG" \
       "release/NoteTaker_${VERSION}_universal.dmg" \
       "release/NoteTaker-macOS.dmg" \
  "release/NoteTaker-macOS-arm64.dmg" \
       "release/SHA256SUMS.txt" \
       --title "Note Taker ${TAG}" \
       --generate-notes --latest

echo "Done! Installed locally and published ${TAG}."
