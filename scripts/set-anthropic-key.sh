#!/usr/bin/env bash
# Copy your Anthropic API key, then run: pnpm set:key
# Writes ANTHROPIC_API_KEY from the clipboard into .env without printing it.
set -euo pipefail
cd "$(dirname "$0")/.."
key="$(pbpaste | tr -d '[:space:]')"
if [[ "$key" != sk-ant-* ]]; then
  echo "The clipboard doesn't hold an Anthropic API key (sk-ant-…). Copy it and run again." >&2
  exit 1
fi
[[ -f .env ]] || cp .env.example .env
tmp="$(mktemp)"
grep -v '^ANTHROPIC_API_KEY=' .env > "$tmp" || true
printf 'ANTHROPIC_API_KEY=%s\n' "$key" >> "$tmp"
mv "$tmp" .env
chmod 600 .env
printf '' | pbcopy
echo "Saved ANTHROPIC_API_KEY to .env (…${key: -4}) and cleared the clipboard."
