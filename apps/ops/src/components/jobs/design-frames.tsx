import type { JobCard as Job, TicketStatus } from "@stayfix/contracts";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { HOLD_SURFACE, HoldForm } from "./hold-dialog";
import { JobCard } from "./job-card";
import { boardJobsQuery } from "./jobs";
import { DROP_TONE, DropMessage } from "./lanes";
import { LocationSwitch, SharingBar } from "./location-sharing";
import { UndoToast } from "./undo-toast";

const NOW = new Date("2026-11-27T19:55:00+01:00");
const noop = () => {};

/**
 * The Board's design frames: the drag and the technician's pieces are small
 * compositions beside words for the reader, so each piece is drawn alone by the real components at the
 * mock's size (`[data-frame]`): the columns while Hannes drags his SF-815, the hold dialog, the Undo
 * line, the technician's switch and the sharing bar.
 */
export function BoardDesignFrame({ screen }: { screen: string }) {
  if (screen === "B4-lanes") return <DragFrame />;
  if (screen === "B4-hold")
    return (
      <Frame w={420}>
        <div className={HOLD_SURFACE}>
          <HoldForm inDialog={false} job={{ key: "SF-815", title: "Replace shower head", where: "BER-MIT-203 · C-120" }} busy={false} initial={{ reason: "The right shower head is out of stock, the shop has it on Friday.", cost: "85" }} onCancel={noop} onHold={noop} />
        </div>
      </Frame>
    );
  if (screen === "B4-toast")
    return (
      <Frame>
        <UndoToast text="SF-815 marked done. The group sees it." onUndo={noop} />
      </Frame>
    );
  if (screen === "B6-switch")
    return (
      <Frame w={340}>
        <div className="flex flex-col gap-3 rounded-[32px] border border-border bg-card p-4 text-sm">
          <h2 className="text-lg font-bold">Your profile</h2>
          <LocationSwitch teamName="Maintenance Berlin" sharing={false} onDuty onChange={noop} />
        </div>
      </Frame>
    );
  if (screen === "B6-bar")
    return (
      <Frame w={306}>
        <SharingBar teamName="Maintenance Berlin" onPause={noop} />
      </Frame>
    );
  return <p className="p-6">No Board frame {screen}.</p>;
}

/**
 * One piece at the mock's size. The design draws these pieces outside its board frames, on its page, whose
 * lines are 1.5 high (21px at 14px, not the console's 20px) and whose text has the browser's own
 * smoothing (the console's is `antialiased`): the frame takes the page's, the components keep theirs.
 */
function Frame({ w, children }: { w?: number; children: ReactNode }) {
  return (
    <div className="p-6">
      <div data-frame="" className={cn("bg-card text-foreground subpixel-antialiased [&_*]:leading-[1.5]", !w && "w-max")} style={w ? { width: w } : undefined}>
        {children}
      </div>
    </div>
  );
}

/** A column of the drag frame: the state's name over its cards, lit or faded by the drag. */
function Column({ label, tone, children }: { label: string; tone?: keyof typeof DROP_TONE; children?: ReactNode }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-2 rounded-[20px] bg-muted p-2", tone && DROP_TONE[tone])}>
      <div className="flex items-center gap-2 px-1 pt-1 pb-2">
        <b className="text-base font-semibold">{label}</b>
      </div>
      {children}
    </div>
  );
}

/** Hannes drags his own SF-815 (in progress): On hold and Done light up, Tom's card is not his to move. */
function DragFrame() {
  const { data } = useQuery(boardJobsQuery({ scope: "all" }));
  const tom = data?.jobs.find((j) => j.key === "SF-817") as Job | undefined;
  const target = (s: TicketStatus, label: string) => (
    <Column label={label} tone="allowed">
      <DropMessage status={s} />
    </Column>
  );
  return (
    <Frame w={550}>
      <div className="grid grid-cols-4 gap-2 bg-background text-sm">
        <Column label="Accepted" tone="refused">
          {tom && <JobCard job={tom} now={NOW} open={false} onOpen={noop} onTake={noop} />}
        </Column>
        <Column label="In progress">
          {/* The card under the pointer (the browser draws it while dragging; here as the design shows it). */}
          <div className="flex -rotate-2 flex-col gap-1 rounded-2xl border border-primary bg-card px-3 py-2 shadow-md">
            <div className="flex items-center text-muted-foreground">
              <span>SF-815</span>
              <span aria-hidden="true" className="ml-auto tracking-tighter">⋮⋮</span>
            </div>
            <div className="font-medium">Replace shower head at BER-MIT-203</div>
          </div>
        </Column>
        {target("blocked", "On hold")}
        {target("done", "Done")}
      </div>
    </Frame>
  );
}
