import type { ApartmentView, NowGuest, NowItem } from "@stayfix/contracts";
import { ArrowUpIcon, CalendarIcon, ChatIcon, ChevronLeftIcon, ChevronRightIcon, ExpandIcon, StopIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";

import { ICON_16, ICON_18 } from "@/components/case-group/ui";
import { FOCUS_RING } from "@/components/shell/buttons";
import { Status } from "@/components/shell/status";

import { BOX, BOX_TIGHT, Btn, Faces, FilledBtn, LINK_TEXT, Person, SectionHead } from "./detail-ui";

/**
 * The apartment page's top: always there above the tabs. The header
 * with its one filled button (Book a visit), the four facts, and Now: who is staying, what is open
 * here, the next guest.
 */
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

function Guest({ g }: { g: NowGuest }) {
  return <Person name={g.person.name} label={`${g.person.name}, ${g.guests} ${g.guests === 1 ? "guest" : "guests"}`} size={36} strong line={g.line} />;
}

function NowRow({ item, onOpen }: { item: NowItem; onOpen?: (i: NowItem) => void }) {
  return (
    <button type="button" onClick={onOpen ? () => onOpen(item) : undefined} className={cn("flex min-w-0 cursor-pointer items-center gap-3 rounded-lg p-3 text-left hover:bg-muted", FOCUS_RING)}>
      {item.kind === "case" && <ChatIcon aria-hidden="true" style={ICON_18} />}
      <span className="grid min-w-0 flex-1">
        <b className="truncate font-medium">{item.title}</b>
        <span className="truncate text-muted-foreground">{item.line}</span>
      </span>
      <Status tone={item.status.tone} size="compact">
        {item.status.word}
      </Status>
      <ChevronRightIcon aria-hidden="true" data-row-chevron="" style={ICON_16} className="text-muted-foreground" />
    </button>
  );
}

/** Now: three boxes side by side. */
export function NowBoxes({ now, onOpen, onAllStays }: { now: ApartmentView["now"]; onOpen?: (i: NowItem) => void; onAllStays?: () => void }) {
  return (
    <section className="grid content-start gap-3">
      <SectionHead title="Now">
        <span className="text-muted-foreground">{now.at}</span>
      </SectionHead>
      <div className="grid grid-cols-[1.1fr_1.4fr_1fr] gap-4">
        <div className={cn(BOX, "grid content-start gap-3")}>
          <span className="text-muted-foreground">Staying now</span>
          {now.staying ? <Guest g={now.staying} /> : <span className="text-muted-foreground">Nobody tonight.</span>}
          <div>
            <button type="button" onClick={onAllStays} className={cn(LINK_TEXT, FOCUS_RING)}>
              All stays in this apartment
            </button>
          </div>
        </div>
        <div className={cn(BOX_TIGHT, "grid content-start")}>
          <span className="px-3 pt-3 text-muted-foreground">{now.openLabel}</span>
          {now.open.map((i) => (
            <NowRow key={i.title} item={i} onOpen={onOpen} />
          ))}
        </div>
        <div className={cn(BOX, "grid content-start gap-3")}>
          <span className="text-muted-foreground">Next guest</span>
          {now.next ? <Guest g={now.next} /> : <span className="text-muted-foreground">Nobody booked yet.</span>}
          {now.freeLine && <span className="text-muted-foreground">{now.freeLine}</span>}
        </div>
      </div>
    </section>
  );
}
