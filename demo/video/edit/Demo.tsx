import "@fontsource-variable/geist";
import React from "react";
import { AbsoluteFill, Audio, Easing, Freeze, Img, interpolate, OffthreadVideo, Sequence, staticFile, useCurrentFrame } from "remotion";
import type { Cam, Pane, Placed, Plan } from "./plan-types";

export const FPS = 30;
const W = 1920;
const H = 1080;
export const INK = "#181818";
export const MUTED = "#6a6a6a";
export const PAPER = "#f4f3ef";
export const TEAL = "#157377";
export const FONT = "'Geist Variable', ui-sans-serif, system-ui, sans-serif";
const XFADE = 8;

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const ease = Easing.bezier(0.45, 0, 0.2, 1);

/** Camera at time t: [t, cx, cy, zoom] keys, eased between them. */
function camAt(cam: Cam[], t: number, w: number, h: number) {
  const keys = cam.length ? cam : [[0, w / 2, h / 2, 1] as Cam];
  if (t <= keys[0][0]) return keys[0];
  for (let i = 1; i < keys.length; i++) {
    const [t1] = keys[i];
    if (t <= t1) {
      const a = keys[i - 1];
      const b = keys[i];
      const k = ease(Math.min(1, (t - a[0]) / Math.max(0.001, Math.min(1.1, t1 - a[0]))));
      return [t, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k] as Cam;
    }
  }
  return keys[keys.length - 1];
}

/** One recorded screen, cropped by its camera; freezes on its last frame when the item outlasts the footage. */
const Screen: React.FC<{ pane: Pane; w: number; h: number }> = ({ pane, w, h }) => {
  const frame = useCurrentFrame();
  const t = frame / FPS;
  const last = Math.max(0, Math.round(pane.footage * FPS) - 1);
  const [, cx, cy, z] = camAt(pane.cam, t, pane.srcW, pane.srcH);
  const fit = w / pane.srcW;
  const s = fit * z;
  const x = Math.min(0, Math.max(w - pane.srcW * s, w / 2 - cx * s));
  const y = Math.min(0, Math.max(h - pane.srcH * s, h / 2 - cy * s));
  const video = <OffthreadVideo src={staticFile(pane.file)} startFrom={Math.round(pane.from * FPS)} muted style={{ width: pane.srcW, height: pane.srcH }} />;
  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden", background: "#fff" }}>
      <div style={{ position: "absolute", left: 0, top: 0, width: pane.srcW, height: pane.srcH, transformOrigin: "0 0", transform: `translate(${x}px, ${y}px) scale(${s})` }}>
        {frame > last ? <Freeze frame={last}>{video}</Freeze> : video}
      </div>
    </div>
  );
};

const Label: React.FC<{ text: string }> = ({ text }) => (
  <div style={{ fontSize: 22, fontWeight: 600, color: MUTED, letterSpacing: 0.4, textAlign: "center", marginBottom: 14 }}>{text}</div>
);

const PhoneFrame: React.FC<{ pane: Pane; scale: number; label?: string }> = ({ pane, scale, label }) => {
  const w = pane.srcW * scale;
  const h = pane.srcH * scale;
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
      {label && <Label text={label} />}
      <div style={{ position: "relative", width: w, height: h, borderRadius: 44 * scale, overflow: "hidden", boxShadow: "0 30px 80px rgba(0,0,0,0.18), 0 0 0 10px #111, 0 0 0 12px #333" }}>
        <Screen pane={pane} w={w} h={h} />
      </div>
    </div>
  );
};

const DeskFrame: React.FC<{ pane: Pane; width: number; label?: string }> = ({ pane, width, label }) => {
  const h = (width / pane.srcW) * pane.srcH;
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
      {label && <Label text={label} />}
      <div style={{ position: "relative", width, height: h, borderRadius: 14, overflow: "hidden", boxShadow: "0 24px 70px rgba(0,0,0,0.16), 0 0 0 1px rgba(0,0,0,0.08)" }}>
        <Screen pane={pane} w={width} h={h} />
      </div>
    </div>
  );
};

