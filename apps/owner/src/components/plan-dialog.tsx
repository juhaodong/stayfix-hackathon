import type { OwnerPlanView } from "@stayfix/contracts";
import { PlanDrawing } from "@stayfix/ui/compound/floor-plan";
import { Dialog, DialogContent, DialogTitle } from "@stayfix/ui/core/components/ui/dialog";
import { cn } from "@stayfix/ui/lib/utils";
import { useState } from "react";

/**
 * An apartment's floor plan for its owner, read-only (the owner decided): the drawing and the
 * markers everyone may see, each with its note. Never a team-only marker, a photo or a code. To change
 * something, the owner writes to the manager.
 */
export function PlanDialog({ plan, managedBy, open, onClose }: { plan: OwnerPlanView; managedBy: string; open: boolean; onClose: () => void }) {
  const [floorId, setFloorId] = useState(plan.floors[0]?.id ?? "");
  const [sel, setSel] = useState<string | null>(null);
  const floor = plan.floors.find((f) => f.id === floorId) ?? plan.floors[0];
  const m = floor?.markers.find((x) => x.id === sel);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] gap-4 p-6 sm:max-w-3xl sm:p-8">
        <DialogTitle className="pr-12 leading-normal">Floor plan · {plan.code}</DialogTitle>
        {floor ? (
          <>
            {plan.floors.length > 1 && (
              <div role="group" aria-label="Floor" className="flex flex-wrap gap-2">
                {plan.floors.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={f.id === floor.id}
                    onClick={() => (setFloorId(f.id), setSel(null))}
                    className={cn("h-9 cursor-pointer rounded-lg border border-input px-3 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background")}
                  >
                    {f.name}
                  </button>
                ))}
              </div>
            )}
            <div className="overflow-hidden rounded-xl border border-border p-1">
              <PlanDrawing shapes={floor.shapes} label={`Floor plan, ${floor.name}`} pins={floor.markers.map((x) => ({ id: x.id, kind: x.kind, name: x.name, x: x.x, y: x.y }))} selected={sel} onPin={(id) => setSel(id === sel ? null : id)} />
            </div>
            <p className="text-sm text-muted-foreground">{m ? `${m.name}: ${m.note || "no note"}` : `Tap a marker to read its note. ${managedBy} keeps the plan up to date; to change something, write to them.`}</p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">There is no floor plan for this apartment yet.</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
