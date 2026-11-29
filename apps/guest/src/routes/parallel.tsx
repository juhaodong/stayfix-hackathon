import { FixieMark } from "@stayfix/ui/compound/brand";
import { CheckIcon } from "@stayfix/ui/compound/icon";
import { Button } from "@stayfix/ui/core/components/ui/button";
import { cn } from "@stayfix/ui/lib/utils";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { useTab } from "@/lib/tab";

type Line = { who: "guest" | "fixie" | "staff"; name?: string; text: string; at: number };
type Situation = { id: string; title: string; language: string; verdict: "pass" | "partial" | "fail" | "fallback"; run: string; seconds: number; lines: Line[] };

export const Route = createFileRoute("/parallel")({
  validateSearch: (s: Record<string, unknown>): { speed?: number; autoplay?: 1 } => {
    const speed = Number(s.speed);
    return { ...(Number.isFinite(speed) && speed >= 1 && speed <= 60 ? { speed } : {}), ...(String(s.autoplay) === "1" ? { autoplay: 1 as const } : {}) };
  },
  loader: async () => (await import("@/showcase/replay.json")).default as { situations: Situation[] },
  component: ParallelPage,
});

const DEFAULT_SPEED = 10;
/** 16px where three rows of tiles still show a few lines each, 14px on smaller screens. */
const TEXT = "text-sm [@media(min-width:1536px)_and_(min-height:1000px)]:text-base";
/** Seconds of the final grid before the replay starts over. */
const HOLD_SECONDS = 6;
/** Each tile starts this many seconds after the one before it. */
const STAGGER_SECONDS = 0.4;
/** Fixie's reply streams at this many words a second, ending when the reply was stored. */
const WORDS_PER_SECOND = 25;

type Clock = { wall: number; speed: number; reduced: boolean; started: boolean };
/** Replay seconds of the tile at `index`: nothing before Start; everything over when motion is reduced. */
const replayOf = (c: Clock, index: number) =>
  !c.started ? Number.NEGATIVE_INFINITY : c.reduced ? Number.POSITIVE_INFINITY : (c.wall - index * STAGGER_SECONDS) * c.speed;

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

/** Wall seconds since run `run` started, starting over `loop` seconds later; still before a run and when motion is reduced. */
function useWallClock(loop: number, run: number | null, still: boolean): number {
  const [wall, setWall] = useState(0);
  useEffect(() => {
    setWall(0);
    if (run === null || still) return;
    const started = performance.now();
    const id = setInterval(() => setWall(((performance.now() - started) / 1000) % loop), 50);
    return () => clearInterval(id);
  }, [loop, run, still]);
  return wall;
}

/** A full-screen page for a screen recording: every situation of one judged simulator run, replayed side by side. */
function ParallelPage() {
  const { situations } = Route.useLoaderData();
  useTab(`${situations.length} situations · StayFix`, "🧩");
  const search = Route.useSearch();
  const speed = search.speed ?? DEFAULT_SPEED;
  const reduced = useReducedMotion();
  // Each Start or Restart is a new run: the clock starts again from zero.
  const [run, setRun] = useState<number | null>(search.autoplay ? 0 : null);
  const start = () => setRun((r) => (r ?? 0) + 1);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "r" && !e.metaKey && !e.ctrlKey && !e.altKey) setRun((r) => (r ?? 0) + 1);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  const started = run !== null;
  const loop = Math.max(...situations.map((s, i) => i * STAGGER_SECONDS + s.seconds / speed)) + HOLD_SECONDS;
  const clock: Clock = { wall: useWallClock(loop, run, reduced), speed, reduced, started };
  const passed = situations.filter((s, i) => replayOf(clock, i) >= s.seconds && s.verdict === "pass").length;
  const runDay = situations[0]?.run.slice(0, 10);
  return (
    <div className="flex h-dvh flex-col gap-3 overflow-hidden bg-background px-6 pb-6 text-foreground">
      <header className="flex shrink-0 items-center justify-between gap-6 pt-4">
        <div className="flex items-baseline gap-4">
          <h1 className="text-lg font-semibold">{situations.length} situations from the challenge pack, at the same time</h1>
          <p className="text-sm text-muted-foreground">AI guests talking to Fixie, each judged against how the team works. Replay of the run of {runDay}.</p>
        </div>
        <div className="flex items-center gap-4 text-sm">
          <span className="font-medium tabular-nums">
            Passed {passed} of {situations.length}
          </span>
          {!reduced && <span className="rounded-md bg-muted px-2 font-medium tabular-nums leading-6">×{speed}</span>}
          {started && (
            <Button variant="outline" onClick={start} title="Restart (R)">
              Restart
            </Button>
          )}
        </div>
      </header>
      <div className="relative min-h-0 flex-1">
        <ul className="grid h-full grid-cols-4 grid-rows-4 gap-3 lg:grid-cols-7 lg:grid-rows-2">
          {situations.map((s, i) => (
            <Tile key={s.id} s={s} t={replayOf(clock, i)} speed={speed} idle={!started} />
          ))}
        </ul>
        {!started && (
          <div className="absolute inset-0 flex items-center justify-center">
            <Button size="lg" onClick={start} autoFocus title="Start (R)" className="h-14 rounded-xl px-8 text-lg">
              Start the replay
            </Button>
          </div>
        )}
      </div>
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

function Tile({ s, t, speed, idle }: { s: Situation; t: number; speed: number; idle: boolean }) {
  const { shown, typing } = frameOf(s, t, speed);
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  });
  return (
    <li className={cn("flex min-h-0 flex-col overflow-hidden rounded-2xl border", TEXT)}>
      <div className="flex items-center gap-2 border-b px-4 py-2">
        <span className="font-semibold">{s.id}</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground" title={s.title}>
          {s.title}
        </span>
        <Verdict s={s} done={t >= s.seconds} idle={idle} />
      </div>
      <div ref={scroller} className="flex min-h-0 flex-1 flex-col overflow-y-hidden px-4 py-3 [mask-image:linear-gradient(to_bottom,transparent,black_32px)]">
        <div className="mt-auto flex flex-col gap-2">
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
      <p className={cn("max-w-[90%] whitespace-pre-line rounded-2xl px-3 py-2", guest ? "bg-muted" : "bg-tint")}>{text}</p>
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

function Verdict({ s, done, idle }: { s: Situation; done: boolean; idle: boolean }) {
  if (idle) return <span className="rounded-md bg-muted px-2 text-sm leading-6 text-muted-foreground">Ready</span>;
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
