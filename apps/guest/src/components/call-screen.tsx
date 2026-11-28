import { FixieMark } from "@stayfix/ui/compound/brand";
import { MicrophoneIcon, PhoneIcon } from "@stayfix/ui/compound/icon";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { Button } from "@stayfix/ui/core/components/ui/button";
import { cn } from "@stayfix/ui/lib/utils";
import type { GuestRole, Message } from "@stayfix/contracts";
import { useEffect, useState } from "react";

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
  const captions = call.lines.slice(-2);
  return (
    <div role="dialog" aria-modal="true" aria-label={t("call.start")} className="fixed inset-0 z-50 flex flex-col bg-background px-6 pt-16 pb-8 animate-in fade-in">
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

      <div className="mt-8 flex flex-1 flex-col justify-end gap-3 overflow-hidden" aria-live="polite">
        {captions.map((u) => (
          <p key={u.id} className={cn("text-base", u.speaker === "guest" ? "text-right text-muted-foreground" : "text-left text-foreground")}>
            {u.text}
          </p>
        ))}
      </div>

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
  );
}

/** The conversation's phone calls, each as its lines in order. */
export function callsIn(messages: Message[]): Message[][] {
  const calls = new Map<string, Message[]>();
  for (const m of messages) if (m.callId) calls.set(m.callId, [...(calls.get(m.callId) ?? []), m]);
  return [...calls.values()];
}

/** A finished or running call in the chat: one line saying when, the transcript under it once opened. */
export function CallRecord({ lines, roles }: { lines: Message[]; roles?: Map<string, GuestRole> }) {
  const t = useT();
  const at = new Date(lines[0]!.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return (
    <details className="group self-stretch rounded-2xl border border-border px-4 py-3">
      <summary className="flex min-h-6 cursor-pointer list-none items-center gap-2 text-sm text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <PhoneIcon />
        {t("call.record", { time: at })}
      </summary>
      <div className="mt-3 flex flex-col gap-3">
        {lines.map((m, i) => (
          <StoredBubble key={m.id} m={m} labelled={i === 0 || lines[i - 1]!.role !== m.role} roles={roles} />
        ))}
      </div>
    </details>
  );
}
