#!/bin/zsh
# Build a universal (Apple Silicon + Intel) Note Taker.app and DMG.
#
# With a "Developer ID Application" certificate in the keychain and a stored
# notarytool profile, the result is signed, notarized and stapled, so it opens
# normally on any Mac. Without them it is ad-hoc signed: fine on this Mac, but
# Gatekeeper blocks it everywhere else.
#
# One-time setup (needs an Apple Developer Program membership):
#   xcrun notarytool store-credentials notetaker --apple-id <id> --team-id <team>
set -euo pipefail
cd "$(dirname "$0")/.."

PROFILE="${NOTARY_PROFILE:-notetaker}"
TARGET="universal-apple-darwin"
VERSION=$(node -p "require('./package.json').version")
OUT="src-tauri/target/$TARGET/release/bundle"
APP="$OUT/macos/Note Taker.app"
DMG="$OUT/dmg/NoteTaker_${VERSION}_universal.dmg"

if ! command -v cargo >/dev/null 2>&1; then
  export PATH="$HOME/.rustup/toolchains/stable-aarch64-apple-darwin/bin:$PATH"
fi
for arch in aarch64 x86_64; do
  if [[ ! -d "$(rustc --print sysroot)/lib/rustlib/$arch-apple-darwin/lib" ]]; then
    echo "Missing Rust target. Run: rustup target add $arch-apple-darwin" >&2
    exit 1
  fi
done

IDENTITY="${APPLE_SIGNING_IDENTITY:-$(security find-identity -v -p codesigning \
  | sed -n 's/.*"\(Developer ID Application: .*\)"/\1/p' | head -n 1)}"
NOTARIZE=0
if [[ "$IDENTITY" == "Developer ID Application:"* ]]; then
  # Check credentials before the slow build, not after it.
  if ! xcrun notarytool history --keychain-profile "$PROFILE" >/dev/null 2>&1; then
    echo "Found '$IDENTITY' but notary profile '$PROFILE' does not work." >&2
    echo "Run: xcrun notarytool store-credentials $PROFILE --apple-id <id> --team-id <team>" >&2
    exit 1
  fi
  NOTARIZE=1
  export APPLE_SIGNING_IDENTITY="$IDENTITY"
else
  echo "WARNING: no Developer ID certificate found; building an ad-hoc signed app."
  echo "         Other Macs will refuse to open it when it is downloaded in a browser."
fi

WORK=$(mktemp -d /tmp/notetaker-build.XXXXXX)
MNT="$WORK/mnt"
trap 'hdiutil detach "$MNT" -quiet 2>/dev/null || true; rm -rf "$WORK"' EXIT

notarize() {
  local result="$WORK/notary.json"
  xcrun notarytool submit "$1" --keychain-profile "$PROFILE" --wait \
    --output-format json > "$result" || true
  if [[ "$(plutil -extract status raw "$result" 2>/dev/null)" != "Accepted" ]]; then
    echo "Notarization failed for $1:" >&2
    cat "$result" >&2
    local id
    id=$(plutil -extract id raw "$result" 2>/dev/null) \
      && xcrun notarytool log "$id" --keychain-profile "$PROFILE" >&2
    exit 1
  fi
}

npx tauri build --target "$TARGET" --bundles app
codesign --verify --deep --strict "$APP"

if (( NOTARIZE )); then
  echo "Notarizing the app..."
  ditto -c -k --keepParent "$APP" "$WORK/app.zip"
  notarize "$WORK/app.zip"
  xcrun stapler staple "$APP"
fi

mkdir -p "$OUT/dmg" "$WORK/stage" "$MNT"
ditto "$APP" "$WORK/stage/Note Taker.app"
ln -s /Applications "$WORK/stage/Applications"
hdiutil create -volname "Note Taker" -srcfolder "$WORK/stage" -ov -format UDZO "$DMG" >/dev/null

if (( NOTARIZE )); then
  echo "Notarizing the DMG..."
  codesign --force --timestamp --sign "$IDENTITY" "$DMG"
  notarize "$DMG"
  xcrun stapler staple "$DMG"
fi

# Verify what users will actually receive: the app inside the final DMG.
hdiutil attach "$DMG" -mountpoint "$MNT" -nobrowse -readonly -quiet
codesign --verify --deep --strict "$MNT/Note Taker.app"
ARCHS=$(lipo -archs "$MNT/Note Taker.app/Contents/MacOS/note-taker")
if [[ "$ARCHS" != *arm64* || "$ARCHS" != *x86_64* ]]; then
  echo "Expected a universal binary, got: $ARCHS" >&2
  exit 1
fi
if (( NOTARIZE )); then
  spctl --assess --type execute --verbose=2 "$MNT/Note Taker.app"
  spctl --assess --type open --context context:primary-signature --verbose=2 "$DMG"
fi
hdiutil detach "$MNT" -quiet

echo "Built & verified: $DMG ($(du -h "$DMG" | cut -f1 | tr -d ' '))"
(( NOTARIZE )) && echo "Notarized: opens on any Mac." || echo "NOT notarized: for this Mac only."
