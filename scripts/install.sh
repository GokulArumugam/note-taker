#!/bin/zsh
set -euo pipefail

REPO="${NOTETAKER_REPO:-GokulArumugam/note-taker}"
ASSET="NoteTaker-macOS-arm64.dmg"
TMP=$(mktemp -d /tmp/notetaker-install.XXXXXX)
trap 'hdiutil detach "$TMP/mnt" -quiet 2>/dev/null || true; rm -rf "$TMP"' EXIT

echo "Downloading latest Note Taker from GitHub (${REPO})..."
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  gh release download --repo "$REPO" --pattern "$ASSET" --dir "$TMP"
else
  curl -fL "https://github.com/${REPO}/releases/latest/download/${ASSET}" -o "$TMP/$ASSET"
fi

echo "Mounting installer image..."
mkdir -p "$TMP/mnt"
hdiutil attach "$TMP/$ASSET" -mountpoint "$TMP/mnt" -nobrowse -quiet

echo "Installing to /Applications/Note Taker.app..."
pkill -x "note-taker" 2>/dev/null || true
rm -rf "/Applications/Note Taker.app" "$HOME/Applications/Note Taker.app"
cp -R "$TMP/mnt/Note Taker.app" "/Applications/Note Taker.app"
hdiutil detach "$TMP/mnt" -quiet

xattr -cr "/Applications/Note Taker.app" 2>/dev/null || true
codesign --verify --deep --strict "/Applications/Note Taker.app"

echo "Note Taker installed cleanly at /Applications/Note Taker.app"
open "/Applications/Note Taker.app"
