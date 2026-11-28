import type { ApartmentRow, CaseList, CityOption, JobCard } from "@stayfix/contracts";

/**
 * What the Apartments list and map say about their rows.
 * Pure: the page and the tests read the same sentences.
 */

/** "3 bed · sleeps 6". */
export const sizeLine = (r: Pick<ApartmentRow, "bedrooms" | "sleeps">) => `${r.bedrooms} bed · sleeps ${r.sleeps}`;

/** "10115 Mitte · floor 1" (no district: "10115 · floor 1"). */
export const addressLine = (a: ApartmentRow["address"]) => `${[a.postcode, a.district].filter(Boolean).join(" ")} · floor ${a.floor}`;

/** "OK above €300": what the owner's approval limit means. */
export const limitLine = (eur: number) => `OK above €${eur.toLocaleString("en-GB")}`;

/** How many of the next 7 nights are free. */
export const freeNights = (r: Pick<ApartmentRow, "nights">) => r.nights.filter((n) => n.state === "free").length;

/** What the bars' row says after them: "2 free", "Full", or nothing while it cannot be used. */
export function nightsWord(r: Pick<ApartmentRow, "nights">): string {
  if (r.nights.some((n) => n.state === "out")) return "";
  const free = freeNights(r);
  return free ? `${free} free` : "Full";
}

/** One night's hover: "Fri 27 Nov · booked by Anna Z.", "· free", "· out of use: painting". */
export function nightTitle(n: ApartmentRow["nights"][number]): string {
  const d = new Date(`${n.date}T12:00:00Z`);
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(d).replace(",", "");
  const what = n.state === "booked" ? (n.guest ? `booked by ${n.guest}` : "booked") : n.state === "out" ? (n.reason ? `out of use: ${n.reason}` : "out of use") : "free";
  return `${day} · ${what}`;
}

/** The open case's second line: the whole building's says so; else who it waits for, as the api says it. */
export function caseLine(c: NonNullable<ApartmentRow["openCase"]>): string {
  if (c.wholeBuilding) return `${c.title}, whole building`;
  return c.waitingFor ?? c.status.word;
}

/** Tonight, in one word: who is there is the row's, not this list's. */
export function tonightWord(r: Pick<ApartmentRow, "staying" | "nights">): string {
  if (r.staying) return "Staying";
  return r.nights[0]?.state === "out" ? "Out of use" : "Free";
}

export type StateKey = "staying" | "openCase" | "out" | "freeTonight";
export const STATE_FILTERS: { key: StateKey; label: string }[] = [
  { key: "staying", label: "Someone staying" },
  { key: "openCase", label: "Open case" },
  { key: "out", label: "Out of use" },
  { key: "freeTonight", label: "Free tonight" },
];

/** Whether a row is in a state filter. An open case is the apartment's own (a whole building's is not counted per row). */
export function inState(r: ApartmentRow, key: StateKey): boolean {
  switch (key) {
    case "staying":
      return !!r.staying;
    case "openCase":
      return !!r.openCase && !r.openCase.wholeBuilding;
    case "out":
      return r.nights[0]?.state === "out";
    case "freeTonight":
      return r.nights[0]?.state === "free";
  }
}

export const stateCounts = (rows: ApartmentRow[]): Record<StateKey, number> =>
  Object.fromEntries(STATE_FILTERS.map(({ key }) => [key, rows.filter((r) => inState(r, key)).length])) as Record<StateKey, number>;

/** The rows a search keeps: by apartment code, street, or the name of who is staying tonight. */
export function searched(rows: ApartmentRow[], q: string): ApartmentRow[] {
  const t = q.trim().toLowerCase();
  if (!t) return rows;
  return rows.filter((r) => [r.code, r.address.street, r.staying?.guest ?? ""].some((x) => x.toLowerCase().includes(t)));
}

/** The rows the chosen filters keep (none chosen: all; several: any of them). */
export const filtered = (rows: ApartmentRow[], on: StateKey[]) => (on.length ? rows.filter((r) => on.some((k) => inState(r, k))) : rows);

