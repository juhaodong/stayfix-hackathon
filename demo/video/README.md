# Demo video

The two-minute submission video, made from the real apps: headless Playwright takes on a local stack,
narration voiced with Gradium TTS, a Remotion edit, an original music bed, a loudness-normalised MP4.
The story and shot list are in `../SCRIPT.md`.

```bash
pnpm db:up                  # the local Postgres container, if it is not running yet
demo/video/stack.sh up      # own database (stayfix_video) and ports: api 3500, guest 5573, ops 5574, owner 5575, field 5576
pnpm demo:video             # record, voice, edit, mix → demo/video/out/stayfix-demo.mp4 (+ a 720p preview)
VIDEO_SKIP_RECORD=1 pnpm demo:video   # re-edit the takes already recorded (after a narration or timeline change)
demo/video/stack.sh down
```

Needs ffmpeg, Playwright's Chromium (`pnpm exec playwright install chromium-headless-shell`) and, in the
repo's `.env`, `GRADIUM_API_KEY` plus the model keys the api uses. Nothing here opens a window.

## Pieces

| Path | What |
|---|---|
| `stack.sh` | Starts the apps for recording, separate from `pnpm dev` |
| `rec/takes.mjs` | The takes: `context` (apartment page), `story` (guest app, console and field app at once), `operations` (board, map, playbooks). Steps select by role and text; marks named `#…` are what the edit cuts on |
| `rec/lib.mjs` | Recorded screens with a drawn cursor, marks, clicks and typing |
| `narration.json` | Every spoken line. The guest's side of the voice call is played into the take as its microphone |
| `tts/` | Gradium TTS (cached by voice and text): narrator, Fixie's voice for the call, the guest's voice |
| `edit/timeline.mjs` | The edit: one item per narration line, panes placed by mark, camera keys, captions |
| `edit/plan.mjs` | Timeline + marks + narration lengths → `.work/plan.json` and the files the edit plays |
| `edit/Demo.tsx` | The Remotion composition |
| `edit/music.mjs` | The music bed, generated; ducked under the voice in `render.sh` |

Shot 7 plays a simulator grid (`pnpm simulate all --reset`, see `apps/simulator`): the newest
`apps/simulator/runs/*/grid.mp4`, or `VIDEO_GRID=<file>`.

For an edit made by hand, `node demo/video/assets.mjs [title closing labels tests]` renders a title card,
the closing card with the apps' QR codes, shot labels (ProRes 4444 with alpha, plus PNG) and the
parallel-tests clip (`VIDEO_GRID` and `VIDEO_GRID_SUMMARY` from a simulator run) into `out/assets/`.

Raw footage of the hero story, one continuous take per app (guest and field app at 390×844 ×2, the
console at 1920×1080, all on one clock): `node demo/video/rec/record.mjs raw`, then
`node demo/video/rec/raw.mjs` → `out/raw/{guest,ops,field}.mp4`, `side-by-side.mp4` and a sped-up preview.

The same story as beats, each its own clip per app and re-recordable alone:
`node demo/video/rec/beats.mjs` records all of them from a story reset and saves the database after each
(`stack.sh snapshot`); `node demo/video/rec/beats.mjs 03` re-records one from the state the beat before
left (`stack.sh restore`) → `out/beats/<beat>/<beat>.{guest,ops,field}.mp4`.

## The "using the product" cut

Every script shot is one continuous take of the real apps, only sped up, never cut:

```bash
node demo/video/rec/shots.mjs          # shots 2–6: shots 3–5 chain the story's beats in one take each; shot 6 runs on the live console (it never resets it unless VIDEO_LIVE_RESET=1)
node demo/video/rec/shots.mjs s5       # re-take one shot from the state the shot before left
pnpm --filter @stayfix/demo-video live # plan, render, mix → out/stayfix-live.mp4 (+ 720p)
```

`edit/live.mjs` holds the film:
- Each take starts just before its first action and ends just after its last.
- Waits play at up to 3× the speed of the moments someone acts or reads, and never above 8×. A ×N badge shows any speed-up.
- The voice call plays at 1× with the audio the guest page recorded.
- A virtual camera follows the screen in use.

Narration lines are in `narration-live.json`.

Generated files stay in `.work/` and `out/`, which git ignores.

Remotion is free for individuals and teams of up to three; larger companies need a Remotion company licence.
