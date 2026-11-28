import { END_LABEL, shapeOf, startsWhen, type FlowKind } from "./flow.js";
import { catalogue, catalogueEntry } from "./registry.js";
import { PLAYBOOK_GROUPS, type PlaybookGroup } from "./types.js";

/**
 * The Playbooks catalogue as the page lists it: one row per kind of
 * request, some rows holding two playbooks ("No heating · Lift out of order"), each name its own link.
 * What starts it, its shape and how it can end are the design's own words for the row. A playbook in
 * force that no row names (a published new one) gets a row of its own under its group.
 */
export interface CatalogueRowSpec {
  group: PlaybookGroup;
  /** The names in the row, each with the playbook it opens. */
  names: { title: string; id: string }[];
  /** Between the names: " · " unless the row reads as one phrase ("Gas or water danger"). */
  joiner?: string;
  startsWhen: string;
  shape: FlowKind[];
  ends: string;
}

const s = (spec: string): FlowKind[] =>
  spec.split(" ").map((k) => ({ start: "start", step: "intake", answer: "answer", rule: "rule", dec: "decision", hand: "handover", job: "ticket", visit: "visit", paper: "paper", chg: "stay_change", fu: "follow_up" })[k] as FlowKind);

export const CATALOGUE_ROWS: readonly CatalogueRowSpec[] = [
  { group: "repair", names: [{ title: "No hot water", id: "no_hot_water" }], startsWhen: "The guest says the water is cold", shape: s("start step rule step job fu"), ends: "Fixed and confirmed · Visit · The guest moved · Refund" },
  { group: "repair", names: [{ title: "Wi-Fi not working", id: "wifi_down" }], startsWhen: "The guest cannot get online", shape: s("start step step job visit"), ends: "Fixed and confirmed · Visit booked" },
  {
    group: "repair",
    names: [
      { title: "No heating", id: "no_heating" },
      { title: "Lift out of order", id: "lift_out_of_order" },
    ],
    startsWhen: "The flat is cold · the lift is stuck",
    shape: s("start step rule step job fu"),
    ends: "Fixed and confirmed · The guest moved",
  },
  { group: "repair", names: [{ title: "Dirty tap water", id: "water_quality" }], startsWhen: "The tap water is brown or dirty", shape: s("start step step job"), ends: "Fixed and confirmed · The guest moved" },
  { group: "repair", names: [{ title: "Not clean", id: "unit_not_clean" }], startsWhen: "The guest finds the flat dirty", shape: s("start step job visit"), ends: "Cleaned and confirmed · Refund" },
  { group: "access", names: [{ title: "Getting in", id: "getting_in" }], startsWhen: "The guest asks how to get in", shape: s("start answer rule step hand job"), ends: "Answered · Let in by the local team" },
  { group: "access", names: [{ title: "Check-in details missing", id: "checkin_details_missing" }], startsWhen: "Paid, but no address or code yet", shape: s("start answer paper"), ends: "Details sent · A person" },
  {
    group: "access",
    names: [
      { title: "Locked out", id: "locked_out" },
      { title: "Lost key", id: "lost_key" },
    ],
    startsWhen: "The door will not open · the key is gone",
    shape: s("start step job visit"),
    ends: "Let in · Locksmith visit booked · Charge for the key",
  },
  { group: "money", names: [{ title: "Refund request", id: "refund_request" }], startsWhen: "The guest asks for money back", shape: s("start step rule dec paper"), ends: "Refund sent · No refund, reason told · Booked elsewhere: ask there" },
  { group: "money", names: [{ title: "Outstanding payment", id: "outstanding_payment" }], startsWhen: "The guest asks how to pay what is left", shape: s("start answer hand"), ends: "Paid · A person" },
  { group: "stay", names: [{ title: "Move to another apartment", id: "move_apartment" }], startsWhen: "The guest asks to move, or the flat is unusable", shape: s("start step dec chg paper"), ends: "Moved, new access sent · Stays" },
  {
    group: "stay",
    names: [
      { title: "Early check-in", id: "early_checkin" },
      { title: "Late check-out", id: "early_checkin" },
    ],
    startsWhen: "The guest asks to arrive early or leave late",
    shape: s("start answer dec"),
    ends: "Yes · Yes, for a fee · No, bags can wait",
  },
  { group: "stay", names: [{ title: "Extend the stay", id: "extend_stay" }], startsWhen: "The guest wants more nights", shape: s("start answer dec chg"), ends: "Extended · Not free, other flat offered" },
  { group: "stay", names: [{ title: "Cancel or change the booking", id: "cancel_or_change_booking" }], startsWhen: "The guest asks to cancel or change dates", shape: s("start answer"), ends: "Answered: through the booking platform" },
  { group: "info", names: [{ title: "Invoice or proof of stay", id: "invoice_or_proof" }], startsWhen: "The guest asks for an invoice or a paper", shape: s("start step paper"), ends: "Invoice sent (within 48 h) · Proof of stay sent" },
  { group: "handover", names: [{ title: "Asks for a person", id: "other" }], startsWhen: "The guest wants a person, or calls", shape: s("start hand"), ends: "Answered by a person" },
  { group: "handover", names: [{ title: "Noise at night", id: "noise_at_night" }], startsWhen: "Neighbours or a party are too loud", shape: s("start step hand job"), ends: "Quiet again · The guest moved" },
  {
    group: "safety",
    names: [
      { title: "Gas", id: "gas_smell" },
      { title: "water danger", id: "water_leak" },
    ],
    joiner: " or ",
    startsWhen: "The guest smells gas or sees water coming in",
    shape: s("start rule job"),
    ends: "Emergency line called · Job opened",
  },
  { group: "between_stays", names: [{ title: "Turnover cleaning and laundry", id: "turnover_cleaning" }], startsWhen: "A guest checks out", shape: s("start job fu"), ends: "Ready for the next guest · Damage found" },
];

