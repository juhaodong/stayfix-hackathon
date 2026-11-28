/**
 * A guest without hot water whose repair waits for a part: Fixie offers one place nearby to shower,
 * once per case. Which problems count, what is searched, the team notes that claim and release the
 * offer, and what the message to the guest asks for.
 */
export const HOT_WATER_ALTERNATIVE = {
  /** The problems that leave a guest without hot water. */
  playbookIds: ["no_hot_water", "no_heating"] as readonly string[],
  query: "public swimming pool with showers",
  /** The team note that claims the case's one offer; the second releases it when nothing could be offered. Matched by text. */
  claimNote: "Fixie is looking up a place nearby to shower while the part is on its way.",
  nothingNote: "Fixie looked for a place nearby to shower but had nothing to offer.",
  /** `arrivesOn`: the part's day as words ("Monday 30 November"), when known. */
  ask: (firstName: string, language: string, arrivesOn: string | null) =>
    `Write one message to ${firstName}, the guest, in ${language}. The hot-water repair waits for a part${arrivesOn ? ` that arrives on ${arrivesOn}` : ""}. Offer a place nearby to shower: name one or two places from the search results below, with their street and opening hours when the results give them. Say it is what the places publish, not a promise from us. Offer to ask the team about a hotel for tonight if they prefer; never say who pays. Two or three short sentences, no links, no web page names, no greeting line.`,
};
