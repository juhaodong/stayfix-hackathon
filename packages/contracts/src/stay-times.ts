import { z } from "zod";

/** A change to when a stay starts or ends that Fixie may make alone when the plan allows it. */
export const StayTimeChange = z.enum(["early_check_out", "late_check_out", "early_check_in"]);
export type StayTimeChange = z.infer<typeof StayTimeChange>;

/** A local date and time at the apartment ("2026-11-28", "11:00"). */
export const LocalSlot = z.object({ date: z.string(), time: z.string() });
export type LocalSlot = z.infer<typeof LocalSlot>;

/** What the plan allows for a stay's times, local to the apartment, as the concierge reads it. */
export interface StayTimesNow {
  checkIn: LocalSlot;
  checkOut: LocalSlot;
  /** The latest check-out on the departure day; null once the stay has ended. */
  latestCheckOut: string | null;
  /** The earliest check-in on the arrival day; null once the guest could have arrived. */
  earliestCheckIn: string | null;
  /** The date this apartment is next booked from, on or after the departure date; null when it is free after the stay. Never said to the guest. */
  bookedAgainOn: string | null;
  /** The changes Fixie may make alone, by the playbooks in force. */
  fixieMay: StayTimeChange[];
}

export type StayTimesResult =
  | { changed: true; caseId: string; checkIn: LocalSlot; checkOut: LocalSlot; guestMessage: string }
  | { changed: false; reason: string; guestMessage: string; latestCheckOut?: string | null; earliestCheckIn?: string | null; confirm?: true };