/** "Berlin · 15 apartments in 4 buildings · 12 staying tonight". */
export function citySummary(city: string, rows: ApartmentRow[]): string {
  const buildings = new Set(rows.map((r) => r.building.id)).size;
  const staying = rows.filter((r) => r.staying).length;
  return `${city} · ${rows.length} ${rows.length === 1 ? "apartment" : "apartments"} in ${buildings} ${buildings === 1 ? "building" : "buildings"} · ${staying} staying tonight`;
}

export type BuildingGroup = { id: string; name: string; lat: number | null; lng: number | null; street: string; postcode: string; owners: string[]; managers: string[]; rows: ApartmentRow[] };

/** The rows by building, in the order the list has them. */
export function buildingsOf(rows: ApartmentRow[]): BuildingGroup[] {
  const out: BuildingGroup[] = [];
  for (const r of rows) {
    let g = out.find((b) => b.id === r.building.id);
    if (!g) out.push((g = { id: r.building.id, name: r.building.name, lat: r.building.lat, lng: r.building.lng, street: r.address.street, postcode: r.address.postcode, owners: [], managers: [], rows: [] }));
    g.rows.push(r);
    if (!g.owners.includes(r.owner.name)) g.owners.push(r.owner.name);
    if (!g.managers.includes(r.managedBy.name)) g.managers.push(r.managedBy.name);
  }
  return out;
}

/** An urgent case nobody has taken in the building: its marker is dark. */
export const buildingUrgent = (b: BuildingGroup) => b.rows.some((r) => r.openCase?.status.tone === "attention");

/** The marker's and the building list's facts: "3 staying · 1 urgent, nobody yet", "2 staying · nothing open". */
export function buildingFacts(b: BuildingGroup): { staying: number; urgent: number; open: number; out: number; line: string } {
  const staying = b.rows.filter((r) => r.staying).length;
  const urgent = b.rows.filter((r) => r.openCase?.status.tone === "attention").length;
  const cases = new Set(b.rows.flatMap((r) => (r.openCase ? [r.openCase.caseId] : [])));
  const open = cases.size - urgent;
  const out = b.rows.filter((r) => r.nights[0]?.state === "out").length;
  const parts = [
    staying ? `${staying} staying` : null,
    urgent ? `${urgent} urgent, nobody yet` : null,
    open ? `${open} open` : null,
    out ? `${out} out of use` : null,
  ].filter(Boolean);
  return { staying, urgent, open, out, line: parts.length > (staying ? 1 : 0) ? parts.join(" · ") : [...parts, "nothing open"].join(" · ") };
}

/**
 * The city picker's lists: the viewer's own city first ("Your city"), then every city by name. A
 * city run by a manager the viewer's own city does not have names it ("Munich · Isar Homes").
 */
export function cityLists(options: CityOption[]): { mine: CityOption[]; all: CityOption[]; partnersOf: (c: CityOption) => string[] } {
  const mine = options.filter((c) => c.mine);
  const ownManagers = new Set(mine.flatMap((c) => c.managers.map((m) => m.id)));
  const all = [...options].filter((c) => !c.mine).sort((a, b) => a.city.localeCompare(b.city));
  return { mine, all, partnersOf: (c) => c.managers.filter((m) => !ownManagers.has(m.id)).map((m) => m.name) };
}

type CaseItem = CaseList["items"][number];

/** An apartment: its code and its building (a whole building's case or job counts for it too). */
export type Place = { code: string; buildingId: string | null };

/** Whether a case is at one of these apartments, or at the whole of a building one of them is in (no apartment code). */
function hereOf(places: Place[]) {
  const codes = new Set(places.map((p) => p.code));
  const buildings = new Set(places.flatMap((p) => (p.buildingId ? [p.buildingId] : [])));
  return (code: string | null, buildingId: string | null) => (code ? codes.has(code) : !!buildingId && buildings.has(buildingId));
}

