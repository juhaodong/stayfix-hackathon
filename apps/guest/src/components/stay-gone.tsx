import { useEffect } from "react";

import { leaveStay } from "@/lib/session";

/** The remembered stay is not there any more (a demo reset removed it): straight back to the start page. */
export function StayGone() {
  useEffect(() => leaveStay(true), []);
  return null;
}
