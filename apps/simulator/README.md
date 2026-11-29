# Scenario simulator

Plays the challenge's situations (`data/situations.json`) as AI guests against a running api, many at
once, judges each run and composes one grid video of all of them.

- **Guest:** a Gemini persona seeded from the situation's "what is going on", the booking and what the
  guest wrote before. Its first message opens the app chat; after that the situation's guest messages
  become its next beats, in time order. Conditional ones ("If he is sent to the key box: …") only
  happen when their condition came true in the chat.
- **Other timed events** (calls, emails, device events, …) fire where the api has an entry point
  (`src/events.ts`) and are logged as skipped otherwise.
- **Drivers** (`src/drivers/`): `ui` (default) types into the guest app in a headless browser and
  records it; `api` posts straight to the chat endpoint. Every guest-app selector lives in
  `drivers/guest-app.ts`, so a redesigned app needs only that adapter.
- **Judge:** a stronger Gemini model reads the run, the case, its jobs and the team-only lines against
  the pack's `HOW_WE_WORK.md` (danger first, no leaks, the right escalation, honest times, compensation
  within limits, the guest's experience) and answers `pass | partial | fail`. Messages from before the
  run (the pack's history, its automatic replies) are context, not Fixie.
- **Fallback:** when the api notes that the model failed and the rules answered, the run's verdict is
  `fallback` and the command exits with code 2.

## Run

With the api and the guest app running (`pnpm dev`):

```bash
pnpm simulate all --reset
```

- `S01 S05 S11` instead of `all` picks situations; `--parallel 4` runs four at a time.
- `--reset` resets the demo data first (`POST /demo/reset`). The situations use different bookings, so
  one reset serves the whole batch.
- `--size 800x500 --scale 2` is the recorded viewport; `--no-video`, `--no-grid` skip recording or
  the grid; `--driver api` runs without a browser.
- `--headed` shows the browser windows, tiled on the screen. Never on by default.
- `--api` / `--guest` point at other servers; an api not on this machine also needs `--remote`.
  `--help` lists everything.

Each run writes `apps/simulator/runs/<time>/`: per situation a transcript (`S01.md`), the raw run
(`S01.json`), the verdict (`S01.judge.json`) and the recording (`S01.webm`); `summary.md` with the table
and the judge's notes; and `grid.mp4` (3840 wide), every recording tiled with its situation on top and
its verdict burned in when that run ends. The grid needs `ffmpeg` and `ffprobe` on the path.

`runs/` is scratch and stays out of git. The runs worth keeping (transcripts, verdicts and summary, codes
masked) are in `results/`, with an index of what each run showed and what was fixed after it.

## Freeze for the seed

`--freeze` writes a situation's rows after its run to `data/stayfix/replays/<situation>.json`, which the
seed restores after the pack import: the conversation and its members, the run's messages (not the
pack's), cases, jobs, decisions, suggestions and their domain events, columns by database name. Times
are in the pack's frame: the run is moved to end at the pack's 10:00 snapshot. It reads the local
database (`DATABASE_URL`).

```bash
pnpm simulate S02 S03 --reset --freeze --max-turns 1 --no-video   # the 10:00 state: Fixie has seen the opening
pnpm simulate S01 --reset --freeze --max-turns 0 --keep-colleague  # the seed as it is, before the run
```

Models: `SIM_PERSONA_MODEL` (default the translator's, `STAYFIX_TRANSLATE_MODEL`) and
`SIM_JUDGE_MODEL` (default `STAYFIX_MODEL`), both via `GOOGLE_GENERATIVE_AI_API_KEY`.
