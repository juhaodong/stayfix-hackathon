import { TEAM_LABEL } from "./chapters.js";
import { fill } from "./engine.js";
import { END_LABEL, templateTitle, type FlowEnd, type Lane, type PlaybookFlow } from "./flow.js";
import { catalogueEntry } from "./registry.js";
import type { EndKind, Playbook, TicketTemplate } from "./types.js";

/**
 * Flow B: the same playbook in three lanes, one per party (Guest, Fixie and
 * the rules, Team), time from left to right. Built from `flowOf`: each flow step becomes one or two
 * cells (what Fixie or the team does, and what the guest says or reads there), each cell keeps its
 * step's key, so choosing a cell chooses the step and the detail below is flow A's. Ends stand in the
 * last column, in the lane of the cell they leave from. The words are templated from the playbook;
 * its `labels` win where the design says it better: `lane.<cell>.kicker|title|line`,
 * `lane.wire.<from>.<to>` and `lane.end.<kind>` ("" drops a line). A wire's own words may hold the
 * counts: `{count}` (the end's), `{worked}`, `{worked.n}`, `{failed}`, `{person}` (the step it leaves);
 * an unknown count drops with the space or " · " before it.
 */
export interface LaneCell {
  id: string;
  /** The flow step it shows (a node key, or an end key for an end): what choosing it opens. */
  key: string;
  lane: Lane;
  /** 0-based; ends stand in `columns` (after the last). */
  col: number;
  kicker: string;
  title: string;
  line: string | null;
  end?: boolean;
  /** For an end: how it is placed among the ends of its lane (0-based) and how many there are. */
  slot?: { i: number; n: number };
}

export interface LaneWire {
  from: string;
  to: string;
  label: string | null;
  /** Only when a condition holds (a follow-up): drawn dashed. */
  dashed?: boolean;
}

export interface PlaybookLanes {
  lanes: { lane: Lane; title: string; sub: string }[];
  /** Columns of steps (ends come after them). */
  columns: number;
  cells: LaneCell[];
  wires: LaneWire[];
}

/** The fewest columns a diagram has: the design's six, so short playbooks do not stretch. */
export const LANE_COLUMNS = 6;

