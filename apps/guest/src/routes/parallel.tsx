import { FixieMark } from "@stayfix/ui/compound/brand";
import { CheckIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

type Line = { who: "guest" | "fixie" | "staff"; name?: string; text: string; at: number };
type Situation = { id: string; title: string; language: string; verdict: "pass" | "partial" | "fail" | "fallback"; run: string; seconds: number; lines: Line[] };

export const Route = createFileRoute("/parallel")({
  validateSearch: (s: Record<string, unknown>): { speed?: number } => {
    const speed = Number(s.speed);
    return Number.isFinite(speed) && speed >= 1 && speed <= 60 ? { speed } : {};
  },
  loader: async () => (await import("@/showcase/replay.json")).default as { situations: Situation[] },
  component: ParallelPage,
});

const DEFAULT_SPEED = 10;
/** Seconds of the final grid before the replay starts over. */
const HOLD_SECONDS = 6;
/** Each tile starts this many seconds after the one before it. */
const STAGGER_SECONDS = 0.4;
/** Fixie's reply streams at this many words a second, ending when the reply was stored. */
const WORDS_PER_SECOND = 25;

type Clock = { wall: number; speed: number; reduced: boolean };
/** Replay seconds of the tile at `index`: everything is over when motion is reduced. */
const replayOf = (c: Clock, index: number) => (c.reduced ? Number.POSITIVE_INFINITY : (c.wall - index * STAGGER_SECONDS) * c.speed);

function useReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduced, setReduced] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const on = () => setReduced(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** Wall seconds since the page opened, starting over `loop` seconds later; still when motion is reduced. */
function useWallClock(loop: number, still: boolean): number {
  const [wall, setWall] = useState(0);
  useEffect(() => {
    if (still) return;
    const started = performance.now();
    const id = setInterval(() => setWall(((performance.now() - started) / 1000) % loop), 50);
    return () => clearInterval(id);
  }, [loop, still]);
  return wall;
}

/** A full-screen page for a screen recording: every situation of one judged simulator run, replayed side by side. */
function ParallelPage() {
  const { situations } = Route.useLoaderData();
  const speed = Route.useSearch().speed ?? DEFAULT_SPEED;
  const reduced = useReducedMotion();
  const loop = Math.max(...situations.map((s, i) => i * STAGGER_SECONDS + s.seconds / speed)) + HOLD_SECONDS;
  const clock: Clock = { wall: useWallClock(loop, reduced), speed, reduced };
  const passed = situations.filter((s, i) => replayOf(clock, i) >= s.seconds && s.verdict === "pass").length;
  const runDay = situations[0]?.run.slice(0, 10);
  return (
    <div className="flex min-h-dvh flex-col gap-4 bg-background px-6 pb-6 text-foreground">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-6 bg-background py-4">
        <div className="flex items-baseline gap-4">
          <h1 className="text-lg font-semibold">{situations.length} situations from the challenge pack, at the same time</h1>
          <p className="text-sm text-muted-foreground">AI guests talking to Fixie, each judged against how the team works. Replay of the run of {runDay}.</p>
        </div>
        <div className="flex items-center gap-4 text-sm">
          <span className="font-medium tabular-nums">
            Passed {passed} of {situations.length}
          </span>
          {!reduced && <span className="rounded-md bg-muted px-2 font-medium tabular-nums leading-6">×{speed}</span>}
        </div>
      </header>
      <ul className="grid grid-cols-1 gap-4 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
        {situations.map((s, i) => (
          <Tile key={s.id} s={s} t={replayOf(clock, i)} speed={speed} />
        ))}
      </ul>
    </div>
  );
}

type Shown = { line: Line; words: number | null };

/** What a tile shows at replay second `t`: whole lines, Fixie's reply streaming in, or Fixie typing. */
function frameOf(s: Situation, t: number, speed: number): { shown: Shown[]; typing: boolean } {
  const shown: Shown[] = [];
  let typing = false;
  s.lines.forEach((line, i) => {
    const before = i ? s.lines[i - 1]!.at : 0;
    if (line.who !== "fixie") {
      if (t >= line.at) shown.push({ line, words: null });
      return;
    }
    const words = line.text.split(/\s+/).length;
    const streams = Math.min((words / WORDS_PER_SECOND) * speed, (line.at - before) * 0.6);
    const from = line.at - streams;
    if (t >= line.at) shown.push({ line, words: null });
    else if (t >= from) shown.push({ line, words: Math.max(1, Math.ceil((words * (t - from)) / streams)) });
    else if (t >= before && i > 0) typing = true;
  });
  return { shown, typing };
}

function Tile({ s, t, speed }: { s: Situation; t: number; speed: number }) {
  const { shown, typing } = frameOf(s, t, speed);
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  });
  return (
    <li className="flex h-[36rem] flex-col overflow-hidden rounded-2xl border">
      <div className="flex flex-col gap-1 border-b px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-base font-semibold">{s.id}</span>
          <Verdict s={s} done={t >= s.seconds} />
        </div>
        <span className="truncate text-base text-muted-foreground" title={s.title}>
          {s.title}
        </span>
      </div>
      <div ref={scroller} className="flex min-h-0 flex-1 flex-col overflow-y-hidden p-4 [mask-image:linear-gradient(to_bottom,transparent,black_32px)]">
        <div className="mt-auto flex flex-col gap-3">
          {shown.map(({ line, words }, i) => (
            <Bubble key={i} line={line} words={words} />
          ))}
          {typing && <Typing />}
        </div>
      </div>
    </li>
  );
}

