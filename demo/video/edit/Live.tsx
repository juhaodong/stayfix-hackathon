import "@fontsource-variable/geist";
import React from "react";
import { AbsoluteFill, Audio, Easing, interpolate, OffthreadVideo, Sequence, staticFile, useCurrentFrame } from "remotion";
import { FONT, INK, MUTED, PAPER, QrCard, TEAL, Wordmark } from "./Demo";

export type LivePane = { file: string; kind: "phone" | "desk"; srcW: number; srcH: number; x: number; y: number; w: number; h: number; label?: string };
/** A camera target from frame `at` of the shot: the frame point to centre and the zoom. */
export type LiveCam = { at: number; cx: number; cy: number; zoom: number };
/** A stretch of one continuous take played at one speed; consecutive segments cover the take without a gap. */
export type LiveSegment = { srcStart: number; outStart: number; frames: number; speed: number };
export type LiveShot =
  | { kind: "title"; start: number; frames: number; words: string[] }
  | { kind: "qr"; start: number; frames: number; codes: { label: string; url: string; img: string; shown?: string }[] }
  | { kind: "clip"; start: number; frames: number; file: string }
  | { kind: "product"; start: number; frames: number; panes: LivePane[]; segments: LiveSegment[]; camera: LiveCam[] };
export type LivePlan = { fps: number; total: number; shots: LiveShot[]; audio: { file: string; start: number; frames: number; volume?: number }[] };

const XFADE = 10;
const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** One pane of a continuous take, played segment by segment at each segment's speed: nothing is skipped. */
const Take: React.FC<{ pane: LivePane; segments: LiveSegment[]; fps: number }> = ({ pane, segments, fps }) => {
  const phone = pane.kind === "phone";
  return (
    <>
      {pane.label && <div style={{ position: "absolute", left: pane.x, top: pane.y - 34, width: pane.w, textAlign: "center", fontFamily: FONT, fontSize: 20, fontWeight: 600, color: MUTED }}>{pane.label}</div>}
      <div style={{ position: "absolute", left: pane.x, top: pane.y, width: pane.w, height: pane.h, overflow: "hidden", borderRadius: phone ? 34 : 12, background: "#fff", boxShadow: phone ? "0 24px 60px rgba(0,0,0,0.18), 0 0 0 7px #111, 0 0 0 9px #333" : "0 20px 56px rgba(0,0,0,0.14), 0 0 0 1px rgba(0,0,0,0.08)" }}>
        {segments.map((s, i) => (
          <Sequence key={i} from={s.outStart} durationInFrames={s.frames} layout="none">
            <OffthreadVideo src={staticFile(pane.file)} startFrom={Math.round(s.srcStart * fps)} playbackRate={s.speed} muted style={{ position: "absolute", inset: 0, width: pane.w, height: pane.h }} />
          </Sequence>
        ))}
      </div>
    </>
  );
};

const MOVE = 75;
const ease = Easing.bezier(0.45, 0, 0.25, 1);
/** Where the camera is at frame f: each key eases from wherever the camera was when it began, over MOVE frames. */
function camAt(keys: LiveCam[], f: number): { cx: number; cy: number; zoom: number } {
  let cur = { cx: 960, cy: 540, zoom: 1 };
  if (keys.length) cur = { cx: keys[0].cx, cy: keys[0].cy, zoom: keys[0].zoom };
  for (let i = 1; i < keys.length && keys[i].at <= f; i++) {
    const k = keys[i];
    const end = Math.min(f, k.at + MOVE);
    const from = { ...cur };
    const p = ease(Math.min(1, (end - k.at) / MOVE));
    const next = keys[i + 1];
    if (next && next.at < k.at + MOVE && next.at <= f) {
      const q = ease(Math.min(1, (next.at - k.at) / MOVE));
      cur = { cx: from.cx + (k.cx - from.cx) * q, cy: from.cy + (k.cy - from.cy) * q, zoom: from.zoom + (k.zoom - from.zoom) * q };
      continue;
    }
    cur = { cx: from.cx + (k.cx - from.cx) * p, cy: from.cy + (k.cy - from.cy) * p, zoom: from.zoom + (k.zoom - from.zoom) * p };
  }
  return cur;
}

