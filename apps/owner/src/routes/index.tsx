import type { DecidedDecision, OwnerOverview, OwnerTicketView, OwnerListItem } from "@stayfix/contracts";
import { Button } from "@stayfix/ui/core/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@stayfix/ui/core/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@stayfix/ui/core/components/ui/select";
import { Skeleton } from "@stayfix/ui/core/components/ui/skeleton";
import { Textarea } from "@stayfix/ui/core/components/ui/textarea";
import { cn } from "@stayfix/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { StayFixMark } from "@stayfix/ui/compound/brand";
import { CheckIcon, CloseIcon, WifiOffIcon } from "@stayfix/ui/compound/icon";
import { useEffect, useMemo, useRef, useState } from "react";

import { ApartmentCard } from "@/components/apartment-card";
import { RecentWork } from "@/components/recent-work";
import { dateAt, eur, placeWords, titleNamesPlace } from "@/components/words";
import { API_URL, api, ApiError, failureShown, isUnreachable, newKey, reasonSentence, refused, retryDelay, retryWhileUnreachable, SAY_AFTER_MS, type SignedIn } from "@/lib/api";
import { DID_NOT_GO_THROUGH, judge } from "@/lib/decision";

type Search = { owner?: string };

export const Route = createFileRoute("/")({
  validateSearch: (s: Record<string, unknown>): Search => ({ owner: typeof s.owner === "string" ? s.owner : undefined }),
  component: Portal,
});

/**
 * The portal keeps itself current without a reload (O4): the overview is asked again when the
 * owner comes back to the tab or the network returns, whatever its age, and on its interval only while
 * the tab is visible. A refetch replaces the data only: a note being typed and a decided card that is
 * kept live in the cards' own state (keyed by `requestKey`), not in the query.
 */
const CURRENT = { refetchOnWindowFocus: "always", refetchOnReconnect: "always", refetchIntervalInBackground: false } as const;

/** The owner portal: one page — what needs your OK, your apartments, recent work. */
function Portal() {
  const { owner } = Route.useSearch();
  const navigate = useNavigate({ from: "/" });
  // The mock sign-in list never changes: asked once.
  const owners = useQuery({ queryKey: ["owners"], queryFn: () => api<OwnerListItem[]>("/owners"), staleTime: Infinity });
  const remembered = rememberedOwner();
  useEffect(() => {
    if (owner) rememberOwner(owner);
    else if (remembered) void navigate({ search: { owner: remembered }, replace: true });
  }, [owner, remembered, navigate]);
  if (!owner) return remembered ? null : <OwnerPicker owners={owners} onPick={(id) => void navigate({ search: { owner: id } })} />;
  return <SignedInPortal ownerId={owner} owners={owners} />;
}

const OWNER_KEY = "stayfix.owner";
const rememberedOwner = (): string | null => {
  try {
    return localStorage.getItem(OWNER_KEY);
  } catch {
    return null;
  }
};
const rememberOwner = (id: string | null) => {
  try {
    if (id) localStorage.setItem(OWNER_KEY, id);
    else localStorage.removeItem(OWNER_KEY);
  } catch {
    // A private window: the choice lasts for this page only.
  }
};

