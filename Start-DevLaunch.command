#!/bin/bash
cd -- "$(dirname -- "$0")"
if ! command -v node >/dev/null 2>&1; then echo "Install Node.js 22.12+ from https://nodejs.org"; read -r -p "Press Enter to close"; exit 1; fi
echo "Open http://127.0.0.1:5185 in your browser. Ctrl+C stops DevLaunch."
node src/server.js