const SpeedBadge: React.FC<{ segments: LiveSegment[] }> = ({ segments }) => {
  const frame = useCurrentFrame();
  const s = segments.find((x) => frame >= x.outStart && frame < x.outStart + x.frames);
  if (!s || s.speed < 1.5) return null;
  return (
    <div style={{ position: "absolute", right: 36, top: 28, padding: "6px 16px", borderRadius: 999, background: "rgba(24,24,24,0.78)", color: "#fff", fontFamily: FONT, fontSize: 26, fontWeight: 700, letterSpacing: 0.5 }}>
      ×{Math.round(s.speed)}
    </div>
  );
};

const Product: React.FC<{ shot: Extract<LiveShot, { kind: "product" }>; fps: number }> = ({ shot, fps }) => {
  const frame = useCurrentFrame();
  const { cx, cy, zoom } = camAt(shot.camera, frame);
  return (
    <AbsoluteFill style={{ background: `radial-gradient(1400px 900px at 30% 20%, #ffffff 0%, ${PAPER} 70%)`, overflow: "hidden" }}>
      <div style={{ position: "absolute", left: 0, top: 0, width: 1920, height: 1080, transformOrigin: "0 0", transform: `translate(${960 - cx * zoom}px, ${540 - cy * zoom}px) scale(${zoom})` }}>
        {shot.panes.map((p) => <Take key={p.file} pane={p} segments={shot.segments} fps={fps} />)}
      </div>
      <SpeedBadge segments={shot.segments} />
    </AbsoluteFill>
  );
};

const Title: React.FC<{ words: string[]; frames: number }> = ({ words, frames }) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: PAPER, fontFamily: FONT, color: INK, justifyContent: "center", alignItems: "center" }}>
      <div style={{ position: "absolute", top: 70, left: 80 }}><Wordmark /></div>
      <div style={{ display: "flex", gap: 56 }}>
        {words.map((w, i) => {
          const at = Math.round((frames * 0.55 * i) / Math.max(1, words.length - 1));
          const k = i === 0 ? 1 : interpolate(frame, [at, at + 12], [0, 1], clamp);
          return <div key={w} style={{ fontSize: 112, fontWeight: 700, letterSpacing: -3, opacity: 0.22 + 0.78 * k, color: i === words.length - 1 ? TEAL : INK }}>{w}</div>;
        })}
      </div>
    </AbsoluteFill>
  );
};

const ShotView: React.FC<{ shot: LiveShot; fps: number }> = ({ shot, fps }) => {
  if (shot.kind === "title") return <Title words={shot.words} frames={shot.frames} />;
  if (shot.kind === "qr") return <QrCard codes={shot.codes} heading="Use it now" />;
  if (shot.kind === "clip") return <AbsoluteFill style={{ background: INK }}><OffthreadVideo src={staticFile(shot.file)} muted style={{ width: "100%", height: "100%" }} /></AbsoluteFill>;
  return <Product shot={shot} fps={fps} />;
};

export const Live: React.FC<{ plan: LivePlan }> = ({ plan }) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: PAPER }}>
      {plan.shots.map((s, i) => {
        const lead = i === 0 ? 0 : XFADE;
        const opacity = lead ? interpolate(frame, [s.start - lead, s.start], [0, 1], clamp) : 1;
        return (
          <Sequence key={i} from={s.start - lead} durationInFrames={s.frames + lead + XFADE}>
            <AbsoluteFill style={{ opacity }}>
              <Sequence from={lead} layout="none">
                <ShotView shot={s} fps={plan.fps} />
              </Sequence>
            </AbsoluteFill>
          </Sequence>
        );
      })}
      {plan.audio.map((a, i) => (
        <Sequence key={`a${i}`} from={a.start} durationInFrames={a.frames}>
          <Audio src={staticFile(a.file)} volume={a.volume ?? 1} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};
