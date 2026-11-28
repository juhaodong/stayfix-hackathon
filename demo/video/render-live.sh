#!/usr/bin/env bash
# The "using the product" cut from the shot takes (rec/shots.mjs): plan, render, a quiet music bed ducked
# under the voices, loudness-normalised → demo/video/out/stayfix-live.mp4 (+ a 720p preview).
set -euo pipefail
cd "$(dirname "$0")"
WORK=$PWD/.work
OUT=$PWD/out
node edit/live.mjs
BROWSER=${VIDEO_BROWSER:-$(ls -d "$HOME"/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell 2>/dev/null | sort | tail -1)}
pnpm exec remotion render edit/index.ts Live "$WORK/live-voice.mp4" \
  --props="$WORK/live-plan.json" --public-dir="$WORK/live-public" ${BROWSER:+--browser-executable="$BROWSER"} \
  --codec=h264 --crf=18 --audio-codec=aac --audio-bitrate=256k --concurrency="${VIDEO_CONCURRENCY:-6}" --log=error
LEN=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$WORK/live-voice.mp4")
node edit/music.mjs "$WORK/live-bed.wav" "$LEN" 96
ffmpeg -y -loglevel error -i "$WORK/live-voice.mp4" -i "$WORK/live-bed.wav" -filter_complex \
  "[1:a]volume=0.18[m];[0:a]asplit=2[v][sc];[m][sc]sidechaincompress=threshold=0.02:ratio=10:attack=20:release=500[md];[v][md]amix=inputs=2:normalize=0:duration=first[a]" \
  -map 0:v -map "[a]" -c:v copy -c:a pcm_s16le "$WORK/live-mix.mov"
ffmpeg -hide_banner -i "$WORK/live-mix.mov" -af loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json -f null - 2>&1 | sed -n '/{/,/}/p' > "$WORK/live-loudness.json"
AF=$(node -e 'const m=require(process.argv[1]);console.log(`loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`)' "$WORK/live-loudness.json")
ffmpeg -y -loglevel error -i "$WORK/live-mix.mov" -c:v copy -af "$AF" -ar 48000 -c:a aac -b:a 256k -movflags +faststart "$OUT/stayfix-live.mp4"
ffmpeg -y -loglevel error -i "$OUT/stayfix-live.mp4" -vf scale=1280:720 -c:v libx264 -preset slow -b:v 1200k -maxrate 1800k -bufsize 3600k -c:a aac -b:a 128k -movflags +faststart "$OUT/stayfix-live-720p.mp4"
rm -f "$WORK/live-mix.mov"
echo "video: $OUT/stayfix-live.mp4 ($(printf '%.1f' "$LEN") s)"
