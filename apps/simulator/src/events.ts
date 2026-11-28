import type { Api } from "./stack.js";
import type { SituationEvent } from "./pack.js";

export type EventContext = { api: Api; conversationId: string; reservationCode: string; situationId: string };

export type FiredEvent = { at: string; kind: string; by: string; text: string; outcome: "fired" | "skipped"; note: string };

type Handler = (ctx: EventContext, ev: SituationEvent) => Promise<string>;

/** Non-guest events the api can take today, by the pack's `kind`. Every other kind is logged as skipped. */
const HANDLERS: Partial<Record<string, Handler>> = {};

export async function fire(ctx: EventContext, ev: SituationEvent): Promise<FiredEvent> {
  const base = { at: ev.at, kind: ev.kind, by: ev.by, text: ev.text };
  const handler = HANDLERS[ev.kind];
  if (!handler) return { ...base, outcome: "skipped", note: `no entry point for ${ev.kind} yet` };
  try {
    return { ...base, outcome: "fired", note: await handler(ctx, ev) };
  } catch (err) {
    return { ...base, outcome: "skipped", note: `failed: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export const isGuestBeat = (ev: SituationEvent) => ev.kind === "guest_message" && ev.by === "guest";
