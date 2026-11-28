import { useSyncExternalStore } from "react";

/**
 * A short, soft chime made in code (two sine tones, no file). Browsers allow sound only after the
 * person has interacted with the page, so the audio context is created on the first pointer or key.
 */
const SOUND_KEY = "stayfix.sound";

let ctx: AudioContext | null = null;
const listeners = new Set<() => void>();

function readOn(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== "off";
  } catch {
    return true;
  }
}

let on = typeof window === "undefined" ? false : readOn();

export function setSoundOn(next: boolean) {
  on = next;
  try {
    localStorage.setItem(SOUND_KEY, next ? "on" : "off");
  } catch {
    /* not kept: a private window */
  }
  listeners.forEach((l) => l());
}

export function useSoundOn(): boolean {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => on,
    () => false,
  );
}

function unlock() {
  if (ctx || typeof window === "undefined" || !("AudioContext" in window)) return;
  try {
    ctx = new AudioContext();
  } catch {
    ctx = null;
  }
}

if (typeof window !== "undefined") {
  const once = () => {
    unlock();
    void ctx?.resume();
    window.removeEventListener("pointerdown", once);
    window.removeEventListener("keydown", once);
  };
  window.addEventListener("pointerdown", once);
  window.addEventListener("keydown", once);
}

/** Two soft notes, a fifth apart, about 0.45 s in all. Silent while sound is off or not yet unlocked. */
export function chime() {
  if (!on || !ctx || ctx.state !== "running") return;
  const t0 = ctx.currentTime;
  for (const [freq, start] of [
    [660, 0],
    [990, 0.12],
  ] as const) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, t0 + start);
    gain.gain.linearRampToValueAtTime(0.12, t0 + start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + start + 0.32);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0 + start);
    osc.stop(t0 + start + 0.34);
  }
}
