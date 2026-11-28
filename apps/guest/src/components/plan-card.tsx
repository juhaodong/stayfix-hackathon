import type { PlanCard as Card } from "@stayfix/contracts";
import { CloseIcon, ExpandIcon } from "@stayfix/ui/compound/icon";
import { markerIcon, PlanDrawing, roomBox } from "@stayfix/ui/compound/floor-plan";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { createPortal } from "react-dom";

import { API_URL, ApiError, api, retryWhileUnreachable, withGuestToken } from "@/lib/api";
import { t } from "@/lib/i18n";
import { renewGuestTokens } from "@/lib/session";

/**
 * A plan card Fixie sent: the room the thing is in, cropped, with its furniture and doors, the
 * one marker, and the furniture Fixie's sentence names. Tapping it opens the same floor whole, still
 * with that one marker. There is no other way to see the plan in the app; outside the stay (or once the
 * team removed the marker) the card says it is no longer available.
 */
export function PlanCard({ conversationId, markerId }: { conversationId: string; markerId: string }) {
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ["plan-card", conversationId, markerId],
    queryFn: () => api<Card>(`/conversations/${conversationId}/plan-cards/${markerId}`),
    retry: retryWhileUnreachable,
    staleTime: 60_000,
  });
  if (q.error) return q.error instanceof ApiError && (q.error.status === 410 || q.error.status === 404) ? <p className="m-0 text-sm text-muted-foreground">{t("plan.gone")}</p> : null;
  if (!q.data) return <div className="aspect-[4/3] w-[300px] max-w-full animate-pulse rounded-2xl bg-muted" />;
  const c = q.data;
  const pin = { id: c.marker.id, kind: c.marker.kind, name: c.marker.name, x: c.marker.x, y: c.marker.y };
  const named = (name: string | undefined) => c.floor.shapes.furniture.find((f) => f.name === name)?.id;
  const labels: Record<string, "above" | "below"> = {};
  const a = named(c.place.anchor?.name);
  const l = named(c.place.landmark?.name);
  if (a) labels[a] = "below";
  if (l && l !== a) labels[l] = "above";
  const Glyph = markerIcon(c.marker.kind);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={`${c.marker.name}: ${t("plan.open")}`} className="grid w-[300px] max-w-full cursor-pointer overflow-hidden rounded-2xl border border-border bg-card text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <span className="block border-b border-border">
          <PlanDrawing shapes={c.floor.shapes} pins={[pin]} selected={pin.id} room={c.place.room} furnitureLabels={labels} crop={roomBox(c.floor.shapes, c.place.room)} selectedName={false} label={c.marker.name} />
        </span>
        <span className="grid gap-1 px-4 py-3 text-sm">
          <b className="font-semibold">
            {c.marker.name}
            {c.place.room ? ` · ${c.place.room}` : ""}
          </b>
          {c.marker.note && <span className="text-muted-foreground">{c.marker.note}</span>}
          <span className="mt-1 inline-flex items-center gap-2 font-medium">
            <ExpandIcon /> {t("plan.open")}
          </span>
        </span>
      </button>
      {open &&
        createPortal(
        <div role="dialog" aria-modal="true" aria-label={c.marker.name} className="fixed inset-0 z-50 flex flex-col bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
          <div className="flex items-center gap-3 px-4 py-3">
            <button type="button" aria-label={t("plan.close")} onClick={() => setOpen(false)} className="grid size-9 cursor-pointer place-items-center rounded-lg border border-input">
              <CloseIcon />
            </button>
            <b className="flex-1 text-base font-semibold">{c.marker.name}</b>
          </div>
          <div className="grid flex-1 content-start gap-3 overflow-auto px-4">
            <span className="text-sm text-muted-foreground">{c.floor.name}</span>
            <div className="overflow-hidden rounded-2xl border border-border p-1">
              <PlanDrawing shapes={c.floor.shapes} pins={[pin]} selected={pin.id} room={c.place.room} label={c.floor.name} />
            </div>
            <span className="text-sm text-muted-foreground">{t("plan.zoom")}</span>
          </div>
          <div className="mx-4 mb-6 grid gap-2 rounded-2xl border border-border bg-card p-4 text-sm">
            <span className="flex items-center gap-2">
              <span className="grid size-7 place-items-center rounded-full bg-foreground text-background">
                <Glyph />
              </span>
              <b className="flex-1 font-semibold">{c.marker.name}</b>
              {c.place.room && <span className="text-muted-foreground">{c.place.room}</span>}
            </span>
            <span className="flex gap-3">
              {c.marker.photoId && <PlanPhoto src={`${API_URL}/conversations/${conversationId}/plan-cards/${markerId}/photo`} alt={c.marker.name} />}
              {c.marker.note && <span>{c.marker.note}</span>}
            </span>
          </div>
        </div>,
          document.body,
        )}
    </>
  );
}

/** The marker's photo; once, when its short-lived URL token had run out, again with a fresh one. */
function PlanPhoto({ src, alt }: { src: string; alt: string }) {
  const [tries, setTries] = useState(0);
  return (
    <img
      key={tries}
      src={withGuestToken(src)}
      alt={alt}
      onError={() => tries === 0 && void renewGuestTokens().then(() => setTries(1))}
      className="h-16 w-24 shrink-0 rounded-lg object-cover"
    />
  );
}
