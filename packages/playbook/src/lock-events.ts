import type { TeamKind } from "@stayfix/contracts";

/** A job the platform opens on its own when a lock reports a problem, deduplicated by `step` per lock. */
export type LockJob = { step: string; title: string; description: string; team: TeamKind; priority: "p1" | "p2" | "p3"; dueBeforeNextArrivalMinutes: number; slaMinutes: number };

/** What the guest's first unlock says: one short welcome, with the Wi-Fi's name and where its password is. */
export type WelcomeFacts = { firstName: string; wifiName: string | null; checkOutTime: string | null };

/**
 * What the platform does when a smart lock reports something (`POST /devices/events`): the
 * thresholds, the jobs it opens and the words it says. The reactions read this; nothing here talks
 * to a model.
 */
export const LOCK_EVENTS = {
  /** Codes that failed on one lock within the window: Fixie asks the guest if they need help, and the case follows `playbookId`. */
  failedCodes: {
    count: 3,
    withinMinutes: 5,
    playbookId: "locked_out",
    summary: "The door code failed several times in a row",
    ask: (firstName: string) => `Hi ${firstName}, it looks like the code isn't opening the door. Do you need help getting in?`,
  },
  /** Problems the guest's first unlock settles: their open case is resolved when the stay checks in. */
  resolvedByCheckIn: ["locked_out"] as readonly string[],
  welcome: (f: WelcomeFacts): string =>
    [
      `Welcome in, ${f.firstName}!${f.wifiName ? ` Wi-Fi: “${f.wifiName}”, the password is under “See how to get in”.` : ""}`,
      `${f.checkOutTime ? `Check-out is until ${f.checkOutTime}. ` : ""}Write to me here if anything isn't right.`,
    ].join("\n"),
  /** StayFix's notice to the guest when their first unlock checks them in, before Fixie's welcome. */
  checkedInLine: "Your code opened the door, so you're checked in.",
  /** The team's line in the room when the stay checks in. */
  checkedInNote: (firstName: string, at: string) => `${firstName} checked in at ${at}: their code opened the door.`,
  /** A battery at or below this level opens the battery job. */
  batteryLowAt: 20,
  batteryJob: {
    step: "lock_battery",
    title: "Replace the lock's battery",
    description: "The lock reports a low battery. Replace it before the next guests arrive, so their code still opens the door.",
    team: "property_management",
    priority: "p2",
    dueBeforeNextArrivalMinutes: 120,
    slaMinutes: 24 * 60,
  } satisfies LockJob,
  offlineJob: {
    step: "lock_offline",
    title: "Check the offline lock",
    description: "The lock stopped reporting. Check its power and connection; until it is back, a code changed since may not reach it.",
    team: "property_management",
    priority: "p1",
    dueBeforeNextArrivalMinutes: 120,
    slaMinutes: 4 * 60,
  } satisfies LockJob,
  /** The team's warning in the room of the stay that depends on an offline lock. */
  offlineNote: (lockName: string) => `${lockName} is offline. The guest's code may not open it: if they write that they can't get in, a colleague lets them in.`,
};
