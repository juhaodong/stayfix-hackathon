import type { MarkerVisibility, PlanCard } from "@stayfix/contracts";
import { LockIcon } from "@stayfix/ui/compound/icon";
import { PlanDrawing, roomBox } from "@stayfix/ui/compound/floor-plan";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { api, retryWhileUnreachable } from "@/lib/api";

type TeamCard = PlanCard & { code: string; visibility: MarkerVisibility };

/**
 * A plan card Fixie sent, in a group: the same card the guest got (the room, the marker, the
 * furniture its sentence names), drawn from the marker as it is now, and a team-only line under it with
 * where it comes from and a way to it on the apartment's plan.
 */
export function PlanMessageCard({ markerId }: { markerId: string }) {
  const q = useQuery({
    // "apartment" first: `unit.changed` (a marker moved or edited) refetches it.
    queryKey: ["apartment", "card", markerId],
    queryFn: ({ signal }) => api<TeamCard>(`/markers/${markerId}/card`, { signal }),
    retry: retryWhileUnreachable,
  });
  if (q.error) return <span className="text-sm text-muted-foreground">The plan card's marker is no longer on the plan.</span>;
  if (!q.data) return <div className="aspect-[4/3] w-[300px] rounded-2xl bg-muted" />;
  const c = q.data;
  const named = (name: string | undefined) => c.floor.shapes.furniture.find((f) => f.name === name)?.id;
  const labels: Record<string, "above" | "below"> = {};
  const a = named(c.place.anchor?.name);
  const l = named(c.place.landmark?.name);
  if (a) labels[a] = "below";
  if (l && l !== a) labels[l] = "above";
  return (
    <div className="grid w-[300px] gap-2">
      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="border-b border-border">
          <PlanDrawing
            shapes={c.floor.shapes}
            pins={[{ id: c.marker.id, kind: c.marker.kind, name: c.marker.name, x: c.marker.x, y: c.marker.y }]}
            selected={c.marker.id}
            room={c.place.room}
            furnitureLabels={labels}
            crop={roomBox(c.floor.shapes, c.place.room)}
            selectedName={false}
            label={c.marker.name}
          />
        </div>
        <div className="grid gap-1 px-4 py-3 text-sm">
          <b className="font-semibold">
            {c.marker.name}
            {c.place.room ? ` · ${c.place.room}` : ""}
          </b>
          {c.marker.note && <span className="text-muted-foreground">{c.marker.note}</span>}
        </div>
      </div>
      {/* The lock beside the line, the line wrapping as text (not the lock on a line of its own). */}
      <p className="flex items-start gap-1 text-sm text-muted-foreground">
        <LockIcon aria-hidden="true" className="shrink-0" />
        <span className="min-w-0 pt-[2px]">
          Team only · Fixie sent this from the plan of {c.code} ·{" "}
          <Link to="/apartments/$code" params={{ code: c.code }} search={{ section: "plan", marker: c.marker.id }} className="text-foreground underline underline-offset-[3px]">
            Show on the plan
          </Link>
        </span>
      </p>
    </div>
  );
}
