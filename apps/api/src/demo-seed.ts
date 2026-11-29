/**
 * Adds the demo's background work after seed.ts, outside the api (same services, same listeners).
 *   pnpm db:seed
 */
import "./start-clock.js";
import { MikroORM } from "@mikro-orm/postgresql";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { CaseWorkflowService } from "./domain/case-workflow.service.js";
import { CasesService } from "./domain/cases.service.js";
import { ConversationsService } from "./domain/conversations.service.js";
import { EventBus } from "./domain/event-bus.js";
import { OwnersService } from "./domain/owners.service.js";
import { TicketsService } from "./domain/tickets.service.js";
import { PlaybookLearner } from "./learning/learner.js";
import config from "./mikro-orm.config.js";
import { seedDemo } from "./seed/demo.js";
import { markSeeded } from "./seed/seed-state.js";
import { wireDemoListeners } from "./seed/listeners.js";

const orm = await MikroORM.init(config);
const emitter = new EventEmitter2();
const bus = new EventBus(emitter, orm.em);
const conversations = new ConversationsService(orm.em, bus);
const cases = new CasesService(orm.em, bus);
const tickets = new TicketsService(orm.em, bus, cases);
const workflow = new CaseWorkflowService(orm.em, bus, cases, tickets, conversations);
const owners = new OwnersService(orm.em, bus, tickets);

// The same listeners the api runs during POST /demo/reset, so both seeds end in the same state.
const settle = wireDemoListeners({ orm, emitter, conversations, tickets, workflow, cases, bus });

await seedDemo({ orm, conversations, cases, tickets, workflow, owners, settle });
await settle();
// What the api does on DEMO_RESET: look for patterns in the seeded history (rules only).
await new PlaybookLearner(orm.em, bus).learn(new Date(), { model: false });
// Last: the whole seed is in (the production entrypoint seeds again until this row exists).
await markSeeded(orm.em);
console.log("demo work seeded");
await orm.close();
