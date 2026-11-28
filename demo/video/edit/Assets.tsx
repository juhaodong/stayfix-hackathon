import "@fontsource-variable/geist";
import React from "react";
import { AbsoluteFill, Easing, interpolate, OffthreadVideo, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { FONT, INK, MUTED, PAPER, QrCard, TEAL, Wordmark } from "./Demo";

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const rise = (frame: number, at: number, len = 14) => interpolate(frame, [at, at + len], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });

export type Code = { label: string; url: string; img: string; shown: string };

export const ClosingCard: React.FC<{ codes: Code[]; heading: string }> = ({ codes, heading }) => <QrCard codes={codes} heading={heading} />;

export const TitleCard: React.FC<{ tagline: string }> = ({ tagline }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const out = interpolate(frame, [durationInFrames - 10, durationInFrames], [1, 0], clamp);
  const k = rise(frame, 4, 18);
  return (
    <AbsoluteFill style={{ background: PAPER, fontFamily: FONT, color: INK, justifyContent: "center", alignItems: "center", opacity: out }}>
      <div style={{ transform: `scale(${0.94 + 0.06 * k})`, opacity: 0.3 + 0.7 * k }}>
        <Wordmark size={120} />
      </div>
      <div style={{ marginTop: 44, fontSize: 40, color: MUTED, opacity: rise(frame, 16), transform: `translateY(${(1 - rise(frame, 16)) * 12}px)` }}>{tagline}</div>
    </AbsoluteFill>
  );
};

/** A shot label over footage; the background stays transparent for the editor's own timeline. */
export const LowerThird: React.FC<{ eyebrow: string; title: string }> = ({ eyebrow, title }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const k = Math.min(rise(frame, 2), interpolate(frame, [durationInFrames - 12, durationInFrames - 2], [1, 0], clamp));
  return (
    <AbsoluteFill style={{ fontFamily: FONT }}>
      <div style={{ position: "absolute", left: 72, bottom: 72, opacity: k, transform: `translateX(${(1 - k) * -24}px)`, display: "flex", alignItems: "stretch", borderRadius: 22, overflow: "hidden", background: "rgba(255,255,255,0.97)", boxShadow: "0 14px 40px rgba(0,0,0,0.18)" }}>
        <div style={{ width: 10, background: TEAL }} />
        <div style={{ padding: "20px 34px 22px 26px" }}>
          <div style={{ fontSize: 22, fontWeight: 600, letterSpacing: 2.2, textTransform: "uppercase", color: TEAL }}>{eyebrow}</div>
          <div style={{ marginTop: 6, fontSize: 44, fontWeight: 700, letterSpacing: -0.8, color: INK }}>{title}</div>
        </div>
      </div>
    </AbsoluteFill>
  );
};

export type Tally = { label: string; count: number; color: string }[];
export type Tile = { file: string; label: string; verdict: string; endAt: number };

const VERDICT_COLOR: Record<string, string> = { pass: "#2f8f5b", partial: "#b7791f", fail: "#c0392b", fallback: "#c0392b", error: "#6a6a6a" };

/** Every situation's recording side by side, 7 to a row, each with its name and, once it ends, a small verdict badge. */
const TileGrid: React.FC<{ tiles: Tile[] }> = ({ tiles }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const cols = Math.min(7, tiles.length);
  const gap = 10;
  const w = Math.floor((1920 - 2 * 40 - (cols - 1) * gap) / cols);
  const h = Math.round((w * 720) / 450);
  return (
    <div style={{ position: "absolute", left: 0, right: 0, top: 96, display: "flex", flexWrap: "wrap", justifyContent: "center", gap: `${gap + 18}px ${gap}px`, padding: "0 40px" }}>
      {tiles.map((x) => {
        const k = rise(frame, Math.round(x.endAt * fps), 10);
        return (
          <div key={x.file} style={{ width: w }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: "#e9e9e9", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", marginBottom: 6 }}>{x.label}</div>
            <div style={{ position: "relative", width: w, height: h, borderRadius: 10, overflow: "hidden", background: "#fff" }}>
              <OffthreadVideo src={staticFile(x.file)} muted style={{ width: w, height: h, objectFit: "cover" }} />
              <div style={{ position: "absolute", right: 8, top: 8, opacity: k, transform: `scale(${0.8 + 0.2 * k})`, padding: "3px 10px", borderRadius: 999, background: VERDICT_COLOR[x.verdict] ?? "#6a6a6a", color: "#fff", fontSize: 14, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase" }}>{x.verdict}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
};

/** The simulator's grid, sped up, with a counter while it runs and the verdicts' tally at the end. */
export const ParallelTests: React.FC<{ file: string; tiles?: Tile[]; situations: number; speed: number; tally: Tally; tallyFrom: number }> = ({ file, tiles = [], situations, speed, tally, tallyFrom }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = tallyFrom * fps;
  const dim = tally.length ? interpolate(frame, [t, t + 12], [0, 0.9], clamp) : 0;
  return (
    <AbsoluteFill style={{ background: INK, fontFamily: FONT }}>
      {tiles.length ? <TileGrid tiles={tiles} /> : <OffthreadVideo src={staticFile(file)} muted style={{ width: "100%", height: "100%", objectFit: "contain" }} />}
      <div style={{ position: "absolute", left: 40, top: 26, display: "flex", gap: 14, alignItems: "center", padding: "14px 26px", borderRadius: 999, background: "rgba(255,255,255,0.96)", boxShadow: "0 10px 30px rgba(0,0,0,0.25)", fontSize: 30, fontWeight: 650, color: INK, opacity: 1 - dim }}>
        <div style={{ width: 12, height: 12, borderRadius: 6, background: TEAL }} />
        {situations} situations · run in parallel
        <span style={{ fontWeight: 500, color: MUTED }}>· {speed}× speed</span>
      </div>
      {tally.length > 0 && (
      <AbsoluteFill style={{ background: `rgba(24,24,24,${dim})`, justifyContent: "center", alignItems: "center", color: "#fff" }}>
        <div style={{ opacity: rise(frame, t + 6), transform: `translateY(${(1 - rise(frame, t + 6)) * 16}px)`, textAlign: "center" }}>
          <div style={{ fontSize: 30, fontWeight: 600, letterSpacing: 2.4, textTransform: "uppercase", color: "#9fd3d4" }}>{situations} situations · AI guests · a judge for each run</div>
          <div style={{ marginTop: 34, display: "flex", gap: 40, justifyContent: "center" }}>
            {tally.map((x, i) => (
              <div key={x.label} style={{ opacity: rise(frame, t + 12 + i * 5), minWidth: 190, padding: "26px 30px", borderRadius: 24, background: "rgba(24,24,24,0.92)", border: `2px solid ${x.color}` }}>
                <div style={{ fontSize: 96, fontWeight: 700, lineHeight: 1, color: x.color }}>{x.count}</div>
                <div style={{ marginTop: 10, fontSize: 30, fontWeight: 600 }}>{x.label}</div>
              </div>
            ))}
          </div>
        </div>
      </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};
