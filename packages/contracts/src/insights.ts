import { z } from "zod";

import { TeamKind } from "./team.js";

/** `GET /insights?manager=`: how the last 30 days went, read from the event log. */
export const InsightsQuery = z.object({ manager: z.string().min(1).optional() });
export type InsightsQuery = z.infer<typeof InsightsQuery>;

const Median = z.object({ medianS: z.number().nullable(), count: z.number().int() });

export const Insights = z.object({
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  days: z.number().int(),
  /** Guest cases opened in the window, those still open now (whenever they were opened), and those closed in the window. */
  cases: z.object({ opened: z.number().int(), open: z.number().int(), closed: z.number().int() }),
  /** Guest cases closed in the window, and those closed without a person or an owner doing anything in them. */
  fixieResolved: z.object({ closed: z.number().int(), byFixie: z.number().int() }),
  /** Fixie's answer to a guest who wrote; and, once a case was handed over, the first colleague who acted on it. */
  firstResponse: z.object({ fixie: Median, colleague: Median }),
  /** From the report to the case closed, for cases a person worked on (not Fixie's own), overall and per problem (playbook), slowest first. */
  fixTime: Median.extend({ byProblem: z.array(Median.extend({ playbookId: z.string(), problem: z.string() })) }),
  /** Refunds given, by who decided: the team within the manager's limit, or a lead above it. */
  refunds: z.object({
    count: z.number().int(),
    totalCents: z.number().int(),
    team: z.object({ count: z.number().int(), totalCents: z.number().int() }),
    lead: z.object({ count: z.number().int(), totalCents: z.number().int() }),
  }),
  /** Apartments with two or more cases of the same problem that stays with the place (hot water, heating, Wi-Fi), the most first. */
  clusters: z.array(z.object({ unitCode: z.string(), unitName: z.string(), playbookId: z.string(), problem: z.string(), cases: z.number().int() })),
  /** Work jobs that went past their promised time (due or arrival), by team; answering a waiting guest is not one. */
  lateJobs: z.object({ total: z.number().int(), byTeam: z.array(z.object({ team: TeamKind, count: z.number().int() })) }),
});
export type Insights = z.infer<typeof Insights>;
