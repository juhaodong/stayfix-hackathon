#!/usr/bin/env bash
# One command from the running app to the finished video:
#   pnpm demo:video                 record every take, voice, edit, mix  → demo/video/out/stayfix-demo.mp4
#   VIDEO_SKIP_RECORD=1 pnpm demo:video   re-edit and re-mix the takes already recorded
# Needs the video stack (demo/video/stack.sh up), ffmpeg, and GRADIUM_API_KEY in the repo's .env.
set -euo pipefail
cd "$(dirname "$0")"
HERE=$PWD
WORK=$HERE/.work
OUT=$HERE/out
mkdir -p "$WORK" "$OUT"

ENV_FILE=${ENV_FILE:-$(git rev-parse --path-format=absolute --git-common-dir)/../.env}
if [ -z "${GRADIUM_API_KEY:-}" ] && [ -f "$ENV_FILE" ]; then
  GRADIUM_API_KEY=$(sed -n 's/^GRADIUM_API_KEY=//p' "$ENV_FILE" | tail -1)
  export GRADIUM_API_KEY
fi

curl -fs -o /dev/null "http://localhost:${VIDEO_API_PORT:-3500}/health" || { echo "The video stack is not running: demo/video/stack.sh up" >&2; exit 1; }

node tts/voice.mjs
if [ -z "${VIDEO_SKIP_RECORD:-}" ]; then
  node rec/record.mjs ${VIDEO_TAKES:-}
  node tts/voice.mjs
fi
node edit/plan.mjs

BROWSER=${VIDEO_BROWSER:-$(ls -d "$HOME"/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell 2>/dev/null | sort | tail -1)}
pnpm exec remotion render edit/index.ts Demo "$WORK/voice-only.mp4" \
  --props="$WORK/plan.json" --public-dir="$WORK/public" ${BROWSER:+--browser-executable="$BROWSER"} \
  --codec=h264 --crf=18 --audio-codec=aac --audio-bitrate=256k --concurrency="${VIDEO_CONCURRENCY:-6}" --log=error

LEN=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$WORK/voice-only.mp4")
node edit/music.mjs "$WORK/bed.wav" "$LEN" 100
ffmpeg -y -loglevel error -i "$WORK/voice-only.mp4" -i "$WORK/bed.wav" -filter_complex \
  "[1:a]volume=0.30[m];[0:a]asplit=2[v][sc];[m][sc]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=500[md];[v][md]amix=inputs=2:normalize=0:duration=first[a]" \
  -map 0:v -map "[a]" -c:v copy -c:a pcm_s16le "$WORK/mix.mov"
ffmpeg -hide_banner -i "$WORK/mix.mov" -af loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json -f null - 2>&1 | sed -n '/{/,/}/p' > "$WORK/loudness.json"
AF=$(node -e 'const m=require(process.argv[1]);console.log(`loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`)' "$WORK/loudness.json")
ffmpeg -y -loglevel error -i "$WORK/mix.mov" -c:v copy -af "$AF" -ar 48000 -c:a aac -b:a 256k -movflags +faststart "$OUT/stayfix-demo.mp4"
ffmpeg -y -loglevel error -i "$OUT/stayfix-demo.mp4" -vf scale=1280:720 -c:v libx264 -preset slow -b:v 900k -maxrate 1400k -bufsize 2800k -c:a aac -b:a 128k -movflags +faststart "$OUT/stayfix-demo-720p.mp4"
rm -f "$WORK/mix.mov"
echo "video: $OUT/stayfix-demo.mp4 ($(printf '%.1f' "$LEN") s)"
