import { Module } from "@nestjs/common";
import { DispatcherReaction } from "./dispatcher.reaction.js";
import { FollowUpTimesReaction } from "./follow-up-times.reaction.js";
import { GuestStatusReaction } from "./guest-status.reaction.js";
import { HandBackReaction } from "./hand-back.reaction.js";
import { HandoverReaction } from "./handover.reaction.js";
import { JobRoomLinesReaction } from "./job-room-lines.reaction.js";
import { SubJobsReaction } from "./sub-jobs.reaction.js";
import { VisitReaction } from "./visit.reaction.js";
import { ReadModule } from "../read/read.module.js";
import { AgentsModule } from "../agents/agents.module.js";
import { HotWaterAlternativeReaction } from "./hot-water-alternative.reaction.js";
import { LockEventsReaction } from "./lock-events.reaction.js";

/** Listeners that turn domain events into follow-up commands. Each must not trigger itself. */
@Module({ imports: [ReadModule, AgentsModule], providers: [GuestStatusReaction, DispatcherReaction, FollowUpTimesReaction, HandoverReaction, HandBackReaction, JobRoomLinesReaction, HotWaterAlternativeReaction, VisitReaction, SubJobsReaction, LockEventsReaction] })
export class ReactionsModule {}