const Caption: React.FC<{ text: string; dur: number }> = ({ text, dur }) => {
  const frame = useCurrentFrame();
  const k = interpolate(frame, [6, 18, dur - 10, dur], [0, 1, 1, 0], clamp);
  return (
    <div style={{ position: "absolute", left: 64, bottom: 56, opacity: k, transform: `translateY(${(1 - k) * 12}px)`, display: "flex", alignItems: "center", gap: 14, padding: "14px 26px 14px 18px", borderRadius: 999, background: "rgba(255,255,255,0.96)", boxShadow: "0 10px 30px rgba(0,0,0,0.14)", fontFamily: FONT, fontSize: 30, fontWeight: 600, color: INK }}>
      <div style={{ width: 12, height: 12, borderRadius: 6, background: TEAL }} />
      {text}
    </div>
  );
};

const Tag: React.FC<{ text: string }> = ({ text }) => (
  <div style={{ position: "absolute", right: 56, top: 44, padding: "8px 18px", borderRadius: 999, background: "rgba(24,24,24,0.78)", color: "#fff", fontFamily: FONT, fontSize: 22, fontWeight: 500 }}>{text}</div>
);

export const Wordmark: React.FC<{ size?: number; color?: string }> = ({ size = 34, color = INK }) => (
  <div style={{ display: "flex", alignItems: "center", gap: size * 0.4, fontFamily: FONT, fontWeight: 700, fontSize: size, color, letterSpacing: -0.5 }}>
    <div style={{ width: size * 1.15, height: size * 1.15, borderRadius: size * 0.3, background: TEAL, display: "grid", placeItems: "center" }}>
      <div style={{ width: size * 0.42, height: size * 0.42, borderRadius: size * 0.1, border: `${Math.max(2, size * 0.08)}px solid #fff` }} />
    </div>
    StayFix
  </div>
);

const TitleCard: React.FC<{ words: string[]; dur: number }> = ({ words, dur }) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: PAPER, fontFamily: FONT, color: INK, justifyContent: "center", alignItems: "center" }}>
      <div style={{ position: "absolute", top: 70, left: 80 }}><Wordmark /></div>
      <div style={{ display: "flex", gap: 56 }}>
        {words.map((w, i) => {
          const at = i === 0 ? 0 : Math.round(dur * 0.12 * i + 10);
          const k = i === 0 ? 1 : interpolate(frame, [at, at + 14], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
          return (
            <div key={w} style={{ fontSize: 112, fontWeight: 700, letterSpacing: -3, opacity: 0.22 + 0.78 * k, transform: `translateY(${(1 - k) * 10}px)`, color: i === words.length - 1 ? TEAL : INK }}>{w}</div>
          );
        })}
      </div>
      <div style={{ position: "absolute", bottom: 90, fontSize: 30, color: MUTED }}>From a guest's problem to fixed, and everyone knows what is happening.</div>
    </AbsoluteFill>
  );
};

