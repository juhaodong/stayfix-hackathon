import { z } from "zod";

/** A free apartment the guest of a case could move to. */
export const RelocationOption = z.object({
  unitId: z.string(),
  code: z.string(),
  name: z.string(),
  address: z.string(),
  bedrooms: z.number().int(),
  maxGuests: z.number().int(),
  sameBuilding: z.boolean(),
  /** Open tickets on that apartment (e.g. a leak): shown so nobody moves a guest into a problem. */
  openIssues: z.number().int(),
});
export type RelocationOption = z.infer<typeof RelocationOption>;
