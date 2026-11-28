/**
 * The people the demo's work is written as: people of the pack (`data/people.json`) by their ids, as the
 * console signs them in. Everyone acts as `staff`.
 */
import type { Actor } from "@stayfix/contracts";

type Person = Extract<Actor, { type: "staff" }>;

const staff = (id: string, name: string): Person => ({ type: "staff", staffId: id, name });

export const CAST = {
  /** Guest Communication, early shift on the weekend. */
  lena: staff("80204b2637f39f058f9823c3", "Lena Hartmann"),
  /** Guest Communication, late shift. */
  tomas: staff("ce9f5895823b3860b75d7bc8", "Tomás Ribeiro"),
  /** Property Manager Berlin, leads Property Management Berlin. */
  jonas: staff("8f743b3dd2a2a18bd68c8663", "Jonas Albrecht"),
  /** Field Ops Berlin, on call this weekend. */
  sophie: staff("ee1603d1d91df0af67ac0065", "Sophie Wendt"),
  /** Property Manager Vienna, on call this weekend. */
  katharina: staff("0f4b0b0bd3d1d4ea1f71edbf", "Katharina Gruber"),
  /** Guest Experience. */
  priya: staff("326e4d325e96b1ed479694dd", "Priya Menon"),
  /** Cleaner, CleanCrew Berlin. */
  olena: staff("85ff793cc76fd28735c18e50", "Olena Shevchenko"),
  /** Heating and plumbing, Berlin (an external company). */
  kowalczyk: staff("b70fe5232d0d2703da973a5d", "Haustechnik Kowalczyk"),
  /** Plumbing, heating and appliances, Vienna (an external company). */
  wagner: staff("7e44e81f4cea178f780ffa7e", "Installateur Wagner"),
};
