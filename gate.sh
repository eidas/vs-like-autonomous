#!/bin/sh
# M1 build/quality gate. Exits nonzero if any step fails.
set -e

echo "=== [gate] typecheck sim-core ==="
npm run -w @game/sim-core typecheck

echo "=== [gate] typecheck renderer ==="
npm run -w @game/renderer typecheck

echo "=== [gate] build renderer ==="
npm run -w @game/renderer build

echo "=== [gate] determinism + smoke tests ==="
npm run -w @game/sim-core test

echo "=== [gate] ALL PASSED ==="
