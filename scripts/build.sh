#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v cargo >/dev/null 2>&1; then
  export PATH="$HOME/.rustup/toolchains/stable-aarch64-apple-darwin/bin:$PATH"
fi

# 1. Build the .app bundle (signed via tauri.conf.json signingIdentity: "-")
npx tauri build --bundles app

APP="src-tauri/target/release/bundle/macos/Note Taker.app"

# 2. Force-seal resources + Info.plist cleanly (unless already signed by Developer ID)
if ! codesign --verify --deep --strict "$APP" >/dev/null 2>&1; then
  codesign --force --deep --sign - "$APP"
fi

echo "Verifying .app code signature..."
codesign --verify --deep --strict --verbose=4 "$APP"

# 3. Package DMG directly from the verified signed .app
VERSION=$(node -p "require('./package.json').version")
DMG_DIR="src-tauri/target/release/bundle/dmg"
mkdir -p "$DMG_DIR"
DMG_OUT="$DMG_DIR/Note Taker_${VERSION}_aarch64.dmg"
STAGE=$(mktemp -d /tmp/notetaker-dmg.XXXXXX)
trap 'rm -rf "$STAGE"' EXIT

cp -R "$APP" "$STAGE/Note Taker.app"
ln -s /Applications "$STAGE/Applications"
rm -f "$DMG_OUT"
hdiutil create -volname "Note Taker" -srcfolder "$STAGE" -ov -format UDZO "$DMG_OUT" >/dev/null

# 4. Verify the .app INSIDE the final DMG mounts and passes strict codesign
MNT=$(mktemp -d /tmp/notetaker-verify.XXXXXX)
hdiutil attach "$DMG_OUT" -mountpoint "$MNT" -nobrowse -quiet
codesign --verify --deep --strict --verbose=4 "$MNT/Note Taker.app"
hdiutil detach "$MNT" -quiet
rmdir "$MNT"

echo "Built & verified:"
ls -lh "$DMG_OUT"
