import type { ApartmentView } from "@stayfix/contracts";
import { ArrowUpIcon, CalendarIcon, ChevronLeftIcon, ExpandIcon, StopIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";

import { ICON_18 } from "@/components/case-group/ui";
import { FOCUS_RING } from "@/components/shell/buttons";
import { Status } from "@/components/shell/status";

import { Btn, Faces, FilledBtn, LINK_TEXT } from "./detail-ui";

/** The apartment page's top, always above the tabs: the header with its one filled button (Book a visit) and the four facts. */
export function ApartmentHeader({ view, onBack, onUpload }: { view: ApartmentView; onBack?: () => void; onUpload?: () => void }) {
  return (
    <div className="flex items-start gap-4">
      <div className="grid min-w-0 flex-1 gap-1">
        <div className="flex items-center gap-2 text-lg">
          <ChevronLeftIcon aria-hidden="true" style={ICON_18} />
          <button type="button" onClick={onBack} className={cn(LINK_TEXT, "text-base font-medium", FOCUS_RING)}>
            Apartments
          </button>
          <b className="font-bold">{view.code}</b>
          <Status tone={view.status.tone} size="compact" className="ml-1">
            {view.status.word}
          </Status>
        </div>
        <div className="text-base text-muted-foreground">{view.lead}</div>
      </div>
      <div className="flex items-center gap-2">
        <Btn>
          <StopIcon aria-hidden="true" style={ICON_18} />
          Block days
        </Btn>
        <Btn onClick={onUpload}>
          <ArrowUpIcon aria-hidden="true" style={ICON_18} />
          Upload a file
        </Btn>
        <FilledBtn>
          <CalendarIcon aria-hidden="true" style={ICON_18} />
          Book a visit
        </FilledBtn>
        <Btn icon aria-label="Expand">
          <ExpandIcon aria-hidden="true" style={ICON_18} />
        </Btn>
      </div>
    </div>
  );
}

/** The four facts in one strip: the owner and their limit, getting in, the Wi-Fi, who is on duty. */
export function FactStrip({ facts }: { facts: ApartmentView["facts"] }) {
  const fact = (label: string, value: React.ReactNode) => (
    <div className="grid min-w-0 gap-[2px]">
      <span className="text-muted-foreground">{label}</span>
      <span>{value}</span>
    </div>
  );
  return (
    <div className="-mt-2 grid grid-cols-4 gap-4 border-y border-border py-4">
      {fact("Owner", facts.owner)}
      {fact("Getting in", facts.gettingIn)}
      {fact("Wi-Fi", facts.wifi)}
      {fact(
        "Responsible",
        <span className="flex items-center gap-2">
          <Faces people={facts.onDuty} />
          {facts.onDuty.length} on duty now
        </span>,
      )}
    </div>
  );
}
