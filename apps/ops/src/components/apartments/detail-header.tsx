import type { ApartmentView } from "@stayfix/contracts";
import { ChevronLeftIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";

import { ICON_18 } from "@/components/case-group/ui";
import { FOCUS_RING } from "@/components/shell/buttons";
import { Status } from "@/components/shell/status";

import { Faces, LINK_TEXT } from "./detail-ui";

/** The apartment page's top, always above the tabs: the way back, the code and its status, and the lead line. */
export function ApartmentHeader({ view, onBack }: { view: ApartmentView; onBack?: () => void }) {
  return (
    <div className="grid min-w-0 gap-1">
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