const END_SHORT: Partial<Record<EndKind, string>> = { checked: "Checked", no_refund: "No refund", handed_to_person: "A person answers" };
const duration = (m: number) => (m % 60 === 0 ? `${m / 60} h` : `${m} min`);
const quote = (s: string | null | undefined) => (s ? `"${s}"` : "");
/** The first sentence of a guest line, without a leading thanks ("Thanks for trying. I've asked…" → "I've asked…"). */
const firstSentence = (s: string | null | undefined) => {
  const parts = (s ?? "").split(/(?<=[.!?])\s+/).filter((x) => !/^(thanks|sorry)\b/i.test(x));
  return (parts[0] ?? "").replace(/[.]$/, "");
};
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export function lanesOf(p: Playbook, flow: PlaybookFlow, vars: Record<string, unknown> = {}): PlaybookLanes {
  const L = p.labels ?? {};
  const say = (id: string, part: "kicker" | "title" | "line", fallback: string | null) => {
    const own = L[`lane.${id}.${part}`];
    return own === undefined ? fallback : own === "" ? null : fill(own, vars);
  };
  const cells: LaneCell[] = [];
  const wires: LaneWire[] = [];
  const taken = new Set<string>();
  /** Which cell a flow step's ways out leave from (a merged rule, the step's main cell). */
  const cellOf = new Map<string, string>();
  const wire = (from: string, to: string, label: string | null, dashed = false, count: string | null = null) => {
    const own = L[`lane.wire.${from}.${to}`];
    const step = cells.find((c) => c.id === from)?.key ?? "";
    const n = (i: number) => outcome(step, i)?.count ?? null;
    const vals: Record<string, string | null> = { count, worked: n(0), "worked.n": n(0)?.split(" ")[0] ?? null, failed: n(1), person: n(2) };
    const text = own === undefined ? label : own ? own.replace(/(\s·\s|\s)?\{([\w.]+)\}/g, (_, pre: string | undefined, k: string) => (vals[k] ? `${pre ?? ""}${vals[k]}` : "")) : null;
    wires.push({ from, to, label: text || null, ...(dashed ? { dashed } : {}) });
  };
  /**
   * A cell after `from`: "same" stands in its column (a reply: the guest answers, waits, reads),
   * "next" one column on (time passes), "free" in the same column when this lane is free there.
   */
  const add = (id: string, key: string, lane: Lane, mode: "same" | "next" | "free", from: string | null, kicker: string, title: string, line: string | null, label: string | null = null, dashed = false) => {
    const src = from ? cells.find((c) => c.id === from) : undefined;
    let col = src ? (mode === "next" ? src.col + 1 : src.col) : 0;
    if (mode === "free" && taken.has(`${lane}:${col}`)) col++;
    while (taken.has(`${lane}:${col}`)) col++;
    taken.add(`${lane}:${col}`);
    cells.push({ id, key, lane, col, kicker: say(id, "kicker", kicker) ?? kicker, title: say(id, "title", title) ?? title, line: say(id, "line", line) });
    if (src) wire(src.id, id, label, dashed);
    if (!cellOf.has(key)) cellOf.set(key, id);
    return id;
  };
  const outcome = (key: string, i: number) => flow.nodes.find((n) => n.key === key)?.outcomes[i];
  const counted = (o: { label: string; count: string | null } | undefined) => (o ? `${lower(o.label.split(" · ")[0]!)}${o.count ? ` · ${o.count}` : ""}` : null);
  const job = (t: TicketTemplate) => [`job · ${duration(t.slaMinutes)}`, t.name ?? flow.nodes.find((n) => n.key === t.id)?.title ?? templateTitle(t), `${TEAM_LABEL[t.team]} · as soon as possible`] as const;
  const core = p.tickets.find((t) => !t.when && t.guestFacing) ?? p.tickets.find((t) => !t.when);

  let head: string | null = null;
  let coreCell: string | null = null;
  for (const n of flow.nodes) {
    switch (n.kind) {
      case "start": {
        if (p.start) {
          head = add("start", "start", "team", "same", null, "starts", "A guest checks out", null);
          break;
        }
        const g = add("start", "start", "guest", "same", null, n.label.includes("reports") ? "reports" : "asks", n.title, null);
        head = add("recognises", "start", "fixie", "same", g, "recognises", p.title, `from ${p.signals.length} phrases`);
        cellOf.set("start", "recognises");
        break;
      }
      case "intake": {
        const a = add("intake", "intake", "fixie", "next", head, "asks first", `${p.intake.length} ${p.intake.length === 1 ? "question" : "questions"}`, p.intake.map((q) => lower((q.short ?? q.question).replace(/\?$/, ""))).join(", "));
        head = add("intake_g", "intake", "guest", "same", a, "answers", "Answers the questions", null, "asks");
        break;
      }
      case "rule": {
        // Every rule before the steps (and a display step after them) is one cell: "checks".
        if (cells.some((c) => c.id === "rules")) {
          cellOf.set(n.key, "rules");
          break;
        }
        head = add("rules", n.key, "fixie", "next", head, "checks", n.title, "rules before the steps");
        cellOf.set(n.key, "rules");
        break;
      }
      case "answer": {
        const a = add("answers", n.key, "fixie", "next", head, "answers from the stay", n.title, null);
        head = add("answers_g", n.key, "guest", "same", a, "reads", quote(firstSentence(n.detail.guestReads)), null, "answer");
        cellOf.set(n.key, "answers_g");
        break;
      }
      case "self_serve": {
        const s = p.selfServe!;
        const t = add("self_serve", n.key, "guest", "free", head, `tries · ${s.fallbackSteps.length} steps`, n.title, `${s.fallbackSteps.length} steps, ${s.maxRounds} ${s.maxRounds === 1 ? "round" : "rounds"}`);
        head = t;
        // Without a hand-over step of its own, the steps that do not help hand over to the core job.
        if (core && !flow.nodes.some((x) => x.kind === "handover")) {
          const failed = [counted(outcome(n.key, 1)), counted(outcome(n.key, 2))].filter(Boolean).join(" · ");
          head = add("hands_over", n.key, "fixie", "free", t, "hands over", quote(firstSentence(p.guestComms.escalated)), null, failed || null);
          if (cells.some((c) => c.id === "rules")) wire("rules", "hands_over", null);
        }
        break;
      }
      case "handover": {
        head = add("handover", n.key, "fixie", "free", head, "goes to", n.title, "another playbook", counted(outcome("self_serve", 1)));
        // The playbook it goes to opens its own job when the guest is still not in.
        const g = p.goesTo?.find((x) => x.when.kind === "self_serve_failed");
        const t = g ? catalogueEntry(g.playbookId)?.tickets.find((x) => !x.when && x.guestFacing) : undefined;
        if (t) {
          const [k, title, line] = job(t);
          head = add("handover_job", n.key, "team", "next", head, k, title, line, "opens the job");
          cellOf.set(n.key, "handover_job");
        }
        break;
      }
      case "decision": {
        const d = add("decision", n.key, "team", "next", head, `a person decides · ${duration(p.decision!.dueMinutes)}`, n.title, null);
        add("decision_g", n.key, "guest", "same", d, "waits", quote(firstSentence(p.decision!.guestLines.waiting)), null);
        head = d;
        break;
      }
      case "ticket": {
        const t = p.tickets.find((x) => x.id === n.key)!;
        const [k, title, line] = job(t);
        const j = add(n.key, n.key, "team", "next", head, k, title, line, head === "hands_over" || head === "handover" ? "opens the job" : null);
        if (t.guestFacing && p.guestComms.etaSet) add(`${n.key}_g`, n.key, "guest", "same", j, "waits", quote(firstSentence(fill(p.guestComms.etaSet, { eta: "9:40", ...vars }))), null);
        if (t === core) coreCell = j;
        head = j;
        // The guest is asked once the job is done; a "yes" ends it.
        if (t === core && p.ends?.includes("fixed_confirmed") && p.guestComms.resolvedCheck) {
          const key = `fixed_confirmed@${n.key}`;
          const a = add("confirm", key, "fixie", "next", j, "asks", quote(p.guestComms.resolvedCheck.split(/(?<=[.!?])\s+/).pop()), null, "marked fixed");
          add("confirm_g", key, "guest", "same", a, "confirms", quote("Yes, it works"), null);
          cellOf.set(key, "confirm_g");
        }
        break;
      }
      case "paper": {
        const w = add("papers", n.key, "fixie", "next", head, "writes", `The ${n.detail.facts[0]?.value.toLowerCase() ?? "paper"} paper`, "from the case's facts", head === "decision" ? "yes" : null);
        const s = add("papers_t", n.key, "team", "next", w, "sends", "Sets the amount, sends", null, "draft");
        add("papers_g", n.key, "guest", "same", s, "reads", quote(firstSentence(n.detail.guestReads)), null, "posted in the chat");
        cellOf.set(n.key, "papers_t");
        head = s;
        break;
      }
      case "stay_change": {
        head = add(n.key, n.key, "team", "next", head, "changes the stay", n.title, null);
        break;
      }
      case "follow_up": {
        const t = p.tickets.find((x) => x.id === n.key)!;
        add(n.key, n.key, "team", "next", coreCell ?? head, "follow-up · if", n.title, TEAM_LABEL[t.team], null, true);
        break;
      }
      default:
        break;
    }
  }

  // The last steps stand in the last column, before the ends (Getting in's job, as the design draws it).
  const last = Math.max(0, ...cells.map((c) => c.col));
  const columns = Math.max(LANE_COLUMNS, last + 1);
  if (last < columns - 1) for (const c of cells.filter((x) => x.col === last)) c.col = columns - 1;

  // Ends: one per kind and lane, in the lane of the cell it leaves from.
  const ends: LaneCell[] = [];
  for (const e of flow.ends) {
    if (e.kind === "emergency" && cells.some((c) => c.id === "hands_over")) continue; // the danger rule hands over at once
    // A refused refund leaves from the decision; the guest's "yes" after the job ends it in the guest's lane.
    const from =
      (e.kind === "no_refund" && cells.find((c) => c.id === "decision")?.id) ||
      (e.kind === "fixed_confirmed" && e.from === core?.id && cells.find((c) => c.id === "confirm_g")?.id) ||
      cellOf.get(e.from) ||
      cellOf.get(e.from.split(":")[0]!);
    const src = cells.find((c) => c.id === from);
    if (!src) continue;
    const id = `end:${e.kind}:${src.lane}`;
    if (!ends.some((x) => x.id === id)) {
      const label = L[`lane.end.${e.kind}`] ?? (e.kind === "goes_to" ? e.label.replace(/^Goes to: /, "") : (END_SHORT[e.kind] ?? END_LABEL[e.kind]));
      ends.push({ id, key: e.key, lane: src.lane, col: columns, kicker: "", title: label, line: null, end: true });
    }
    wire(src.id, id, endLabel(e, src.id), false, e.count);
  }
  for (const lane of ["guest", "fixie", "team"] as const) {
    const mine = ends.filter((x) => x.lane === lane);
    mine.forEach((x, i) => (x.slot = { i, n: mine.length }));
  }

  function endLabel(e: FlowEnd, from: string): string | null {
    // Where the guest gets on alone, how often; where it goes elsewhere, why and how often. The end of
    // the last step (or of a job: moved, refunded) says it in its own name.
    if (from === "self_serve" || from === "answers_g") return counted(outcome(e.from, 0));
    if (e.kind === "goes_to") {
      const why = p.goesTo?.find((g) => `Goes to: ${g.title ?? g.why}` === e.label)?.why;
      return why ? `${lower(why)}${e.count ? ` · ${e.count}` : ""}` : null;
    }
    if (from === "rules" || (e.kind === "no_refund" && from === "decision")) return `${lower(e.label)}${e.count ? ` · ${e.count}` : ""}`;
    return null;
  }

  const team = p.decision ? "people, in the group" : cells.some((c) => c.lane === "team" && c.id !== "handover_job") ? "jobs, in the group" : "only if it fails";
  return {
    lanes: [
      { lane: "guest", title: "Guest", sub: L["lane.guest.sub"] ?? "in the chat" },
      { lane: "fixie", title: "Fixie", sub: "and the rules" },
      { lane: "team", title: "Team", sub: L["lane.team.sub"] ?? team },
    ],
    columns,
    cells: [...cells, ...ends],
    wires,
  };
}
