/**
 * The in-process channel for what Fixie is doing with a team-only "@Fixie" in a room: a
 * transient signal (`FixieActivity` in `@stayfix/contracts`) that the staff stream passes on as the
 * SSE event `fixie`. It is not a domain event: nothing is stored, no reaction listens to it, and the
 * guest's stream (built on domain events only) never carries it.
 */
export const FIXIE_ACTIVITY = "fixie.activity";
