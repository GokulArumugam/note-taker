#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=$(node -p "require('./package.json').version")
TAG="v${VERSION}"

echo "Building Note Taker ${TAG} (macOS arm64)..."
./scripts/build.sh

mkdir -p release
DMG=$(ls src-tauri/target/release/bundle/dmg/*.dmg | head -n 1)
cp "$DMG" "release/NoteTaker_${VERSION}_aarch64.dmg"
cp "$DMG" "release/NoteTaker-macOS-arm64.dmg"
(cd release && shasum -a 256 "NoteTaker_${VERSION}_aarch64.dmg" "NoteTaker-macOS-arm64.dmg" > SHA256SUMS.txt)

echo "Installing to /Applications/Note Taker.app..."
pkill -x "note-taker" 2>/dev/null || true
rm -rf "/Applications/Note Taker.app" "$HOME/Applications/Note Taker.app"
cp -R "src-tauri/target/release/bundle/macos/Note Taker.app" "/Applications/Note Taker.app"
rm -rf "src-tauri/target/release/bundle/macos/Note Taker.app"
xattr -dr com.apple.quarantine "/Applications/Note Taker.app" 2>/dev/null || true

echo "Uploading GitHub Release ${TAG}..."
gh release upload "$TAG" \
  "release/NoteTaker_${VERSION}_aarch64.dmg" \
  "release/NoteTaker-macOS-arm64.dmg" \
  "release/SHA256SUMS.txt" --clobber \
  || gh release create "$TAG" \
       "release/NoteTaker_${VERSION}_aarch64.dmg" \
       "release/NoteTaker-macOS-arm64.dmg" \
       "release/SHA256SUMS.txt" \
       --title "Note Taker ${TAG}" \
       --generate-notes --latest

echo "Done! Installed locally and published ${TAG}."
