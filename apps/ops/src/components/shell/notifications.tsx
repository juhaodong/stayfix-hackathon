import { BellIcon, CloseIcon } from "@stayfix/ui/compound/icon";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { boardQueryFor, FIXTURES, ME } from "@/lib/api";
import { chime, setSoundOn, useSoundOn } from "@/lib/chime";
import { firstName } from "@/lib/format";
import { unreadCount, useSeen } from "@/lib/seen";
import { alertsOf, type Alert } from "@/lib/notify";
import { usePanel } from "@/lib/panel";
import { PrimaryButton } from "./buttons";
import { boardCasesQuery } from "@/lib/queries";

const SEEN_KEY = "stayfix.alerts-seen";
/** More new alerts than this in one read of the board are said as one summary. */
const BURST = 3;

/**
 * `window.dispatchEvent(new CustomEvent(QUIET_EVENT, { detail: { ms } }))` just before a bulk change (a
 * demo reset or import): for `ms` (default `QUIET_MS`, at most 2 min) what it brings is taken as known,
 * with no toast and no chime.
 */
export const QUIET_EVENT = "stayfix:quiet-alerts";
const QUIET_MS = 30_000;
const QUIET_MAX_MS = 120_000;
/** Until when alerts stay quiet after a quiet event asking for `ms`, given the quiet already running until `until`. */
export const quietAfter = (ms: unknown, now: number, until: number): number => Math.max(until, now + (typeof ms === "number" && ms > 0 ? Math.min(ms, QUIET_MAX_MS) : QUIET_MS));
let quietUntil = 0;
if (typeof window !== "undefined")
  window.addEventListener(QUIET_EVENT, (e) => {
    quietUntil = quietAfter((e as CustomEvent<{ ms?: number } | undefined>).detail?.ms, Date.now(), quietUntil);
  });
const quiet = () => Date.now() < quietUntil;
const DISMISSED_KEY = "stayfix.alerts-prompt-dismissed";

const readSeen = (): Set<string> | null => {
  try {
    const raw = sessionStorage.getItem(SEEN_KEY);
    return raw ? new Set(JSON.parse(raw) as string[]) : null;
  } catch {
    return null;
  }
};
const writeSeen = (seen: Set<string>) => {
  try {
    sessionStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-200)));
  } catch {
    // Storage blocked: alerts may repeat after a reload.
  }
};

const supported = () => typeof window !== "undefined" && "Notification" in window;

const permissionListeners = new Set<() => void>();
const permissionChanged = () => permissionListeners.forEach((l) => l());
function usePermission(): NotificationPermission | "unsupported" {
  return useSyncExternalStore(
    (l) => (permissionListeners.add(l), () => permissionListeners.delete(l)),
    () => (supported() ? Notification.permission : "unsupported"),
  );
}

/**
 * Alerts the signed-in colleague when Fixie hands a case over, a job needs someone, or a guest has
 * waited too long: a toast in the console, and a browser notification when allowed. What is on the
 * board when the console opens is taken as known. Mount once.
 */
