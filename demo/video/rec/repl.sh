#!/bin/zsh
# usage: repl.sh <name> [timeout_s] < snippet.js
D="$(cd "$(dirname "$0")/.." && pwd)/.work/cmd"; mkdir -p "$D"
f="$D/$(date +%Y%m%d%H%M%S)-$1"
cat > "$f.tmp"; mv "$f.tmp" "$f.js"
to=${2:-120}; i=0
while [ ! -f "$f.out" ] && [ $i -lt $((to*5)) ]; do sleep 0.2; i=$((i+1)); done
cat "$f.out" 2>/dev/null || echo "TIMEOUT waiting for $f.out"
