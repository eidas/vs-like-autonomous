#!/bin/sh
# M1 build/quality gate. Exits nonzero if any step fails.
set -e

echo "=== [gate] typecheck sim-core ==="
pnpm -F @game/sim-core typecheck

echo "=== [gate] typecheck renderer ==="
pnpm -F @game/renderer typecheck

echo "=== [gate] build renderer ==="
pnpm -F @game/renderer build

echo "=== [gate] determinism + smoke tests ==="
pnpm -F @game/sim-core test

echo "=== [gate] ALL PASSED ==="
