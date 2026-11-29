import type { CallInfo, CallUtterance } from "@stayfix/contracts";
import { cn } from "@stayfix/ui/lib/utils";
import { useEffect, useRef, useState } from "react";

import { QuietButton } from "@/components/shell/buttons";
import { SCROLL } from "@/components/shell/panel";
import { Status } from "@/components/shell/status";
import { firstName } from "@/lib/format";
import { useLiveCall, type SpeakingNow } from "@/lib/use-live-call";

function useSeconds(call: CallInfo | null) {
  const [now, setNow] = useState(() => Date.now());
  const live = !!call && call.state !== "ended";
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [live]);
  if (!call) return 0;
  const end = call.endedAt ? Date.parse(call.endedAt) : now;
  return Math.max(0, Math.floor((end - Date.parse(call.startedAt)) / 1000));
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function who(call: CallInfo) {
  const names = call.participants.filter((p) => call.state === "ended" || !p.leftAt).map((p) => firstName(p.name));
  return [...new Set(names)].join(", ");
}

function stateWord(call: CallInfo) {
  if (call.state === "ended") return call.endReason === "failed" ? "Call failed" : "Call ended";
  if (call.state === "handing_over") return "Handing over";
  return "Call in progress";
}

function Line({ u }: { u: CallUtterance }) {
  return (
    <li className="flex gap-3 text-base leading-6">
      <span className="w-20 shrink-0 text-sm leading-6 text-muted-foreground tabular-nums">{time(u.startedAt)}</span>
      <span className="min-w-0">
        <span className="font-semibold">{firstName(u.speakerName)}</span> {u.text}
        {u.interrupted && <span className="text-muted-foreground"> (interrupted)</span>}
      </span>
    </li>
  );
}

function PartialLine({ p }: { p: SpeakingNow }) {
  return (
    <li className="flex gap-3 text-base leading-6 text-muted-foreground">
      <span className="w-20 shrink-0 text-sm leading-6">speaking</span>
      <span className="min-w-0">
        <span className="font-semibold">{firstName(p.speakerName)}</span> {p.text}
      </span>
    </li>
  );
}

/**
 * The guest's phone call in the group, while it runs: who is on, the transcript as it is spoken,
 * and the way in (a colleague takes over from Fixie) and out.
 */
export function LiveCall({ conversationId, className }: { conversationId: string; className?: string }) {
  const live = useLiveCall(conversationId, true);
  const seconds = useSeconds(live.call);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    list.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
  }, [live.lines.length, live.partials]);
  const call = live.call;
  if (!call) return null;
  const ended = call.state === "ended";
  const canJoin = call.state === "agent" && !live.joined;
  return (
    <section aria-label="Phone call" className={cn("shrink-0 pt-4", className)}>
      <div className="rounded-2xl border border-border py-3 pr-3 pl-4">
        <div className="flex items-center gap-3">
          <Status tone={ended ? "done" : "attention"}>{stateWord(call)}</Status>
          <p className="min-w-0 flex-1 truncate text-base">
            <span className="tabular-nums">{clock(seconds)}</span>
            <span className="text-muted-foreground"> · {who(call)}</span>
          </p>
          {canJoin && (
            <QuietButton size="sm" onClick={live.join}>
              Join call
            </QuietButton>
          )}
          {live.joined && (
            <QuietButton size="sm" onClick={live.hangUp}>
              End call
            </QuietButton>
          )}
        </div>
        {live.micProblem && (
          <p className="mt-2 text-sm text-destructive">{live.micProblem === "denied" ? "Allow the microphone for this site to join the call." : "No microphone was found."}</p>
        )}
        {(live.lines.length > 0 || live.partials.length > 0) && (
          <ol ref={list} aria-live="polite" className={cn("mt-3 flex max-h-60 flex-col gap-2 overflow-y-auto pr-1", SCROLL)}>
            {live.lines.map((u) => (
              <Line key={u.id} u={u} />
            ))}
            {!ended && live.partials.map((p) => <PartialLine key={p.speaker} p={p} />)}
          </ol>
        )}
      </div>
    </section>
  );
}