function Bubble({ line, words }: { line: Line; words: number | null }) {
  const guest = line.who === "guest";
  const text = words === null ? line.text : line.text.split(/(\s+)/).slice(0, words * 2 - 1).join("");
  return (
    <div
      className={cn(
        "flex shrink-0 flex-col gap-1 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300",
        guest ? "items-end motion-safe:zoom-in-95 motion-safe:slide-in-from-bottom-4" : "items-start",
      )}
    >
      {!guest && <Speaker line={line} />}
      <p className={cn("max-w-[88%] whitespace-pre-line rounded-2xl px-4 py-3 text-base", guest ? "bg-muted" : "bg-tint")}>{text}</p>
    </div>
  );
}

function Speaker({ line }: { line: Line }) {
  return (
    <span className="flex items-center gap-1 text-sm text-muted-foreground">
      {line.who === "fixie" && <FixieMark className="size-4" />}
      {line.who === "fixie" ? "Fixie" : (line.name ?? "Colleague")}
    </span>
  );
}

function Typing() {
  return (
    <div className="flex shrink-0 flex-col items-start gap-1 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200">
      <Speaker line={{ who: "fixie", text: "", at: 0 }} />
      <span role="status" aria-label="Fixie is typing" className="flex h-9 items-center gap-1 rounded-2xl bg-tint px-3">
        {[0, 150, 300].map((delay) => (
          <span key={delay} className="size-2 rounded-full bg-primary/60 motion-safe:animate-bounce" style={{ animationDelay: `${delay}ms` }} />
        ))}
      </span>
    </div>
  );
}

function Verdict({ s, done }: { s: Situation; done: boolean }) {
  if (!done) return <span className="rounded-md bg-muted px-2 text-sm leading-6 text-muted-foreground">Talking</span>;
  if (s.verdict === "pass")
    return (
      <span className="flex items-center gap-1 rounded-md bg-tint px-2 text-sm font-medium leading-6 text-primary">
        <CheckIcon className="size-4" />
        Pass
      </span>
    );
  return <span className="rounded-md bg-foreground px-2 text-sm font-medium leading-6 text-background">{s.verdict === "partial" ? "Partial" : "Fail"}</span>;
}