/** The apartment page's "Open cases": the open cases here, what needs someone first, then the longest waiting. */
export function casesHere(items: CaseItem[], places: Place[]): CaseItem[] {
  const here = hereOf(places);
  const rank = (c: CaseItem) => (c.group === "needs_you" ? 0 : c.group === "waiting" ? 1 : 2);
  const since = (c: CaseItem) => c.facts?.guestWaitingSince ?? c.needsYou?.since ?? c.waitingFor?.since ?? c.updatedAt;
  return items
    .filter((c) => c.group !== "closed" && !!c.placeRef && here(c.placeRef.unitCode, c.placeRef.buildingId))
    .sort((a, b) => rank(a) - rank(b) || since(a).localeCompare(since(b)));
}

/** Who handles a case, in a word: Fixie, "Needs someone", or the colleague's name. */
export function handlerWord(c: Pick<CaseItem, "handler">): string {
  if (!c.handler) return "";
  if (c.handler.state === "fixie") return "Fixie";
  if (c.handler.state === "needs_someone") return "Needs someone";
  return c.handler.person?.name ?? "";
}

/** How long the guest or the case has waited: the api's word, else "12 min" / "3 h" from when. */
export function waitingWord(c: Pick<CaseItem, "sinceWord" | "facts" | "needsYou">, now: Date): string {
  if (c.sinceWord) return c.sinceWord;
  const at = c.facts?.guestWaitingSince ?? c.needsYou?.since;
  if (!at) return "";
  const min = Math.max(0, Math.round((now.getTime() - Date.parse(at)) / 60_000));
  return `waiting ${min < 60 ? `${min} min` : `${Math.round(min / 60)} h`}`;
}

const localDay = (d: Date) => d.toLocaleDateString("en-CA");
/** A job's day and time in the viewer's clock: the booked visit, else the plan's day, else when it is due. */
export function jobWhen(j: Pick<JobCard, "visit" | "scheduledDate" | "scheduledTime" | "dueAt">): { day: string; time: string | null } | null {
  const at = (iso: string) => ({ day: localDay(new Date(iso)), time: new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) });
  if (j.visit) return at(j.visit.start);
  if (j.scheduledDate) return { day: j.scheduledDate, time: j.scheduledTime ?? null };
  return j.dueAt ? at(j.dueAt) : null;
}

export type WorkDay = { key: string; label: string; jobs: JobCard[] };

/**
 * The apartment page's "Maintenance": the open repairs, cleanings and visits here by day
 * (Guest Communication's jobs are conversations, not work there). Late first ("Overdue"), then today and
 * the next six days, then those with no day yet; later days are left out.
 */
export function workDays(jobs: JobCard[], places: Place[], now: Date): WorkDay[] {
  const at = hereOf(places);
  // A whole building's job is labelled "Kanalblick (6 apts)" by the api (read/job-view.ts).
  const here = (j: JobCard) => at(/\(\d+ apts\)$/.test(j.place.label) ? null : j.place.label, j.place.buildingId);
  const today = localDay(now);
  const days = Array.from({ length: 7 }, (_, i) => localDay(new Date(now.getTime() + i * 86_400_000)));
  const label = (d: string, i: number) =>
    i === 0 ? "Today" : i === 1 ? "Tomorrow" : new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`)).replace(",", "");
  const out: WorkDay[] = [{ key: "late", label: "Overdue", jobs: [] }, ...days.map((d, i) => ({ key: d, label: label(d, i), jobs: [] as JobCard[] })), { key: "none", label: "No day set", jobs: [] }];
  for (const j of jobs) {
    if (j.status === "done" || j.status === "cancelled" || j.team.kind === "guest_communication" || !here(j)) continue;
    const when = jobWhen(j);
    const key = j.facts.late || (when && when.day < today) ? "late" : !when ? "none" : days.includes(when.day) ? when.day : null;
    if (key) out.find((d) => d.key === key)!.jobs.push(j);
  }
  const order = (j: JobCard) => {
    const w = jobWhen(j);
    return `${w?.day ?? "9"} ${w?.time ?? "99"}`;
  };
  for (const d of out) d.jobs.sort((a, b) => order(a).localeCompare(order(b)) || a.key.localeCompare(b.key, undefined, { numeric: true }));
  return out.filter((d) => d.jobs.length);
}
