import { createTool } from "@mastra/core/tools";
import type { JobView } from "@stayfix/contracts";
import { getPlaybook, playbooks } from "@stayfix/playbook";
import { z } from "zod";
import type { OpsDeps } from "../deps.js";
import { askerOf, viewerOf } from "./scope.js";

/** A ticket in a few fields: enough to answer, small enough to list many. */
const brief = (t: JobView) => ({
  key: t.key,
  title: t.title,
  where: t.place.label,
  city: t.place.city,
  team: t.owner?.name ?? t.team,
  status: t.status,
  priority: t.priority,
  assignee: t.assignee,
  eta: t.eta,
  dueAt: t.dueAt,
  slaMissed: !!t.slaBreachedAt,
  guestWaiting: t.guestFacing && !!t.guest,
  costEstimateEur: t.costEstimateEur,
  ownerApproval: t.ownerApproval?.status ?? null,
});

/** Read-only tools for the ops assistant. */
export function createOpsTools(deps: OpsDeps) {
  const present = <T>(value: T, city?: string): T => (deps.present ? deps.present(value, city) : value);
  const findTickets = createTool({
    id: "find_tickets",
    description: "Open tickets (or recent ones with includeClosed), filtered by apartment code, city, team name or assignee.",
    inputSchema: z.object({
      unitCode: z.string().optional().describe("e.g. BER-MIT-101"),
      city: z.string().optional(),
      team: z.string().optional().describe("team name or kind: maintenance, cleaning, property_management, guest_communication"),
      assignee: z.string().optional(),
      includeClosed: z.boolean().optional(),
    }),
    execute: async (filter, context) => present((await deps.findTickets(filter, viewerOf(context))).map(brief), filter.city),
  });

  const getTicket = createTool({
    id: "get_ticket",
    description: "One ticket by key (SF-123): details, the case it belongs to, and its timeline (who did what, comments).",
    inputSchema: z.object({ key: z.string() }),
    execute: async ({ key }, context) => {
      const d = await deps.ticket(key, viewerOf(context));
      return present({
        ticket: { ...brief(d), description: d.description, scope: d.scope.kind, case: d.case, guest: d.guest },
        timeline: d.timeline.map((e) => ({ at: e.at, type: e.type, by: "name" in e.actor ? e.actor.name : e.actor.type === "agent" ? e.actor.agentId : e.actor.type, ...("text" in e ? { text: e.text } : {}) })),
        related: d.related.map(brief),
      }, d.place.city);
    },
  });

  const getApartment = createTool({
    id: "get_apartment",
    description:
      "One apartment by code: who's in tonight, next arrival, owner and approval limit, the contract's terms, appliances with their last service and who did it, open case, stays and tickets.",
    inputSchema: z.object({ code: z.string() }),
    execute: async ({ code }, context) => {
      const a = await deps.apartment(code, viewerOf(context));
      return present({ ...a, tickets: a.tickets.map(brief) });
    },
  });

  const listApartments = createTool({
    id: "list_apartments",
    description: "Apartments with occupancy tonight, next arrival, owner and open tickets. Filter by city or freeTonight.",
    inputSchema: z.object({ city: z.string().optional(), freeTonight: z.boolean().optional() }),
    execute: async (filter, context) => present(await deps.apartments(filter, viewerOf(context)), filter.city),
  });

  const readPlaybook = createTool({
    id: "read_playbook",
    description: "What to do for a kind of problem: steps, which teams, SLAs, staff tips. Without an id, lists the playbooks.",
    inputSchema: z.object({ playbookId: z.string().optional() }),
    execute: async ({ playbookId }) =>
      playbookId ? (getPlaybook(playbookId) ?? { error: `No playbook ${playbookId}` }) : playbooks.map((p) => ({ id: p.id, title: p.title })),
  });

  const findCase = createTool({
    id: "find_case",
    description:
      "A case by the guest's name, an apartment code, a ticket key or the problem: what was last said in its room and by whom (colleagues, Fixie, the guest), who answers, who was asked to answer, what was offered, each job's real state, Fixie's suggestions still waiting for a yes or no, and whose move it is. Read it before saying or suggesting anything about a guest. Shows up to three; moreNotShown says how many more matched.",
    inputSchema: z.object({ search: z.string().min(2).describe("guest name, apartment code, ticket key (SF-123) or problem") }),
    execute: async ({ search }, context) => (deps.cases ? present(await deps.cases(search, askerOf(context))) : { error: "Not available here" }),
  });

  const whatWaits = createTool({
    id: "what_waits",
    description:
      "The asker's board as it lists it, in its order: what needs the asker first, then what waits for a named other person, then the rest; each with the board's headline and sentence, since when, who it waits for, its open jobs and the next arrival at the place. For \"who is waiting longest\", \"what is at risk before tomorrow's arrivals\", \"what needs me\".",
    inputSchema: z.object({}),
    execute: async (_input, context) => (deps.waiting ? present(await deps.waiting(askerOf(context))) : { error: "Not available here" }),
  });

  const openPromises = createTool({
    id: "open_promises",
    description:
      "What the record shows we told guests we would do that is still open: a time told for a job (still to come or passed) or one that no longer holds, a colleague Fixie said will answer, a money question passed on, a refund waiting to be decided, a job on hold the guest was told we will write about, a check before the next arrival that is due. Each with the guest, the apartment, since when and whose move it is. Promises made only in words are not in the record: read the note.",
    inputSchema: z.object({}),
    execute: async (_input, context) => (deps.openPromises ? present(await deps.openPromises(askerOf(context))) : { error: "Not available here" }),
  });

  // Editing a playbook with Fixie: bound to the playbook page the person asks from, never an id.
  const onPage = (context: Parameters<typeof askerOf>[0]) => askerOf(context).playbook;
  const playbookStats = createTool({
    id: "playbook_stats",
    description:
      "How the playbook on the person's page went in the last 30 days: cases, and per step how many worked, did not, or asked for a person, and how cases ended, with the cases' keys as sources (C-142). Numbers come from the record, never estimate one. Only on a playbook's page.",
    inputSchema: z.object({ question: z.string().describe("What the person wants to know, in their words") }),
    execute: async (_input, context) => {
      const pb = onPage(context);
      if (!pb) return { error: "Not on a playbook's page: ask the person to open the playbook first." };
      return deps.playbookStats ? deps.playbookStats(pb.id, askerOf(context)) : { error: "Not available here" };
    },
  });
  const draftPlaybookChange = createTool({
    id: "draft_playbook_change",
    description:
      "Write a change to the playbook on the person's page into their open draft (opened if none is), as a JSON merge patch on the playbook (RFC 7396: objects merge, null removes, an array is replaced whole; read_playbook first for its fields). It goes through the same checks as a person's edit: guests hear roles, never team names; no time the team has not given. A refused change comes back with its problems: fix it and try again, or tell the person. It never publishes: the person reads the draft on the left and publishes it. Only for a lead of Arbio, on a playbook's page.",
    inputSchema: z.object({
      patch: z.record(z.string(), z.unknown()).describe("JSON merge patch on the playbook, e.g. { guestComms: { escalated: \"…\" } }"),
      why: z.string().describe("The change in one sentence, for the draft's history"),
    }),
    execute: async (input, context) => {
      const pb = onPage(context);
      if (!pb) return { ok: false, problems: ["Not on a playbook's page: ask the person to open the playbook first."] };
      return deps.draftPlaybookChange ? deps.draftPlaybookChange(pb.id, input, askerOf(context)) : { ok: false, problems: ["Not available here"] };
    },
  });

  const lookUpKnowledge = createTool({
    id: "look_up_knowledge",
    description:
      "What the team wrote down, by a few words: how something was handled, a building's quirks, a city's rules. For an apartment (its reference LST-7304 or its name) the entries on it, its property and its city; else every entry. Written by different people over time, in English and German, some out of date: say who wrote it when and how old it is when it matters.",
    inputSchema: z.object({ question: z.string().min(2), apartment: z.string().optional() }),
    execute: async (input, context) => (deps.knowledge ? { entries: await deps.knowledge(input, askerOf(context)) } : { error: "Not available here" }),
  });

  const searchMail = createTool({
    id: "search_mail",
    description:
      "The shared ops mailbox by a few words: a technician's offer, the building management's notices (work on the heating, a new door code), a complaint. Mail names addresses and flats in plain text, not by id. Never repeat a door code from a mail.",
    inputSchema: z.object({ question: z.string().min(2) }),
    execute: async (input, context) => (deps.mail ? { mails: await deps.mail(input, askerOf(context)) } : { error: "Not available here" }),
  });

  const proposeRefund = createTool({
    id: "propose_refund",
    description:
      "Propose a refund for the guest of this case's room, when a colleague asks you to decide or suggest one. Without an amount it proposes Fixie's suggestion: a quarter of one night, kept within what the asker may approve for the stay. It goes on the case's card for a person to approve or change; you never approve it. Say the amount, why, and who approves it (waitsFor).",
    inputSchema: z.object({ amountEur: z.number().positive().max(1000).optional(), reason: z.string().min(3).max(300) }),
    execute: async (input, context) => (deps.proposeRefund ? deps.proposeRefund(input, askerOf(context)) : { ok: false as const, reason: "Not available here" }),
  });

  return {
    propose_refund: proposeRefund,
    look_up_knowledge: lookUpKnowledge,
    search_mail: searchMail,
    playbook_stats: playbookStats,
    draft_playbook_change: draftPlaybookChange,
    find_tickets: findTickets,
    get_ticket: getTicket,
    get_apartment: getApartment,
    list_apartments: listApartments,
    read_playbook: readPlaybook,
    find_case: findCase,
    what_waits: whatWaits,
    open_promises: openPromises,
  };
}
export type OpsTools = ReturnType<typeof createOpsTools>;
