import type { AccessSecret, ApartmentCodeReveal } from "@stayfix/contracts";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { api } from "@/lib/api";

import { CalendarPopover, CalendarTab } from "./detail-calendar";
import { ApartmentHeader, FactStrip, NowBoxes } from "./detail-header";
import { AccessPage, ChangeCodeDialog, DetailsPage, TeamsTable } from "./detail-tabs";
import { FilesTab } from "./files-tab";
import { apartmentAccessQuery, apartmentCalendarQuery, apartmentDetailsQuery, apartmentFilesQuery, apartmentTeamsQuery, apartmentViewQuery } from "./queries";

/**
 * The apartment design's detail frames, drawn by
 * the real components from the design fixtures at the mock's width (1106px, the page's content). A4
 * shows the visit's popover open, as the mock does.
 */
const CODE = "BER-KRZ-101";
/** Where the building is (Oranienstraße 31), for the Details map until the api's details carry it. */
const AT = { lat: 52.4998, lng: 13.4215 };

function Frame({ children, filled, w = 1106 }: { children: ReactNode; filled?: boolean; w?: number }) {
  return (
    <div data-frame="" style={{ width: w }} className={filled ? "flex flex-col gap-8 bg-background text-sm leading-[1.5] text-foreground" : "text-sm leading-[1.5] text-foreground"}>
      {children}
    </div>
  );
}

export function ApartmentDetailFrame({ screen }: { screen: string }) {
  const view = useQuery({ ...apartmentViewQuery(CODE), enabled: screen === "A3" }).data;
  const cal = useQuery({ ...apartmentCalendarQuery(CODE), enabled: screen.startsWith("A4") }).data;
  const teams = useQuery({ ...apartmentTeamsQuery(CODE), enabled: screen === "A6-teams" }).data;
  const details = useQuery({ ...apartmentDetailsQuery(CODE), enabled: screen === "A6-details" }).data;
  const access = useQuery({ ...apartmentAccessQuery(CODE), enabled: screen === "A7" }).data;
  const files = useQuery({ ...apartmentFilesQuery(CODE), enabled: screen === "A5" }).data;
  const visit = cal?.items.find((i) => i.detail);
  const [changing, setChanging] = useState<AccessSecret | null>(null);
  // Show and Change as A3 will connect them: the logged reveal, and the change.
  const reveal = (which: AccessSecret) => api<ApartmentCodeReveal>(`/apartments/${CODE}/access/codes/${which}/show`, { method: "POST" });
  const label = (which: AccessSecret) => access?.steps.find((s) => s.code?.which === which)?.code?.label ?? "Wi-Fi password";
  switch (screen) {
    case "A3":
      return view ? (
        <Frame filled>
          <ApartmentHeader view={view} />
          <FactStrip facts={view.facts} />
          <NowBoxes now={view.now} />
        </Frame>
      ) : null;
    case "A4":
    case "A4-closed":
    case "A4-week":
      // A4-closed: the month with no popover open, for the clickable audit (every chip uncovered); not a design frame.
      return cal ? (
        <Frame>
          <CalendarTab cal={cal} view={screen === "A4-week" ? "week" : "month"} onView={() => undefined} openItem={screen === "A4" ? (visit?.id ?? null) : null} />
        </Frame>
      ) : null;
    case "A4-popover":
      return visit?.detail ? (
        <div data-frame="" className="w-fit text-sm leading-[1.5]">
          <CalendarPopover d={visit.detail} />
        </div>
      ) : null;
    case "A5":
      return files ? (
        <Frame>
          <FilesTab view={files} onUpload={async () => undefined} onReplace={async () => undefined} onPatch={async () => undefined} onRemove={async () => undefined} onOpen={() => undefined} />
        </Frame>
      ) : null;
    case "A6-teams":
      return teams ? (
        <Frame>
          <TeamsTable view={teams} />
        </Frame>
      ) : null;
    case "A6-details":
      return details ? (
        <Frame>
          <DetailsPage view={details} city="Berlin" at={AT} />
        </Frame>
      ) : null;
    case "A7":
      return access ? (
        <Frame>
          <AccessPage view={access} onShow={reveal} onChange={setChanging} />
          {changing && (
            <div className="fixed inset-0 z-10 grid place-items-center bg-foreground/30">
              <ChangeCodeDialog
                which={changing}
                label={label(changing)}
                staying="James Haddad"
                turnover="Sun 29 Nov, 12:00"
                turnoverNote="after James Haddad leaves"
                onSubmit={(input) => api(`/apartments/${CODE}/access/codes`, { method: "POST", body: JSON.stringify(input) })}
                onClose={() => setChanging(null)}
              />
            </div>
          )}
        </Frame>
      ) : null;
    case "A7-dialog":
      return (
        <div data-frame="" className="w-fit text-sm leading-[1.5]">
          <ChangeCodeDialog which="door" label="Street door code" staying="James Haddad" turnover="Sun 29 Nov, 12:00" turnoverNote="after James Haddad leaves" defaultCode="123456" onClose={() => undefined} />
        </div>
      );
    default:
      return null;
  }
}
