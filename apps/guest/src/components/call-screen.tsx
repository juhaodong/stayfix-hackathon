import { FixieMark } from "@stayfix/ui/compound/brand";
import { MicrophoneIcon, PhoneIcon } from "@stayfix/ui/compound/icon";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { Button } from "@stayfix/ui/core/components/ui/button";
import { cn } from "@stayfix/ui/lib/utils";
import type { CallSpeaker, GuestRole, Message } from "@stayfix/contracts";
import { useEffect, useRef, useState } from "react";

import { StoredBubble } from "@/components/bubbles";

import { currentLanguage, useT } from "@/lib/i18n";
import type { GuestCall } from "@/lib/use-call";

/** The quiet round button in the chat's header that starts a call. */
export function CallButton({ call }: { call: GuestCall }) {
  const t = useT();
  return (
    <button
      type="button"
      aria-label={t("call.start")}
      title={t("call.start")}
      className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-foreground transition-colors outline-none hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50"
      onClick={call.start}
    >
      <PhoneIcon />
    </button>
  );
}

function useSeconds(since: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [since]);
  return since ? Math.max(0, Math.floor((now - Date.parse(since)) / 1000)) : 0;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** The call over the chat: who the guest talks with, what is happening, the last words said, mute and end. */
export function CallScreen({ call }: { call: GuestCall }) {
  const t = useT();
  const live = call.phase === "connecting" || call.phase === "live";
  const seconds = useSeconds(live ? (call.call?.startedAt ?? null) : null);
  if (call.phase === "idle") return null;
  const person = call.call?.participants.find((p) => p.speaker === "staff");
  const state = call.call?.state;
  const status =
    call.phase === "connecting"
      ? t("call.connecting")
      : call.phase === "ended"
        ? t("call.ended")
        : call.phase === "failed"
          ? t("call.failed")
          : call.phase === "denied"
            ? t("call.micDenied")
            : state === "handing_over" && person
              ? t("call.handingOver", { name: person.name.split(" ")[0]! })
              : state === "human" && person
                ? t("call.withPerson", { name: person.name.split(" ")[0]! })
                : call.agentSpeaking
                  ? t("call.speaking")
                  : t("call.listening");
  return (
    <div role="dialog" aria-modal="true" aria-label={t("call.start")} className="fixed inset-0 z-50 flex bg-background animate-in fade-in sm:items-center sm:justify-center">
      <div className="flex h-full w-full flex-col px-6 pt-16 pb-8 sm:h-[min(860px,calc(100dvh-4rem))] sm:max-w-[420px] sm:rounded-4xl sm:border sm:bg-background sm:pt-12">
        <div className="flex flex-col items-center gap-4 text-center">
          {state === "human" && person ? (
            <PersonAvatar name={person.name} className="size-24 text-lg" />
          ) : (
            <FixieMark className={cn("size-24", call.agentSpeaking && "animate-pulse")} />
          )}
          <div>
            <h1 className="text-lg font-semibold">{state === "human" && person ? person.name.split(" ")[0] : "Fixie"}</h1>
            <p className="mt-1 text-base text-muted-foreground" aria-live="polite">
              {status}
            </p>
            {live && <p className="mt-1 text-sm text-muted-foreground tabular-nums">{clock(seconds)}</p>}
            {currentLanguage() !== "en" && call.phase === "connecting" && <p className="mt-2 text-sm text-muted-foreground">{t("call.inEnglish")}</p>}
          </div>
        </div>

        <Transcript call={call} />

        <div className="mt-8 flex items-center justify-center gap-4">
          {live ? (
            <>
              <Button variant="outline" size="lg" className="h-11 rounded-xl px-4" aria-pressed={call.muted} onClick={() => call.setMuted(!call.muted)}>
                <MicrophoneIcon />
                {call.muted ? t("call.unmute") : t("call.mute")}
              </Button>
              <Button size="lg" className="h-11 rounded-xl px-4" onClick={call.hangUp}>
                <PhoneIcon />
                {t("call.hangUp")}
              </Button>
            </>
          ) : (
            <Button size="lg" className="h-11 rounded-xl px-4" onClick={call.dismiss}>
              {t("call.close")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** The conversation's phone calls, each as its lines in order. */
export function callsIn(messages: Message[]): Message[][] {
  const calls = new Map<string, Message[]>();
  for (const m of messages) if (m.callId) calls.set(m.callId, [...(calls.get(m.callId) ?? []), m]);
  return [...calls.values()];
}

/** A finished or running call in the chat: one line saying when, the transcript under it once opened. */
export function CallRecord({ lines, roles, accent }: { lines: Message[]; roles?: Map<string, GuestRole>; accent?: string | null }) {
  const t = useT();
  const at = new Date(lines[0]!.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return (
    <details data-call={lines[0]!.callId ?? undefined} className="group self-stretch rounded-2xl border border-border px-4 py-3">
      <summary className="flex min-h-6 cursor-pointer list-none items-center gap-2 text-sm text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <PhoneIcon />
        {t("call.record", { time: at })}
      </summary>
      <div className="mt-3 flex flex-col gap-3">
        {lines.map((m, i) => (
          <StoredBubble key={m.id} m={m} labelled={i === 0 || lines[i - 1]!.role !== m.role} roles={roles} accent={accent} />
        ))}
      </div>
    </details>
  );
}

type Line = { key: string; speaker: CallSpeaker; who: string; text: string; live: boolean };

/** Everything said in the call, newest at the bottom: what is being said now shows as it is heard or spoken. */
function Transcript({ call }: { call: GuestCall }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const nameOf = (speaker: CallSpeaker, name?: string) => (speaker === "guest" ? t("call.you") : speaker === "agent" ? "Fixie" : (name ?? "").split(" ")[0]!);
  const staffName = call.call?.participants.find((p) => p.speaker === "staff")?.name;
  const lines: Line[] = [
    ...call.lines.map((u) => ({ key: u.id, speaker: u.speaker, who: nameOf(u.speaker, u.speakerName), text: u.text, live: false })),
    ...(["agent", "staff", "guest"] as const).flatMap((s) => {
      const text = call.speaking[s];
      return text ? [{ key: `live-${s}`, speaker: s, who: nameOf(s, staffName), text, live: true }] : [];
    }),
  ];
  const last = lines.at(-1);
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight, behavior: "smooth" });
  }, [lines.length, last?.text]);
  return (
    <div ref={box} aria-live="polite" className="mt-8 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
      {/* On a phone the lines gather above the controls; in the column on a larger screen they follow the status. */}
      <div className="flex-1 sm:hidden" />
      {lines.map((l, i) => {
        const guest = l.speaker === "guest";
        const older = i < lines.length - 3;
        return (
          <div key={l.key} className={cn("flex max-w-[85%] flex-col gap-1 transition-opacity", guest ? "items-end self-end" : "items-start self-start", older && "opacity-60")}>
            <span className="text-sm text-muted-foreground">{l.who}</span>
            <p className={cn("rounded-2xl px-4 py-2 text-base", guest ? "bg-primary text-primary-foreground" : "bg-muted text-foreground", l.live && "opacity-70")}>{l.text}</p>
          </div>
        );
      })}
    </div>
  );
}
