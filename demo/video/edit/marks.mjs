import fs from "node:fs";
import path from "node:path";
import { WORK, within } from "../rec/lib.mjs";

const cache = new Map();
/** "story/guest#omw" → seconds into that screen's video. */
export function at(ref) {
  const [, take, screen, label] = ref.match(/^([a-z][a-z0-9-]*)\/([a-z][a-z0-9-]*)(#.+)$/) ?? [];
  if (!take) throw new Error(`not a mark: ${ref}`);
  if (!cache.has(take)) cache.set(take, JSON.parse(fs.readFileSync(within(path.join(WORK, "takes"), take, "marks.json"), "utf8")));
  const m = cache.get(take).find((x) => x.screen === screen && x.label === label);
  if (!m) throw new Error(`no mark ${ref}`);
  return m.t;
}
