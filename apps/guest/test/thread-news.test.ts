// The guest's "New message" control decides by ids. Run: pnpm --filter @stayfix/guest test
import assert from "node:assert/strict";
import { test } from "node:test";
import { hasNews, type ThreadItem } from "../src/lib/thread-news.ts";

const own: ThreadItem = { id: "m1", kind: "own" };
const live: ThreadItem = { id: "live-1", kind: "live-reply" };
const stored: ThreadItem = { id: "m2", kind: "reply" };

test("a streamed reply's stored copy arriving before its id (stored-before-ref) is not news", () => {
  // The SSE copy lands while the live reply is still shown (data-agent-stored not yet in).
  assert.equal(hasNews([own, live], [own, live, stored]), false);
  // Then the id arrives and the live reply goes: nothing new either.
  assert.equal(hasNews([own, live, stored], [own, stored]), false);
});

test("the usual order (id first, then the copy replacing the live reply in one render) is not news", () => {
  assert.equal(hasNews([own, live], [own, stored]), false);
});

test("a reply starting, a colleague's message and a stored reply with nothing streaming are news", () => {
  assert.equal(hasNews([own], [own, live]), true);
  assert.equal(hasNews([own, stored], [own, stored, { id: "m3", kind: "message" }]), true);
  assert.equal(hasNews([own, stored], [own, stored, { id: "m4", kind: "reply" }]), true);
  // A colleague writing while a reply streams is still news.
  assert.equal(hasNews([own, live], [own, live, { id: "m5", kind: "message" }]), true);
});

test("the guest's own message and an unchanged thread are not news", () => {
  assert.equal(hasNews([stored], [stored, { id: "m6", kind: "own" }]), false);
  assert.equal(hasNews([own, stored], [own, stored]), false);
});
