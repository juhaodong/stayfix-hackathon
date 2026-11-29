import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, Optional } from "@nestjs/common";
import type * as C from "@stayfix/contracts";
import { DEVICE_PERMISSION, FIXIE_MEMBER } from "@stayfix/contracts";

import { ReservationSchema } from "../entities/index.js";
import { CaseWorkflowService } from "./case-workflow.service.js";
import { ConversationsService } from "./conversations.service.js";
import { EventBus, makeEvent } from "./event-bus.js";
import { fixieRulesOfUnit, UNIT_PLACE } from "./places.js";
import { staysNow } from "./stays.js";

type Scope = { conversationId: string; reservationId: string };
export type DeviceResult = { done: boolean; guestMessage: string | null; reason?: string };

/** A state the device takes, as stored and said: "open", "off", "21". Null: not one it has. */
export function deviceState(kind: C.DeviceKind, state: string): string | null {
  const s = state.trim().toLowerCase();
  if (kind === "blinds") return s === "open" || s === "closed" ? s : null;
  if (kind === "lights") return s === "on" || s === "off" ? s : null;
  if (!/^\d{2}$/.test(s)) return null;
  const t = Number(s);
  return t >= 16 && t <= 26 ? String(t) : null;
}

/** The line under the device's card in the chat. */
export function deviceCaption(kind: C.DeviceKind, state: string): string {
  if (kind === "heating") return `Heating set to ${state} °C`;
  return `${kind === "blinds" ? "Blinds" : "Lights"} ${state}`;
}

/**
 * Fixie sets an apartment's smart device for its guest: only one the apartment has, only while the
 * guest stays, only when the apartment lets Fixie (else a colleague is asked). It is recorded as
 * `device.set` and shown in the guest's chat as a card; no device vendor stands behind it.
 */
@Injectable()
export class ApartmentDevicesService {
  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
    private readonly conversations: ConversationsService,
    @Optional() private readonly workflow?: CaseWorkflowService,
  ) {}

  async set(scope: Scope, input: { kind: C.DeviceKind; state: string }, actor: C.Actor, now = new Date()): Promise<DeviceResult> {
    const r = await this.em.fork().findOne(ReservationSchema, scope.reservationId, { populate: UNIT_PLACE });
    if (!r) return { done: false, guestMessage: null, reason: "No stay." };
    const rules = fixieRulesOfUnit(r.unit);
    const device = rules.devices.find((d) => d.kind === input.kind);
    if (!device) return { done: false, guestMessage: null, reason: "This apartment has no such device." };
    if (!staysNow(r, now)) return { done: false, guestMessage: null, reason: "Only while the guest stays." };
    const state = deviceState(input.kind, input.state);
    if (!state) return { done: false, guestMessage: null, reason: input.kind === "heating" ? "A temperature from 16 to 26 °C." : `Only ${input.kind === "blinds" ? '"open" or "closed"' : '"on" or "off"'}.` };
    if (!rules.permissions[DEVICE_PERMISSION[input.kind]].on) {
      const said = this.workflow ? (await this.workflow.callPerson(scope, { kind: "needs_answer", reason: `The guest asks to set the ${device.name} (${state}); Fixie may not do it in this apartment.` }, actor)).guestMessage : null;
      return { done: false, guestMessage: said, reason: "A colleague sets it in this apartment." };
    }
    await this.bus.run(async ({ emit }) => {
      emit(makeEvent("device.set", actor, { unitId: r.unit.id, reservationId: r.id, conversationId: scope.conversationId, deviceId: device.id, kind: device.kind, state }));
    });
    const caption = deviceCaption(device.kind, state);
    await this.conversations.post(
      scope.conversationId,
      { role: "agent", text: caption, audience: "everyone", author: FIXIE_MEMBER, ruleLine: true, ...(device.kind === "heating" ? { filledValues: [state] } : {}), parts: [{ type: "device", kind: device.kind, name: device.name, state }] },
      actor,
    );
    return { done: true, guestMessage: null };
  }
}
