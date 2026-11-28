/**
 * The facts API: what is true about a case and its jobs,
 * loaded once (`loadFacts`, `loadFactsOf`, `loadViewer`), and the pure predicates every read model
 * derives from (late, open work, the main job, who has it, the guest's words and waits, what a move
 * did, `workFactsOf`). Cases (A1), jobs (A2) and apartments (A3) read the same facts through this file.
 */
export * from "./facts/types.js";
export * from "./facts/load.js";
export * from "./facts/work.js";
export * from "./facts/guest.js";
export * from "./facts/moves.js";
