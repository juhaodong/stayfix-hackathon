import { defineEntity, p, type InferEntity } from "@mikro-orm/core";
import type { BookingChannel, Reservation as ReservationDto, ReservationChargeKind } from "@stayfix/contracts";
import { UnitSchema } from "./places.js";

/** Stays: who runs an apartment, who owns it, who stays in it. */

/** Who runs apartments day to day: Arbio (first party) or a partner Verwalter (third party). */
export const ManagerSchema = defineEntity({
  name: "Manager",
  properties: {
    id: p.string().primary(),
    name: p.string(),
    kind: p.string().$type<"first_party" | "third_party">(),
    /** A refund above this goes out only with a lead's OK. */
    refundLimitEur: p.integer().default(100),
    /** The number guests call when an urgent problem is open. */
    onDutyPhone: p.string().nullable(),
  },
});
export type Manager = InferEntity<typeof ManagerSchema>;

/** The apartment's owner (Eigentümer); Arbio manages it for them. */
export const OwnerSchema = defineEntity({
  name: "Owner",
  properties: {
    id: p.string().primary(),
    name: p.string(),
    email: p.string(),
    language: p.string(),
    approvalLimitEur: p.integer(),
    // Terms of the management contract that documents quote (console v2).
    emergencyRule: p.text().nullable(),
    /** YYYY-MM-DD */
    contractEndsOn: p.string().nullable(),
    whoPays: p.text().nullable(),
    insurer: p.string().nullable(),
    policyNumber: p.string().nullable(),
  },
});
export type Owner = InferEntity<typeof OwnerSchema>;

export const ReservationSchema = defineEntity({
  name: "Reservation",
  properties: {
    id: p.string().primary(),
    code: p.string().unique(),
    unit: () => p.manyToOne(UnitSchema),
    guest: p.json<ReservationDto["guest"]>(),
    checkIn: p.datetime(),
    checkOut: p.datetime(),
    guests: p.integer(),
    channel: p.string().$type<BookingChannel>(),
    status: p.string().$type<ReservationDto["status"]>(),
    purpose: p.string().$type<ReservationDto["purpose"]>(),
  },
});
export type Reservation = InferEntity<typeof ReservationSchema>;

/** What a stay costs and gives back: the stay, extras, refunds. Seeded; a sent refund adds one, paying it marks it paid. */
export const ReservationChargeSchema = defineEntity({
  name: "ReservationCharge",
  properties: {
    id: p.string().primary(),
    reservation: () => p.manyToOne(ReservationSchema),
    kind: p.string().$type<ReservationChargeKind>(),
    title: p.string(),
    amountCents: p.integer(),
    status: p.string().$type<"pending" | "paid" | "cancelled">(),
    /** The paper a refund came from: paying its job marks this charge paid. */
    documentId: p.string().nullable(),
    at: p.datetime(),
  },
});
export type ReservationCharge = InferEntity<typeof ReservationChargeSchema>;
