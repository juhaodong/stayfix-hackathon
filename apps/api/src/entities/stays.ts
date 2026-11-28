import { defineEntity, p, type InferEntity } from "@mikro-orm/core";
import type { ChannelName, LifecycleState, OperationalData, PaymentState, Pricing, ReservationChargeKind, ReservationGuest } from "@stayfix/contracts";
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
  indexes: [{ name: "reservation_unit_check_in_index", properties: ["unit", "checkInAt"] }],
  properties: {
    /** The pack's `resourceId` (`rsv-…`). */
    id: p.string().primary(),
    /** The booking system's number, what people quote. */
    externalId: p.string().unique(),
    isCurrent: p.boolean().default(true),
    unit: () => p.manyToOne(UnitSchema),
    organisationId: p.string(),
    userResourceId: p.string().nullable(),
    sourcePms: p.string(),
    sourceConnectionId: p.string().nullable(),
    channelName: p.string().$type<ChannelName>(),
    channelId: p.integer().nullable(),
    channelReservationId: p.string().nullable(),
    listingName: p.string(),
    lifecycleState: p.string().$type<LifecycleState>(),
    paymentState: p.string().$type<PaymentState>(),
    reservationCreatedAt: p.datetime(),
    cancelledAt: p.datetime().nullable(),
    /** YYYY-MM-DD, local to the apartment. */
    arrivalDate: p.string(),
    departureDate: p.string(),
    /** HH:MM, local to the apartment. */
    checkInTime: p.string(),
    checkOutTime: p.string(),
    /** `arrivalDate` at `checkInTime` in the apartment's time zone. */
    checkInAt: p.datetime(),
    /** `departureDate` at `checkOutTime` in the apartment's time zone. */
    checkOutAt: p.datetime(),
    totalPrice: p.decimal("number").precision(10).scale(2).$type<number>(),
    totalPaid: p.decimal("number").precision(10).scale(2).$type<number>(),
    guest: p.json<ReservationGuest>(),
    pricing: p.json<Pricing>(),
    operationalData: p.json<OperationalData>(),
    cancellationPolicy: p.string().nullable(),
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
    /** The decision a refund came from: paying its job marks this charge paid. */
    decisionId: p.string().nullable(),
    at: p.datetime(),
  },
});
export type ReservationCharge = InferEntity<typeof ReservationChargeSchema>;