/** A suggestion as the catalogue counts it (a `playbook_proposal`'s identity). */
export interface CatalogueSuggestion {
  id: string;
  kind: string;
  status: string;
  playbookId: string;
  playbookTitle: string;
}

/** A row of the catalogue (`GET /playbooks`): the design's words for it, its cases, its pending suggestions' ids. */
export interface CatalogueLine {
  key: string;
  group: PlaybookGroup;
  names: { title: string; id: string }[];
  joiner: string;
  startsWhen: string;
  shape: FlowKind[];
  ends: string;
  /** Shown before the engine runs it: every name in the row is catalogue-only. */
  isNew: boolean;
  /** Guests' cases of its playbooks (in force). */
  cases: number;
  /** Pending suggestions about a playbook in the row, by id. */
  suggestions: string[];
}

/**
 * Whether a suggested change is about one of these playbooks. One about the catch-all that runs a
 * catalogue-only workflow today names that workflow by title (the seeded refund one) and is about it.
 */
export function suggestionIsAbout(x: Pick<CatalogueSuggestion, "kind" | "playbookId" | "playbookTitle">, ids: readonly string[]): boolean {
  if (x.kind !== "change") return false;
  const previewTitles = new Set(catalogue().filter((p) => p.catalogueOnly).map((p) => p.title));
  return ids.some((id) => catalogueEntry(id)?.catalogueOnly && catalogueEntry(id)?.title === x.playbookTitle) || (ids.includes(x.playbookId) && !previewTitles.has(x.playbookTitle));
}

/**
 * The catalogue: the design's rows (`CATALOGUE_ROWS`: some hold two playbooks, each
 * name its own link), a row of its own for a playbook in force no row names (published from a
 * suggestion), each with its cases and pending suggestions; by group in the page's order. A suggested
 * new playbook stands with the catch-all it was learned from.
 */
export function catalogueOf(cases: Readonly<Record<string, number>>, proposals: readonly CatalogueSuggestion[]): CatalogueLine[] {
  const pending = proposals.filter((p) => p.status === "pending");
  const about = (ids: string[]) => pending.filter((x) => suggestionIsAbout(x, ids)).map((x) => x.id);
  const count = (ids: string[]) => ids.reduce((n, id) => n + (cases[id] ?? 0), 0);
  const rows: CatalogueLine[] = CATALOGUE_ROWS.map((r, i) => {
    const ids = [...new Set(r.names.map((n) => n.id))];
    return {
      key: `row${i}`,
      group: r.group,
      names: r.names.map((n) => ({ ...n })),
      joiner: r.joiner ?? " · ",
      startsWhen: r.startsWhen,
      shape: [...r.shape],
      ends: r.ends,
      isNew: ids.every((id) => !!catalogueEntry(id)?.catalogueOnly),
      cases: count(ids),
      suggestions: about(ids),
    };
  });
  const named = new Set(CATALOGUE_ROWS.flatMap((r) => r.names.map((n) => n.id)));
  for (const p of catalogue().filter((x) => !named.has(x.id)))
    rows.push({ key: p.id, group: p.group ?? "repair", names: [{ title: p.title, id: p.id }], joiner: " · ", startsWhen: startsWhen(p), shape: shapeOf(p), ends: (p.ends ?? []).map((e) => END_LABEL[e]).join(" · "), isNew: !!p.catalogueOnly, cases: count([p.id]), suggestions: about([p.id]) });
  for (const n of pending.filter((x) => x.kind === "new")) rows.find((r) => r.names.some((x) => x.id === "other"))?.suggestions.push(n.id);
  const rank = (g: PlaybookGroup) => PLAYBOOK_GROUPS.indexOf(g);
  return rows.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r.group) - rank(b.r.group) || a.i - b.i).map((x) => x.r);
}
