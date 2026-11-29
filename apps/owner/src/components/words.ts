import type { OwnerTicketView } from "@stayfix/contracts";

/** Every status the owner can see, in plain words. */
export const STATUS_WORD: Record<OwnerTicketView["status"], string> = {
  todo: "Not started",
  acknowledged: "Accepted",
  in_progress: "In progress",
  blocked: "On hold",
  done: "Done",
  cancelled: "Cancelled",
};

export const eur = (n: number) => `€${n.toLocaleString("en-GB")}`;

/** Whether a title already names the place: the unit code, or an address up to its first comma. */
export const namesPlace = (title: string, place: string) => title.includes(place) || title.includes(place.split(",")[0]!.trim());
/** Where a job is, as the owner knows it: "Kanalblick Loft · LST-7305", or a building's address. */
export const placeWords = (t: Pick<OwnerTicketView, "unitCode" | "unitName">) => (t.unitName ? `${t.unitName} · ${t.unitCode}` : t.unitCode);
/** The title already says where (its apartment's name or code). */
export const titleNamesPlace = (t: Pick<OwnerTicketView, "title" | "unitCode" | "unitName">) => namesPlace(t.title, t.unitCode) || (!!t.unitName && namesPlace(t.title, t.unitName));

/**
 * The portal's one date format: "Sat 28 Nov at 16:00", in the apartment's time zone.
 */
export function dateAt(iso: string, timeZone = "Europe/Berlin", withTime = true): string {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone }).format(d).replace(",", "");
  if (!withTime) return day;
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(d);
  return `${day} at ${time}`;
}