export const QrCard: React.FC<{ codes: { label: string; url: string; img: string; shown?: string }[]; heading?: string }> = ({ codes, heading = "Live today. Try it." }) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: PAPER, fontFamily: FONT, color: INK, alignItems: "center" }}>
      <div style={{ marginTop: 110 }}><Wordmark size={46} /></div>
      <div style={{ marginTop: 26, fontSize: 64, fontWeight: 700, letterSpacing: -1.5 }}>{heading}</div>
      <div style={{ marginTop: 70, display: "flex", gap: 64 }}>
        {codes.map((c, i) => {
          const k = interpolate(frame, [6 + i * 6, 20 + i * 6], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
          return (
            <div key={c.url} style={{ opacity: k, transform: `translateY(${(1 - k) * 20}px)`, display: "flex", flexDirection: "column", alignItems: "center", gap: 18 }}>
              <div style={{ padding: 22, background: "#fff", borderRadius: 28, boxShadow: "0 14px 40px rgba(0,0,0,0.10)" }}>
                <Img src={staticFile(c.img)} style={{ width: 300, height: 300, display: "block" }} />
              </div>
              <div style={{ fontSize: 34, fontWeight: 650 }}>{c.label}</div>
              <div style={{ fontSize: 22, color: MUTED }}>{c.shown ?? c.url.replace(/^https?:\/\//, "")}</div>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

const Stage: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <AbsoluteFill style={{ background: `radial-gradient(1400px 900px at 30% 20%, #ffffff 0%, ${PAPER} 70%)`, fontFamily: FONT, justifyContent: "center", alignItems: "center" }}>{children}</AbsoluteFill>
);

const ItemView: React.FC<{ p: Placed }> = ({ p }) => {
  const { item } = p;
  if (item.layout === "title") return <TitleCard words={item.words ?? []} dur={p.frames} />;
  if (item.layout === "qr") return <QrCard codes={item.codes ?? []} />;
  if (item.layout === "desk" || item.layout === "grid") return <AbsoluteFill><Screen pane={item.panes[0]} w={W} h={H} /></AbsoluteFill>;
  const phones = item.panes.filter((x) => x.kind === "phone");
  const desks = item.panes.filter((x) => x.kind === "desk");
  if (!desks.length) {
    const scale = phones.length === 1 ? 1.0 : 0.94;
    return (
      <Stage>
        <div style={{ display: "flex", gap: 120, alignItems: "flex-end", transform: phones.length === 1 ? "translateX(260px)" : undefined }}>
          {phones.map((x) => <PhoneFrame key={x.file} pane={x} scale={scale} label={phones.length > 1 ? x.label : undefined} />)}
        </div>
        {phones.length === 1 && item.side && (
          <div style={{ position: "absolute", left: 150, top: 0, bottom: 0, width: 640, display: "flex", flexDirection: "column", justifyContent: "center", gap: 18 }}>
            <div style={{ fontSize: 24, fontWeight: 600, color: TEAL, letterSpacing: 2, textTransform: "uppercase" }}>{phones[0].label}</div>
            <div style={{ fontSize: 58, fontWeight: 700, color: INK, letterSpacing: -1.4, lineHeight: 1.12 }}>{item.side}</div>
          </div>
        )}
      </Stage>
    );
  }
  return (
    <Stage>
      <div style={{ display: "flex", gap: 56, alignItems: "flex-end" }}>
        {phones.map((x) => <PhoneFrame key={x.file} pane={x} scale={0.9} label={x.label} />)}
        {desks.map((x) => <DeskFrame key={x.file} pane={x} width={phones.length ? 1260 : 1700} label={x.label} />)}
      </div>
    </Stage>
  );
};

export const Demo: React.FC<{ plan: Plan; withVoice?: boolean }> = ({ plan, withVoice = true }) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: PAPER }}>
      {plan.items.map((p, i) => {
        const fadeFrom = i === 0 ? 0 : XFADE;
        const opacity = fadeFrom ? interpolate(frame, [p.start - fadeFrom, p.start], [0, 1], clamp) : 1;
        return (
          <Sequence key={i} from={p.start - fadeFrom} durationInFrames={p.frames + fadeFrom + XFADE}>
            <AbsoluteFill style={{ opacity }}>
              <Sequence from={fadeFrom} layout="none">
                <ItemView p={p} />
                {p.item.cap && <Caption text={p.item.cap} dur={p.frames} />}
                {p.item.tag && <Tag text={p.item.tag} />}
              </Sequence>
            </AbsoluteFill>
          </Sequence>
        );
      })}
      {withVoice && plan.audio.map((a, i) => (
        <Sequence key={`a${i}`} from={a.start} durationInFrames={a.frames}>
          <Audio src={staticFile(a.file)} volume={a.volume ?? 1} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};
