# Scenario simulator

Plays the challenge's situations (`data/situations.json`) as AI guests through the real guest app,
one Chromium window per situation, tiled on the screen, and judges each run.

- **Guest:** a Gemini persona seeded from the situation's "what is going on", the stay's booking and
  what the guest wrote before. It types into the guest app like a person.
- **Timed events:** the situation's guest messages become the persona's next beats, in time order;
  conditional ones ("If he is sent to the key box: …") only when their condition came true in the
  chat. Other events (calls, emails, device events, …) fire where the api has an entry point
  (`src/events.ts`) and are logged as skipped otherwise.
- **Judge:** a stronger Gemini model reads the transcript, the case, its jobs and the team-only lines
  against the pack's `HOW_WE_WORK.md`: danger first, no leaked codes or internals, the right
  escalation, honest times, compensation within limits, the guest's experience. Verdict
  `pass | partial | fail`, shown on the window and in the summary table.

## Run

With the api and the guest app running (`pnpm dev`):

```bash
pnpm simulate all --reset
```

- `S01 S05 S11` instead of `all` picks situations.
- `--reset` resets the demo data first (`POST /demo/reset`), so every run starts from the snapshot.
- `--video` records one `.webm` per window; `--parallel 4` runs four windows at a time.
- `--api` / `--guest` point at other servers; `--help` lists everything.

Each run writes `apps/simulator/runs/<time>/`: a transcript (`S01.md`), the raw run (`S01.json`), the
verdict (`S01.judge.json`), `summary.md` with the table and the judge's notes, and the videos.

Models: `SIM_PERSONA_MODEL` (default the translator's, `STAYFIX_TRANSLATE_MODEL`) and
`SIM_JUDGE_MODEL` (default `STAYFIX_MODEL`), both via `GOOGLE_GENERATIVE_AI_API_KEY`.
`SIM_HOLD_SECONDS` keeps the windows open after the last verdict (default 20).
