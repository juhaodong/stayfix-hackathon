import { RequestContext } from "@mastra/core/request-context";
import type { AssistantAsker, ConversationScope } from "../deps.js";

const SCOPE_KEY = "stayfix.scope";

/** The RequestContext to pass to agent.stream/generate for one conversation. */
export function conversationContext(scope: ConversationScope): RequestContext {
  return new RequestContext([[SCOPE_KEY, scope]]);
}

/** The run's conversation if the api bound one (staff tools check what they read against it). */
export function boundOf(context: { requestContext?: { get(key: string): unknown } } | undefined): ConversationScope | undefined {
  return context?.requestContext?.get(SCOPE_KEY) as ConversationScope | undefined;
}

/** Read the run's conversation inside a tool. Throws if the api didn't bind one. */
export function scopeOf(context: { requestContext?: { get(key: string): unknown } } | undefined): ConversationScope {
  const scope = context?.requestContext?.get(SCOPE_KEY) as ConversationScope | undefined;
  if (!scope) throw new Error("This tool needs a conversation; the api must pass conversationContext().");
  return scope;
}

const VIEWER_KEY = "stayfix.viewer";

/** Who the ops assistant answers: a partner manager's person (`managers`) is told only about those managers' apartments. */
export interface OpsViewer {
  managers?: readonly string[];
}

/** The RequestContext to pass to the ops assistant's run for one person. */
export function viewerContext(viewer: OpsViewer): RequestContext {
  return new RequestContext([[VIEWER_KEY, viewer]]);
}

/** The run's viewer inside an ops tool; none bound: every manager. */
export function viewerOf(context: { requestContext?: { get(key: string): unknown } } | undefined): OpsViewer {
  return (context?.requestContext?.get(VIEWER_KEY) as OpsViewer | undefined) ?? {};
}

const ASKER_KEY = "stayfix.asker";

/**
 * The one RequestContext of an ops assistant run: who asks and where, and — from the
 * same object — the viewer the scoped ops tools read. `asker.managers` is derived on the server (the
 * caller's partner, the room's manager); it is what every tool is held to.
 */
export function askerContext(asker: AssistantAsker): RequestContext {
  const viewer: OpsViewer = asker.managers ? { managers: asker.managers } : {};
  return new RequestContext<unknown>([
    [ASKER_KEY, asker],
    [VIEWER_KEY, viewer],
  ]);
}

/** Who asks, inside a tool. None bound: a console asker with no scope beyond the viewer's. */
export function askerOf(context: { requestContext?: { get(key: string): unknown } } | undefined): AssistantAsker {
  const asker = context?.requestContext?.get(ASKER_KEY) as AssistantAsker | undefined;
  if (asker) return asker;
  const viewer = viewerOf(context);
  return { channel: "console", ...(viewer.managers ? { managers: viewer.managers } : {}) };
}
