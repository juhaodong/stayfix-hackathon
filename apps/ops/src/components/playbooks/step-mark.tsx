import type { FlowKind } from "@stayfix/playbook";
import { cn } from "@stayfix/ui/lib/utils";

/**
 * The step vocabulary as marks: the same shapes in the catalogue's shape strip
 * and on the flow's rail. Not clickable: no hover, no pointer.
 */
const MARK: Record<FlowKind, string> = {
  start: "rounded-full bg-foreground",
  intake: "rounded-full border-[1.5px] border-foreground bg-background",
  self_serve: "rounded-full border-[1.5px] border-foreground bg-background",
  answer: "rounded-full border-[1.5px] border-foreground bg-background after:absolute after:inset-[3px] after:rounded-full after:bg-foreground",
  rule: "rotate-45 scale-[0.8] rounded-[2px] border-[1.5px] border-foreground bg-background",
  decision: "rotate-45 scale-[0.8] rounded-[2px] bg-foreground",
  handover: "rounded-t-full rounded-b-[3px] border-[1.5px] border-foreground bg-background",
  ticket: "rounded-[4px] bg-foreground",
  visit: "rounded-[3px] border-[1.5px] border-t-4 border-foreground bg-background",
  paper: "rounded-[2px] border-[1.5px] border-foreground bg-background scale-x-[0.8]",
  stay_change: "rounded-full border-4 border-double border-foreground bg-background",
  follow_up: "rounded-full border-[1.5px] border-dashed border-foreground bg-background",
};

export const STEP_WORD: Record<FlowKind, string> = {
  start: "Start",
  intake: "Fixie asks",
  self_serve: "The guest tries",
  answer: "Fixie answers",
  rule: "Rule",
  decision: "A person decides",
  handover: "Goes to another playbook",
  ticket: "Job",
  visit: "Book a visit",
  paper: "Paper sent",
  stay_change: "Change to the stay",
  follow_up: "Follow-up",
};

export function StepMark({ kind, size = 12, className }: { kind: FlowKind; size?: 12 | 16; className?: string }) {
  return <span aria-hidden="true" className={cn("relative inline-block shrink-0", size === 12 ? "size-3" : "size-4", MARK[kind], className)} />;
}

/** A playbook's steps as a strip of marks joined by short lines; its words for a screen reader. */
export function ShapeStrip({ shape }: { shape: FlowKind[] }) {
  return (
    <span className="inline-flex items-center" role="img" aria-label={shape.map((k) => STEP_WORD[k]).join(", ")}>
      {shape.map((k, i) => (
        <span key={i} className="inline-flex items-center">
          {i > 0 && <span aria-hidden="true" className="inline-block h-[1.5px] w-2 bg-foreground/24" />}
          <StepMark kind={k} />
        </span>
      ))}
    </span>
  );
}
