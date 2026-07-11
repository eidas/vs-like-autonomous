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

echo "=== [gate] typecheck bots ==="
pnpm -F @game/bots typecheck

echo "=== [gate] typecheck harness ==="
pnpm -F @game/harness typecheck

echo "=== [gate] bots tests ==="
pnpm -F @game/bots test

echo "=== [gate] harness tests ==="
pnpm -F @game/harness test

echo "=== [gate] battery smoke (seeds 1..5, greedy-survival) ==="
pnpm -F @game/harness battery -- --smoke

echo "=== [gate] typecheck eval ==="
pnpm -F @game/eval typecheck

echo "=== [gate] eval tests ==="
pnpm -F @game/eval test

echo "=== [gate] score-cycle smoke (--dry-run) ==="
pnpm run score -- --dry-run

echo "=== [gate] typecheck balance ==="
pnpm -F @game/balance typecheck

echo "=== [gate] balance tests ==="
pnpm -F @game/balance test

echo "=== [gate] ALL PASSED ==="
