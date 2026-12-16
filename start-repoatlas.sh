#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "[RepoAtlas] Node.js 20+ is required: https://nodejs.org/"
  exit 1
fi
NODE_MAJOR="$(node -e "process.stdout.write(String(process.versions.node.split('.')[0]))")"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "[RepoAtlas] Node.js >= 20 is required (found $(node -v)): https://nodejs.org/"
  exit 1
fi
exec node cli.js start --app