/** The bare address (the demo's QR code): which owner are you? One tap signs in and is remembered on this device. */
function OwnerPicker({ owners, onPick }: { owners: ReturnType<typeof useQuery<OwnerListItem[]>>; onPick: (id: string) => void }) {
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-8 px-6 py-8 sm:px-12 sm:py-12">
      <header className="flex items-center gap-4">
        <StayFixMark className="size-8" />
        <span className="font-heading text-lg font-semibold tracking-tight">StayFix for owners</span>
      </header>
      <div className="flex flex-col gap-2">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Which owner are you?</h1>
        <p className="text-base text-muted-foreground">This is a demo: pick an owner to see their apartments and the repairs waiting for their OK. You can switch at any time.</p>
      </div>
      {owners.isPending && <Skeleton className="h-48 rounded-xl" />}
      {owners.isError && (
        <div role="status" className="flex flex-col items-start gap-2">
          <p className="text-base font-semibold">We can&apos;t connect right now.</p>
          <button type="button" onClick={() => void owners.refetch()} className="min-h-11 cursor-pointer text-base font-medium underline underline-offset-2">
            Try again
          </button>
        </div>
      )}
      <ul className="flex flex-col gap-3">
        {(owners.data ?? []).map((o) => (
          <li key={o.id}>
            <button
              type="button"
              onClick={() => onPick(o.id)}
              className="flex w-full cursor-pointer flex-col items-start gap-1 rounded-xl border border-border bg-card p-4 text-left outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="flex w-full flex-wrap items-baseline justify-between gap-x-3">
                <span className="text-base font-semibold">{o.name}</span>
                {o.waiting > 0 && <span className="text-sm font-medium text-primary">{o.waiting === 1 ? "1 repair waits for your OK" : `${o.waiting} repairs wait for your OK`}</span>}
              </span>
              <span className="text-sm text-muted-foreground">
                {o.apartments.length === 1 ? o.apartments[0] : `${o.apartments.length} apartments: ${o.apartments.slice(0, 3).join(", ")}${o.apartments.length > 3 ? "…" : ""}`}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The owner portal for one signed-in owner. */
function SignedInPortal({ ownerId, owners }: { ownerId: string; owners: ReturnType<typeof useQuery<OwnerListItem[]>> }) {
  const navigate = useNavigate({ from: "/" });
  // No event stream for owners (the staff one carries guests' names): the portal asks again instead.
  // The overview answers only the owner signed in: the mock sign-in sends who that is.
  const signedInAs = owners.data?.find((x) => x.id === ownerId);
  const overview = useQuery({
    queryKey: ["owner", ownerId],
    queryFn: () => api<OwnerOverview>(`/owners/${ownerId}`, { as: { id: ownerId, name: signedInAs?.name ?? ownerId } }),
    ...CURRENT,
    refetchInterval: 5_000,
    // While the server cannot be reached, it keeps trying (2 s, 4 s … 30 s); a 4xx is not retried.
    retry: retryWhileUnreachable,
    retryDelay,
  });
  const o = overview.data;
  // The overview could not be refreshed: sticky from its first failed try until it succeeds,
  // said after two failed tries or SAY_AFTER_MS (one failed 5-second poll is no news), with the time
  // it was last known to be current: its last success.
  const failingNow = overview.failureCount > 0 && isUnreachable(overview.failureReason);
  const failedSince = useRef<number | null>(null);
  const okAt = useRef(overview.dataUpdatedAt);
  if (overview.dataUpdatedAt !== okAt.current) {
    okAt.current = overview.dataUpdatedAt;
    failedSince.current = null;
  }
  if (failingNow && failedSince.current === null) failedSince.current = Date.now();
  const failing = failedSince.current !== null;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!failing) return;
    const timer = window.setTimeout(() => tick((n) => n + 1), SAY_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [failing]);
  const staleSince = o && failing && failureShown(overview.failureCount, failedSince.current, Date.now()) ? overview.dataUpdatedAt : null;
  const me: SignedIn | null = o ? { id: o.owner.id, name: o.owner.name } : null;
  const name = owners.data?.find((x) => x.id === ownerId)?.name ?? (o?.owner.id === ownerId ? o.owner.name : undefined);
  // A request being decided, or just decided, keeps its place: the api drops it from the list
  // when it commits, and no other card may move under the pointer. Pinned at the click, kept for its
  // result line, then let go. Switching owner lets every kept card go.
  const [kept, setKept] = useState<Record<string, Kept>>({});
  useEffect(() => setKept({}), [ownerId]);
  const order = useRef<string[]>([]);
  const waiting = useMemo(() => {
    if (!o) return [];
    const list = inPlace(
      order.current,
      o.awaitingApproval.map((t) => ({ key: requestKey(t), t })),
      Object.values(kept).filter((k) => k.ownerId === o.owner.id),
    );
    order.current = list.map((x) => x.key);
    return list;
  }, [o, kept]);
  const heading = useRef<HTMLHeadingElement>(null);
  // A decided card keeps its place while the pointer is in the list: folding it would bring
  // the next card's buttons under a pointer that has not moved. Keyboard focus holds only while it is
  // on a waiting card's note or buttons, never on a result line. Only on a device with hover; on a
  // touch screen it folds after its time as before.
  const canHover = useMediaQuery("(hover: hover)");
  const [pointerIn, setPointerIn] = useState(false);
  const [focusIn, setFocusIn] = useState(false);
  const hold = canHover && (pointerIn || focusIn);
  const keep = (key: string, change: (k: Kept | undefined) => Kept | null) =>
    setKept(({ [key]: k, ...rest }) => {
      const next = change(k);
      return next ? { ...rest, [key]: next } : rest;
    });

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-12 px-6 py-8 sm:px-12 sm:py-12">
      <header className="flex flex-wrap items-center gap-4">
        <StayFixMark className="size-8" />
        {/* The name in the greeting is the demo's sign-in switcher (mock sign-in): said once, kept quiet. */}
        <h1 className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1 font-heading text-lg font-semibold tracking-tight">
          Hello,
          {/* The account id is never shown: while the owners list loads, a placeholder of the name's
              height; after that the switcher, with "Sign in as…" when the id matches nobody. */}
          {owners.isPending && !name ? (
            <Skeleton aria-hidden className="h-6 w-32 rounded-lg" />
          ) : (
            <Select value={name ? ownerId : null} onValueChange={(v) => v && void navigate({ search: { owner: v } })}>
              <SelectTrigger
                aria-label="Signed in as"
                className="h-auto w-auto gap-1 rounded-lg border-0 bg-transparent py-0 pr-1 pl-0 text-lg font-semibold whitespace-normal text-foreground shadow-none hover:bg-transparent hover:text-muted-foreground data-[size=default]:h-auto dark:bg-transparent dark:hover:bg-transparent [&_svg:not([class*='size-'])]:size-5"
              >
                <SelectValue placeholder="Sign in as…">{name}</SelectValue>
              </SelectTrigger>
              {/* Opens below the name, left-aligned, as wide as the longest name (not over the greeting). */}
              <SelectContent alignItemWithTrigger={false} align="start" className="w-auto min-w-56">
                {(owners.data ?? []).map((x) => (
                  <SelectItem key={x.id} value={x.id}>
                    {x.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </h1>
        <button
          type="button"
          onClick={() => {
            rememberOwner(null);
            void navigate({ search: {} });
          }}
          className="min-h-11 cursor-pointer text-sm font-medium text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          Switch owner
        </button>
      </header>

      {staleSince && (
        <p role="status" className="-mt-6 flex items-start gap-3 text-base text-warning">
          <WifiOffIcon className="shrink-0" />
          Not updated since {clockOf(staleSince)}. Trying again…
        </p>
      )}
      {!o && failing && (
        // Nothing to show yet: said in plain words, and it keeps trying by itself.
        <div role="status" className="flex flex-col items-start gap-2 py-12">
          <p className="text-lg font-semibold">We can&apos;t connect right now. Trying again…</p>
          <button type="button" onClick={() => void overview.refetch()} className="min-h-11 cursor-pointer text-base font-medium underline underline-offset-2">
            Try again
          </button>
        </div>
      )}
      {!o && !failing && overview.error && <p className="py-12 text-base text-muted-foreground">{overview.error.message}</p>}
      {!o && !failing && !overview.error && <Skeleton className="h-60 rounded-xl" />}
      {o && me && (
        <>
          <section className="flex flex-col gap-4">
            <h2 ref={heading} tabIndex={-1} className="text-lg font-semibold outline-none">
              Waiting for your OK
            </h2>
            <div
              data-waiting-list
              className="flex flex-col gap-4"
              onPointerEnter={(e) => e.pointerType !== "touch" && setPointerIn(true)}
              onPointerLeave={() => setPointerIn(false)}
              // Focus holds only on a control of a card still waiting (its note, Decline, Approve) and only
              // the keyboard's: not the button a mouse just clicked, not a decided card's result line.
              onFocus={(e) => setFocusIn(e.target.matches("textarea:focus-visible, button:focus-visible") && !e.target.closest("[data-decided]"))}
              onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocusIn(false)}
            >
              {waiting.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing to approve. Repairs up to {eur(o.owner.approvalLimitEur)} go ahead without asking you.</p>
              ) : (
                waiting.map(({ key, t }) => (
                  <ApprovalCard
                    key={key}
                    t={t}
                    me={me}
                    overview={o}
                    result={kept[key] ? kept[key].line : undefined}
                    hold={hold}
                    heading={heading}
                    onPin={() => keep(key, () => ({ key, t, line: null, ownerId: me.id }))}
                    onDone={(line) => keep(key, (k) => (k ? { ...k, line } : null))}
                    onUnpin={() => keep(key, () => null)}
                    onGone={() => keep(key, () => null)}
                  />
                ))
              )}
            </div>
          </section>

          <section className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h2 className="text-lg font-semibold">Your apartments</h2>
              <p className="text-sm text-muted-foreground">{glance(o.units)}</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {o.units.map((u) => (
                <ApartmentCard key={u.id} u={u} me={me} />
              ))}
            </div>
          </section>

          <section className="flex flex-col gap-4">
            <h2 className="text-lg font-semibold">Recent work</h2>
            <RecentWork rows={o.recent} />
          </section>
        </>
      )}
    </div>
  );
}

/** "8 apartments · 4 with guests tonight · 1 open repair": the apartments at a glance. */
function glance(units: OwnerOverview["units"]): string {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const guests = units.filter((u) => u.occupied).length;
  const open = units.reduce((n, u) => n + u.openIssues, 0);
  return [plural(units.length, "apartment", "apartments"), `${guests} with guests tonight`, open ? plural(open, "open repair", "open repairs") : "no open repairs"].join(" · ");
}

/** "11:41": the time on this screen. */
const clockOf = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** A decision with no answer after this ends: what happened is then not known. */
const DECISION_TIMEOUT_MS = 30_000;

/** How long a decision may go unanswered before the card says it is still trying. */
const STILL_TRYING_MS = 10_000;

/** Whether a media query matches, kept up to date. */
function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setMatches(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [query]);
  return matches;
}

/** One request: a ticket asked again with a new estimate is a new request, and a new card. */
const requestKey = (t: OwnerTicketView) => `${t.id}:${t.approval?.requestedAt ?? ""}`;

/** A request kept on the page while it is decided (`line` null) and while its result shows. */
type Kept = { key: string; t: OwnerTicketView; line: string | null; ownerId: string };
type Row = { key: string; t: OwnerTicketView };

/**
 * The cards in the order they were shown: what is still waiting or kept stays where it was relative to
 * its neighbours; a request new to the page goes after the waiting one before it in the api's order
 * (or before the first one shown), so it never lands above a kept card.
 */
function inPlace(shown: string[], live: Row[], kept: Kept[]): Row[] {
  const byKey = new Map<string, Row>([...kept.map((k) => [k.key, { key: k.key, t: k.t }] as const), ...live.map((r) => [r.key, r] as const)]);
  const list = shown.filter((k) => byKey.has(k));
  live.forEach((r, i) => {
    if (list.includes(r.key)) return;
    const before = live.slice(0, i).findLast((x) => list.includes(x.key));
    const firstLive = list.findIndex((k) => live.some((x) => x.key === k));
    list.splice(before ? list.indexOf(before.key) + 1 : firstLive === -1 ? list.length : firstLive, 0, r.key);
  });
  for (const k of kept) if (!list.includes(k.key)) list.push(k.key);
  return list.map((k) => byKey.get(k)!);
}

/** How long the result line stays before the card leaves, and how long leaving takes. */
const RESULT_MS = 4_000;
const LEAVE_MS = 300;

function ApprovalCard({
  t,
  me,
  overview,
  result,
  hold,
  heading,
  onPin,
  onDone,
  onUnpin,
  onGone,
}: {
  t: OwnerTicketView;
  me: SignedIn;
  /** The overview as last read: a decision we could not confirm is settled only by what it shows. */
  overview: OwnerOverview | undefined;
  /** undefined: waiting; null: a decision on its way (pinned); the result ("You declined €980."). */
  result: string | null | undefined;
  /** The pointer or keyboard focus is in the list: a decided card does not fold yet. */
  hold: boolean;
  /** Where keyboard focus goes when the card leaves. */
  heading: React.RefObject<HTMLHeadingElement | null>;
  onPin: () => void;
  onDone: (line: string) => void;
  onUnpin: () => void;
  onGone: () => void;
}) {
  const [note, setNote] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLParagraphElement>(null);
  /** The decision was made from the keyboard (a click with no pointer: `detail` 0). */
  const byKeyboard = useRef(false);
  // Decided: the card keeps its place and height for RESULT_MS with the result where its controls
  // were (they stay laid out but invisible, so nothing moves under the pointer), and after that for as
  // long as the list holds it; then it folds away in LEAVE_MS (no animation with reduced
  // motion).
  const [height, setHeight] = useState<number | "auto">("auto");
  const gone = useRef(onGone);
  gone.current = onGone;
  const decided = typeof result === "string";
  const [due, setDue] = useState(false);
  const [folding, setFolding] = useState(false);
  useEffect(() => {
    setDue(false);
    if (!decided) return;
    if (byKeyboard.current) line.current?.focus();
    const t = window.setTimeout(() => setDue(true), RESULT_MS);
    return () => window.clearTimeout(t);
  }, [decided]);
  // Once it starts folding it finishes, even if the pointer comes back.
  useEffect(() => {
    if (due && !hold) setFolding(true);
  }, [due, hold]);
  useEffect(() => {
    if (!folding) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    setHeight(box.current?.offsetHeight ?? 0); // from its height in px...
    frame = window.requestAnimationFrame(() => (frame = window.requestAnimationFrame(() => setHeight(0)))); // ...to 0
    const remove = window.setTimeout(() => {
      // Focus in the leaving card goes to the section's heading, not into the next card's controls.
      if (box.current?.contains(document.activeElement)) heading.current?.focus();
      gone.current();
    }, reduced ? 0 : LEAVE_MS);
    return () => {
      window.clearTimeout(remove);
      window.cancelAnimationFrame(frame);
    };
  }, [folding, heading]);
  const qc = useQueryClient();
  /**
   * The decision did not go through: said on the card, where the person clicked, in the
   * error colour; the card stays as it was, note kept, buttons usable.
   */
  const [failed, setFailed] = useState<string | null>(null);
  /** No answer after STILL_TRYING_MS: "Still trying…". Still one request: a second click cannot send another. */
  const [slow, setSlow] = useState(false);
  const slowTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(slowTimer.current), []);
  /**
   * The act being decided: its Idempotency-Key, made at the click, sent again only by this
   * same decision's "Try again" (same choice, same note) after a failure with no definite answer;
   * dropped at a success or a refusal. Another choice or another note is another act.
   */
  const act = useRef<{ key: string; body: string } | null>(null);
  /** The decision had no definite answer: the card stays, pinned, until the overview settles it. */
  const [unsure, setUnsure] = useState(false);
  const request = { ticketId: t.id, ownerId: me.id, requestedAt: t.approval!.requestedAt };
  const settle = (fresh: OwnerOverview | null | undefined) => {
    const j = judge(request, fresh);
    if ("unsure" in j) return setFailed(j.unsure);
    setUnsure(false);
    setFailed(null);
    act.current = null;
    onDone("decided" in j ? j.decided : j.changed);
  };
  // Each overview read while it is not confirmed may settle it: decided, or the request changed.
  useEffect(() => {
    if (unsure && !decide.isPending && overview) settle(overview);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overview, unsure]);
  const decide = useMutation({
    // Ends after DECISION_TIMEOUT_MS without an answer (then what happened is not known).
    mutationFn: ({ body, key }: { approved: boolean; body: string; key: string }) =>
      // The decision itself: POST /decisions/:id/decide, the id on the repair's approval.
      api<DecidedDecision>(`/decisions/${t.approval!.decisionId}/decide`, { method: "POST", body, key, as: me, timeoutMs: DECISION_TIMEOUT_MS }),
    // Pinned at the click: a refetch that lands before the answer must not drop the card.
    onMutate: () => {
      setFailed(null);
      setSlow(false);
      window.clearTimeout(slowTimer.current);
      slowTimer.current = window.setTimeout(() => setSlow(true), STILL_TRYING_MS);
      onPin();
    },
    onSettled: () => {
      window.clearTimeout(slowTimer.current);
      setSlow(false);
    },
    onSuccess: (r, { approved }) => {
      act.current = null;
      setUnsure(false);
      // The result and what happens next are said once, in the card's place (no toast).
      onDone(r.outcome ?? `${approved ? "You approved" : "You declined"} ${eur(t.approval!.amountEur)}.`);
      void qc.invalidateQueries({ queryKey: ["owner", me.id] });
    },
    onError: (e) => {
      if (refused(e)) {
        // A definite answer: nothing was decided by this act, and the act is over.
        act.current = null;
        setUnsure(false);
        // Decided already (409 "You already approved this"): said as the result.
        if (e instanceof ApiError && e.status === 409) {
          onDone(reasonSentence(e.message));
          void qc.invalidateQueries({ queryKey: ["owner", me.id] });
          return;
        }
        onUnpin();
        setFailed(`${DID_NOT_GO_THROUGH} ${reasonSentence((e as Error).message)}`);
        return;
      }
      // No definite answer (no answer, a timeout, any 5xx): the card stays where it is, pinned, while the
      // overview is read again; it says what the overview shows about this very request, and keeps
      // "We could not confirm…" until it shows a decision or a changed request.
      setUnsure(true);
      void qc
        .fetchQuery({ queryKey: ["owner", me.id], queryFn: () => api<OwnerOverview>(`/owners/${me.id}`, { as: me }), staleTime: 0 })
        .catch(() => null)
        .then(settle);
    },
  });
  const a = t.approval!;
  // The team's last reminder about this paper. The contract does not carry it yet: read defensively,
  // on the approval or on the ticket, and show nothing when it is not there.
  const raw = (a as { remindedAt?: unknown }).remindedAt ?? (t as { remindedAt?: unknown }).remindedAt;
  const reminded = typeof raw === "string" && !Number.isNaN(Date.parse(raw)) ? new Date(raw) : null;
  // One date format in the portal: "Fri 27 Nov at 09:45", in the apartment's time zone.
  const at = (d: Date) => dateAt(d.toISOString(), t.timeZone);
  // The note, Decline and Approve are always in view, on every device: a decision acts on one
  // click, so the note has to be there before it, not only while the card is hovered.
  // The place said once: when the title already names it, the second line leaves it out.
  const showPlace = !titleNamesPlace(t);
  const quiet = decided ? "opacity-60" : undefined;
  const choose = (approved: boolean) => (e: React.MouseEvent) => {
    byKeyboard.current = e.detail === 0;
    const body = JSON.stringify({ outcome: approved ? "approve" : "decline", note: note || undefined });
    // The same decision tried again after no definite answer: the same act, the same key.
    if (!act.current || act.current.body !== body) act.current = { key: newKey(), body };
    decide.mutate({ approved, body, key: act.current.key });
  };
  return (
    <div
      ref={box}
      data-decided={decided ? "" : undefined}
      style={{ height }}
      className={cn(height !== "auto" && "overflow-hidden transition-[height,margin,opacity] duration-300 ease-out motion-reduce:transition-none", height === 0 && "-mb-4 opacity-0")}
    >
      <Card data-approval className="gap-6 animate-in fade-in slide-in-from-top-1">
        <CardHeader className={cn("gap-2", quiet)}>
          <CardTitle className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="min-w-0 flex-1 text-base font-medium">{t.title}</span>
            <span className="text-lg font-semibold tabular-nums">{eur(a.amountEur)}</span>
          </CardTitle>
          <CardDescription>
            {showPlace ? `${placeWords(t)} · asked` : "Asked"} {at(new Date(a.requestedAt))}
            {reminded && <span className="font-medium text-foreground"> · reminded {at(reminded)}</span>}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 text-sm">
          {/* The current request only: what for, the limit, who asked; the earlier answer in one line. */}
          <div className={cn("flex flex-col gap-2", quiet)}>
            <p className="text-base">{a.reason}</p>
            {/* What the decision is about, in fixed sentences from the api: who is affected,
                the next arrival, who asks with their trade. */}
            {(t.situation ?? []).map((line) => (
              <p key={line} className="text-muted-foreground">
                {line}
              </p>
            ))}
            <p className="text-muted-foreground">
              {a.limitEur !== undefined ? `Above your ${eur(a.limitEur)} limit. ` : ""}
              {/* The company and what the team does, never a person's name. */}
              {t.askedByTeam ? `Asked by ${t.askedByTeam}.` : ""}
            </p>
            {(t.earlier ?? []).map((line) => (
              <p key={line} className="text-muted-foreground">
                {line}
              </p>
            ))}
          </div>
          {t.photos.length > 0 && (
            <div className={cn("flex flex-wrap gap-2", quiet)}>
              {t.photos.map((p) => (
                <a key={p.id} href={`${API_URL}/attachments/${p.id}`} target="_blank" rel="noreferrer" className="overflow-hidden rounded-lg bg-muted">
                  <img src={`${API_URL}/attachments/${p.id}`} alt="Photo of the problem" className="size-24 object-cover" />
                </a>
              ))}
            </div>
          )}
          {/* The result and the controls share one grid cell: the cell is as tall as the taller of the two,
              so nothing moves under the pointer and a long result never runs over what follows. */}
          <div className="grid pt-2">
            {/* The live region is there from the start, so the result is announced when it is written in.
                At the top of the controls' space: the note's row on a phone, the one row on a desktop. */}
            <p ref={line} role="status" tabIndex={-1} className="pointer-events-none col-start-1 row-start-1 flex min-h-10 items-start py-2 text-base font-medium outline-none">
              {decided ? result : ""}
            </p>
            <div className={cn("col-start-1 row-start-1 flex flex-col gap-4 sm:flex-row sm:items-center", decided && "invisible")} aria-hidden={decided ? true : undefined}>
              <Textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={1}
                aria-label="A note for the team"
                placeholder="A note for the team"
                className="min-h-10 flex-1 resize-none rounded-lg border-0 bg-muted px-4 py-2 shadow-none dark:bg-muted"
              />
              <div className="flex shrink-0 items-center justify-end gap-2">
                {/* One line, on the card, where the person clicked. */}
                {failed && !decide.isPending && (
                  <p role="alert" className="mr-2 text-sm text-destructive">
                    {failed}
                  </p>
                )}
                {slow && decide.isPending && (
                  <p role="status" className="mr-2 text-sm text-muted-foreground">
                    Still trying…
                  </p>
                )}
                <Button variant="ghost" onClick={choose(false)} disabled={decide.isPending}>
                  <CloseIcon /> Decline
                </Button>
                <Button onClick={choose(true)} disabled={decide.isPending}>
                  <CheckIcon /> Approve {eur(a.amountEur)}
                </Button>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
