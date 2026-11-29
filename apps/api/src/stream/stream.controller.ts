import { Controller, Get, NotFoundException, Param, Query, Req, Sse, UnauthorizedException, type MessageEvent } from "@nestjs/common";
import { FIXIE_ACTIVITY_EVENT } from "@stayfix/contracts";
import type { Request } from "express";
import { concatMap, filter, from, interval, map, merge, type Observable } from "rxjs";
import { BOOT_ID } from "../health.controller.js";
import { StreamRefsService } from "./stream-refs.js";
import { StreamService } from "./stream.service.js";
import { Access, AccessService, Seen, staffIdOf } from "../http/access.js";

/** Keeps proxies and browsers from closing idle streams, and names the process that holds the stream (`GET /health`'s `boot`). */
const heartbeat = () => interval(20_000).pipe(map((): MessageEvent => ({ type: "ping", data: BOOT_ID })));

@Controller("stream")
export class StreamController {
  constructor(
    private readonly streams: StreamService,
    private readonly access: AccessService,
    private readonly refs: StreamRefsService,
  ) {}

  /** What the guest app loads on (re)connect before following /stream/conversations/:id. */
  @Get("conversations/:id/guest-snapshot")
  @Access.owns("conversation", "id", "guest conversation")
  @Access.guestOf("the guest's own conversation as the guest sees it")
  guestSnapshot(@Param("id") id: string) {
    return this.streams.guestSnapshot(id);
  }

  /** Every domain event, for the ops console (board, cases, timelines). */
  @Sse("ops")
  @Access.handler("each event goes out only when it is about the caller's manager (or the platform's playbooks); an external partner's only about their jobs")
  @Access.external("only events about the partner's own jobs, their cases and rooms")
  async ops(@Req() req: Request): Promise<Observable<MessageEvent>> {
    // A partner's person hears only about their manager's apartments. An EventSource sends no headers: `?staff=`.
    // Who they are is read again for every event: a person can change teams while the stream is open.
    const me = staffIdOf(req);
    const scope = async () => ({ partner: await this.access.partnerOf(me), external: (await this.access.isExternal(me)) ? me! : undefined });
    const seen = new Seen();
    const events$ = this.streams.events$().pipe(
      concatMap((e) =>
        from(
          scope()
            .then(({ partner, external }) => (partner || external ? this.access.eventVisible(partner, e, seen, external) : true))
            .catch(() => false),
        ).pipe(map((ok) => (ok ? e : null))),
      ),
      filter((e) => e !== null),
    );
    // Fixie working on a team-only "@Fixie": a named SSE event beside the domain events, so a
    // client that does not know it ignores it. A partner's person hears it only for their own rooms.
    const fixie$ = this.streams.fixieActivity$().pipe(
      // A private question: only the colleague who asked is told Fixie is working on it.
      filter((a) => !a.privateTo || a.privateTo === me),
      concatMap((a) =>
        from(
          scope()
            .then(({ partner, external }) => (external ? this.access.externalVisible(external, "conversation", a.conversationId) : partner ? this.access.visible(partner, "conversation", a.conversationId) : true))
            .catch(() => false),
        ).pipe(map((ok) => (ok ? a : null))),
      ),
      filter((a) => a !== null),
      map((data): MessageEvent => ({ type: FIXIE_ACTIVITY_EVENT, data })),
    );
    // Each event with what it touches, in order.
    const withRefs$ = events$.pipe(concatMap((event) => from(this.refs.refsOf(event)).pipe(map((refs): MessageEvent => ({ data: { type: "event", event, refs } })))));
    return merge(withRefs$, fixie$, heartbeat());
  }

  /**
   * One conversation. `audience=guest` (default) gets GuestStreamEvent; `audience=staff` gets the
   * raw events about this conversation, its cases and their tickets.
   */
  @Sse("conversations/:id")
  @Access.owns("conversation")
  @Access.guestOf("the guest audience only, for the guest's own conversation; `audience=staff` needs a colleague")
  async conversation(@Param("id") id: string, @Req() req: Request, @Query("audience") audience = "guest"): Promise<Observable<MessageEvent>> {
    // The raw events (team notes, jobs, teams) only for a colleague: an EventSource sends `?staff=`.
    if (audience === "staff" && !staffIdOf(req)) throw new UnauthorizedException("Sign in as a colleague to follow the team's stream");
    // A team case's conversation (no guest) is never served to the guest audience.
    if (audience !== "staff" && !(await this.streams.servesGuest(id))) throw new NotFoundException(`No guest conversation ${id}`);
    const events$ =
      audience === "staff"
        ? this.streams.conversationEvents$(id).pipe(map((event): MessageEvent => ({ data: { type: "event", event } })))
        : this.streams.guest$(id).pipe(map((data): MessageEvent => ({ data })));
    return merge(events$, heartbeat());
  }
}
