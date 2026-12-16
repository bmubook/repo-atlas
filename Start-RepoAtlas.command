#!/bin/bash
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "[RepoAtlas] Node.js 20+ is required. Opening https://nodejs.org ..."
  open "https://nodejs.org/"
  read -r -p "Press Enter to exit..."
  exit 1
fi
NODE_MAJOR=$(node -e "process.stdout.write(String(process.versions.node.split('.')[0]))")
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "[RepoAtlas] Node.js >= 20 is required (found $(node -v)). Opening https://nodejs.org ..."
  open "https://nodejs.org/"
  read -r -p "Press Enter to exit..."
  exit 1
fi
echo "Starting RepoAtlas..."
node cli.js start --app
