#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

pnpm typecheck
pnpm test
pnpm cli backfill --days 1
pnpm cli retry-failures --limit 5
