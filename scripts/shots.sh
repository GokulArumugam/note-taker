#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")/.."

npm run build
npx vite preview --port 5184 --strictPort >/tmp/cairn-preview.log 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null || true' EXIT
sleep 1.2
node scripts/shot.mjs
