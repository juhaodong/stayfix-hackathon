import { FixieMark } from "@stayfix/ui/compound/brand";
import { CheckIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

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
const HOLD_SECONDS = 6;

/** Replay seconds since the page opened, at `speed`, starting over after the longest run and a pause. */
function useReplayClock(speed: number, longest: number): number {
  const [t, setT] = useState(0);
  useEffect(() => {
    const started = performance.now();
    const loop = longest + HOLD_SECONDS * speed;
    const id = setInterval(() => setT((((performance.now() - started) / 1000) * speed) % loop), 100);
    return () => clearInterval(id);
  }, [speed, longest]);
  return t;
}

/** A full-screen page for a screen recording: every situation of one judged simulator run, replayed side by side. */
function ParallelPage() {
  const { situations } = Route.useLoaderData();
  const speed = Route.useSearch().speed ?? DEFAULT_SPEED;
  const longest = Math.max(...situations.map((s) => s.seconds));
  const t = useReplayClock(speed, longest);
  const done = situations.filter((s) => t >= s.seconds);
  const passed = done.filter((s) => s.verdict === "pass").length;
  const runDay = situations[0]?.run.slice(0, 10);
  return (
    <div className="flex h-dvh flex-col gap-4 bg-background p-6 text-foreground">
      <header className="flex items-center justify-between gap-6">
        <div className="flex items-baseline gap-4">
          <h1 className="text-lg font-semibold">{situations.length} situations from the challenge pack, at the same time</h1>
          <p className="text-sm text-muted-foreground">AI guests talking to Fixie, each judged against how the team works. Replay of the run of {runDay}.</p>
        </div>
        <div className="flex items-center gap-4 text-sm">
          <span className="font-medium">
            Passed {passed} of {situations.length}
          </span>
          <span className="rounded-md bg-muted px-2 font-medium tabular-nums leading-6">×{speed}</span>
        </div>
      </header>
      <ul className="grid min-h-0 flex-1 grid-cols-7 grid-rows-2 gap-3">
        {situations.map((s) => (
          <Tile key={s.id} s={s} t={t} />
        ))}
      </ul>
    </div>
  );
}

function Tile({ s, t }: { s: Situation; t: number }) {
  const shown = s.lines.filter((l) => l.at <= t);
  const next = s.lines.find((l) => l.at > t);
  const writing = next?.who === "fixie" && shown.at(-1)?.who === "guest";
  return (
    <li className="flex min-h-0 flex-col overflow-hidden rounded-2xl border">
      <div className="flex flex-col gap-1 border-b px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold">{s.id}</span>
          <Verdict s={s} done={t >= s.seconds} />
        </div>
        <span className="truncate text-sm text-muted-foreground" title={s.title}>
          {s.title}
        </span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col justify-end gap-2 overflow-hidden p-3 [mask-image:linear-gradient(to_bottom,transparent,black_32px)]">
        {shown.map((l) => (
          <Bubble key={`${l.at}-${l.who}`} line={l} />
        ))}
        {writing && <p className="text-sm text-muted-foreground">Fixie is writing…</p>}
      </div>
    </li>
  );
}

function Bubble({ line }: { line: Line }) {
  const guest = line.who === "guest";
  return (
    <div className={cn("flex shrink-0 flex-col gap-1 animate-in fade-in duration-300", guest ? "items-end" : "items-start")}>
      {!guest && (
        <span className="flex items-center gap-1 text-sm text-muted-foreground">
          {line.who === "fixie" && <FixieMark className="size-4" />}
          {line.who === "fixie" ? "Fixie" : (line.name ?? "Colleague")}
        </span>
      )}
      <p className={cn("max-w-[92%] whitespace-pre-line rounded-2xl px-3 py-2 text-sm", guest ? "bg-muted" : "bg-tint")}>{line.text}</p>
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
