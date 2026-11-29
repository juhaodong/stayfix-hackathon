# Gradium in StayFix

A guest can call Fixie from the chat. Gradium does the speech: speech-to-text for the guest (and for a
colleague who joins), and text-to-speech for Fixie's voice. Fixie's brain on the call is the same
concierge as in the chat, with the same playbooks, tools and case.

## What we use

| Gradium service | Endpoint | Settings in StayFix |
|-----------------|----------|---------------------|
| Speech-to-text (streaming) | `wss://<host>/api/speech/asr` | `pcm_24000` input, `language: en`, `delay_in_frames: 10`; uses its text segments, segment ends and the semantic VAD `step` messages |
| Text-to-speech (streaming) | `wss://<host>/api/speech/tts` | `pcm_24000` output, one voice (`GRADIUM_VOICE_ID`), text fed word by word |
| Region | `eu.api.gradium.ai` (default `GRADIUM_HOST`) | EU-hosted endpoint |

Audio is 16-bit mono PCM at 24 kHz in 80 ms frames everywhere
([`apps/api/src/calls/speech.ts`](../../apps/api/src/calls/speech.ts)). Calls are on when
`GRADIUM_API_KEY` is set; `/health` reports `calls: true`.

## Why

- **Low latency.** A guest on the phone waits in silence, so every stage streams: Gradium's speech-to-text
  sends words as they are said, its VAD says when the guest has stopped, and its text-to-speech starts
  speaking on the first words of Fixie's reply.
- **Barge-in.** The guest can interrupt Fixie as they would a person.
- **EU hosting.** Guests' voices are processed on an EU endpoint, next to our Cloud Run region
  (europe-west3).

## How it is wired

```mermaid
sequenceDiagram
  autonumber
  participant G as Guest app (mic + speaker)
  participant HUB as api CallHub (/calls/socket)
  participant STT as Gradium STT
  participant F as Fixie (phoneConcierge on Gemini)
  participant TTS as Gradium TTS
  G->>HUB: WebSocket as guest, with the short-lived URL token
  HUB->>TTS: greeting ("…This call is transcribed…")
  TTS-->>G: audio
  loop each guest turn
    G->>HUB: PCM frames (80 ms)
    HUB->>STT: audio
    STT-->>HUB: text segments, VAD steps
    HUB->>HUB: 3 quiet steps (or 20 without a word) end the turn → flush
    HUB->>F: one chat round with the utterance (max 5 steps)
    F-->>HUB: reply tokens (or "busy" while a tool runs → a filler line)
    HUB->>TTS: words as they arrive
    TTS-->>G: audio
  end
  Note over G,HUB: 2 words from the guest while Fixie speaks → stop TTS, send "clear"
```

- **Socket and access**: [`apps/api/src/calls/call-socket.ts`](../../apps/api/src/calls/call-socket.ts)
  - It serves the WebSocket `/calls/socket` and answers any other path with 404.
  - The page's origin must be allowed.
  - Limits: 200 sockets in all, 12 per conversation, and a call ends after 60 minutes.
  - [`access-gate.ts`](../../apps/api/src/calls/access-gate.ts) admits a guest only with the
    conversation's short-lived URL token, and only for a conversation with a stay.
  - A colleague is admitted only if they are on file and within the conversation's manager.
    Cleaners and technicians never join a guest's call.
- **Gradium client**: [`apps/api/src/calls/gradium.ts`](../../apps/api/src/calls/gradium.ts).
  - Each stream is one WebSocket that sends `setup`, then holds messages until `ready`.
  - A session that is not ready within 10 seconds fails, and the call ends instead of waiting in silence.
- **Turns and barge-in**: [`apps/api/src/calls/turns.ts`](../../apps/api/src/calls/turns.ts).
  - A turn ends when the VAD's 2-second horizon is quiet for 3 steps (240 ms), or after 20 steps
    without a new word.
  - Two words from the guest while Fixie is audible interrupt it. `CallHub` closes the TTS stream,
    tells the app to `clear` its audio buffer, and records Fixie's reply as interrupted.
  - The names speech recognition writes ("fixi", "fixy") are normalised to "Fixie".
- **Word-level streaming**: [`apps/api/src/calls/call-hub.ts`](../../apps/api/src/calls/call-hub.ts)
  - Fixie's streamed reply goes to TTS word by word by default (`GRADIUM_TTS_FEED=words`). With
    `phrases` it goes a sentence at a time, cut by `Phrases`.
  - While a tool runs, Fixie says a short filler ("Let me check that for you."). If the tool takes
    longer, a progress line follows.
  - Optional `GRADIUM_SPECULATE=on` starts a round once the guest's words have stood still for
    300 ms. It is spoken only if the turn ends with the same words.
- **The brain**: [`apps/api/src/calls/fixie-ports.ts`](../../apps/api/src/calls/fixie-ports.ts)
  runs each finished turn as an ordinary chat round on the `phoneConcierge` agent.
  - The phone prompt asks for one to three short spoken sentences, self-help steps one at a time,
    and a code read out slowly, one character at a time.
  - After the call, `callSummarizer` writes a two-to-four-sentence team note.
- **Hand-over**: a colleague in the ops console sees the live call and its transcript, and can
  **Join call**. Fixie hands over and leaves, and the colleague talks to the guest directly
  ([`apps/ops/src/components/case-group/live-call.tsx`](../../apps/ops/src/components/case-group/live-call.tsx)).

### Codes are spoken, never stored

A guest locked out on the phone needs their door code read out loud, so Fixie may say it. But every
line of a call is stored with its codes masked. `ConversationsService.post` runs
`maskSaidSecrets` ([`apps/api/src/domain/mask.ts`](../../apps/api/src/domain/mask.ts)) on each
line with a `callId`. It catches every known code and Wi-Fi password, also when read out character by
character ("4, 7, 1, 9", "four seven one nine", "4-7-1-9"). The transcript, the case timeline and the
call summary show `••••`. Audio is never stored.

## Try it live

1. Open https://stayfix-guest.vercel.app, start a stay, open the chat and tap the phone icon. Allow the
   microphone.
2. Fixie greets you and says the call is transcribed. Say "the heating is not working" and answer its
   questions.
3. Talk over Fixie while it speaks: it stops and listens.
4. In https://stayfix-ops.vercel.app open the case: the call is live with its transcript and a
   **Join call** button. After the call, the team note "Phone call summary: …" appears.

## Limits and known gaps

- English only. The STT language is fixed to `en` and the phone prompt asks for English; guests who
  write in another language are answered in theirs only in the chat.
- One voice for Fixie, set by `GRADIUM_VOICE_ID`.
- Calls start in the guest app over the internet; there is no telephone number (PSTN) yet.
- The masking covers the codes StayFix knows. A number the guest says that is not on file is stored
  as said.
- Without `GRADIUM_API_KEY` there are no calls, and the guest app does not show the call button.