export function useAlerts() {
  const { data } = useQuery({ ...boardCasesQuery(boardQueryFor("all")), enabled: !FIXTURES });
  const panel = usePanel();
  const open = useRef(panel);
  open.current = panel;
  const seen = useRef<Set<string> | null>(readSeen());
  const read = useSeen();
  const before = useRef<{ needs: Set<string>; last: Map<string, string> } | null>(null);

  // The chime: a case newly needs someone, or a guest wrote in a case the viewer holds. The tab's
  // title counts the groups with messages the viewer has not read.
  useEffect(() => {
    if (!data) return;
    const cards = [...data.needsYou, ...(data.waitingForOthers ?? []), ...data.onTrack];
    const needs = new Set(cards.filter((c) => c.handler?.state === "needs_someone").map((c) => c.caseId));
    const last = new Map(cards.map((c) => [c.caseId, c.activity?.last?.at ?? ""]));
    const was = before.current;
    if (was) {
      const added = [...needs].filter((id) => !was.needs.has(id)).length;
      const newlyNeeded = added > 0 && added <= BURST;
      const guestWrote = cards.some((c) => {
        const l = c.activity?.last;
        return c.handler?.state === "person" && c.handler.person?.id === ME.id && !!l && !!c.guestName && l.who === firstName(c.guestName) && l.at > (was.last.get(c.caseId) ?? "");
      });
      if ((newlyNeeded || guestWrote) && !quiet()) chime();
    }
    before.current = { needs, last };
  }, [data]);
  useEffect(() => {
    if (!data) return;
    const rows = [...data.needsYou, ...(data.waitingForOthers ?? []), ...data.onTrack, ...data.chatting];
    const unread = rows.filter((r) => r.activity && unreadCount(r.activity.unreadAt, read[r.activity.conversationId]) > 0).length;
    document.title = unread ? `(${unread}) StayFix Ops` : "StayFix Ops";
  }, [data, read]);

  useEffect(() => {
    if (!data) return;
    const alerts = alertsOf(data);
    if (!seen.current) {
      seen.current = new Set(alerts.map((a) => a.key));
      writeSeen(seen.current);
      return;
    }
    const fresh = alerts.filter((a) => !seen.current!.has(a.key));
    if (!fresh.length) return;
    for (const a of fresh) seen.current.add(a.key);
    writeSeen(seen.current);
    if (quiet()) return;
    // Many at once is a bulk change (a demo import, a restore), not news one by one: one line for all.
    if (fresh.length > BURST) {
      toast(`${fresh.length} cases need someone`, { id: "alerts-burst", description: "They are at the top of Cases.", action: { label: "Open", onClick: () => open.current.openCase(fresh[0]!.caseId) } });
      return;
    }
    for (const a of fresh) show(a, () => (a.conversationId ? open.current.openChat(a.conversationId) : open.current.openCase(a.caseId)));
  }, [data]);
}

function show(a: Alert, go: () => void) {
  toast(a.title, { id: a.key, description: a.body, duration: 8000, action: { label: "Open", onClick: go } });
  if (!supported() || Notification.permission !== "granted") return;
  try {
    // Shown outside the console (lock screen, notification centre): no guest name or words.
    const n = new Notification(a.title, { body: "Open StayFix to see it.", tag: a.key, icon: "/favicon.svg" });
    n.onclick = () => {
      window.focus();
      go();
      n.close();
    };
  } catch {
    // Some browsers only notify from a service worker: the toast still says it.
  }
}

const promptDismissed = () => {
  try {
    return localStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
};

/** Asks, in the sidebar, whether to send browser notifications as well. */
export function AlertsPrompt() {
  const permission = usePermission();
  const [dismissed, setDismissed] = useState(promptDismissed);
  if (permission !== "default" || dismissed || FIXTURES) return null;
  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      // Storage blocked: the card comes back next time.
    }
  };
  const allow = async () => {
    await Notification.requestPermission();
    permissionChanged();
  };
  return (
    <section aria-label="Notifications" className="relative mx-1 mb-2 rounded-xl border border-border bg-background p-3 text-base">
      <button type="button" aria-label="Not now" onClick={dismiss} className="absolute top-2 right-2 cursor-pointer rounded-md p-1 text-muted-foreground hover:bg-muted">
        <CloseIcon className="size-4" />
      </button>
      <p className="flex items-center gap-2 pr-6 font-medium">
        <BellIcon className="size-4 shrink-0" />
        Notifications
      </p>
      <p className="mt-1 text-sm text-muted-foreground">Hear about a handover even when this tab is in the background.</p>
      <PrimaryButton size="sm" className="mt-2 w-full" onClick={() => void allow()}>
        Turn on
      </PrimaryButton>
    </section>
  );
}

/** The chime's switch, kept in this browser. */
export function SoundToggle() {
  const on = useSoundOn();
  if (FIXTURES) return null;
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => setSoundOn(!on)}
      className="mx-1 mb-2 flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <BellIcon className="size-4 shrink-0" />
      {on ? "Sound on" : "Sound off"}
    </button>
  );
}
