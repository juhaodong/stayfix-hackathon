/**
 * The demo's people, as in the design: full names everywhere, so the
 * console shows initials and sentences can use the first name. Everyone acts as `staff`.
 */
import type { Actor } from "@stayfix/contracts";

type Staff = Extract<Actor, { type: "staff" }>;

const staff = (id: string, name: string): Staff => ({ type: "staff", staffId: id, name });

export const CAST = {
  /** Guest communication (console). */
  lena: staff("lena", "Lena Meyer"),
  /** Operations lead (console). Does no field work. */
  jonas: staff("jonas", "Jonas Becker"),
  /** Maintenance Berlin. */
  tom: staff("tom", "Tom Weber"),
  hannes: staff("hannes", "Hannes Haas"),
  /** Cleaning Berlin. */
  marta: staff("marta", "Marta Kowalski"),
  /** Building services (Berlin). */
  erik: staff("erik", "Erik Lange"),
  /** Isar Homes Maintenance (Munich). */
  david: staff("david", "David Thaler"),
};
