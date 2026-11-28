import { describe, expect, it } from "vitest";

import { afterActivity, afterTime, ANSWER_GRACE_MS, COULD_NOT_ANSWER, FIXIE_TIMEOUT_MS, fixieLineText, THINKING, type FixieLine } from "./fixie-activity";

const note = (id: string, by: string, at: number, internal = true) => ({ id, internal, author: { id: by, name: by }, createdAt: new Date(at).toISOString() });
const T = Date.parse("2026-11-27T10:00:00Z");

describe("Fixie's line in a room", () => {
  it("is thinking from the api's word until the answer it names is in the thread", () => {
    const line = afterActivity(undefined, { state: "thinking", messageId: "m2" }, T);
    expect(line).toEqual({ state: "thinking", messageId: "m2", since: T });
    const asked = [note("m1", "lena", T - 60_000), note("m2", "lena", T - 100)];
    expect(fixieLineText(line, asked)).toBe(THINKING);
    // The api says the answer is stored, the thread does not show it yet: the line stays, nothing blinks.
    const answered = afterActivity(line, { state: "answered", messageId: "m2", answerId: "m3" }, T + 9_000);
    expect(answered).toEqual({ state: "answered", messageId: "m2", answerId: "m3", since: T + 9_000 });
    expect(fixieLineText(answered, asked)).toBe(THINKING);
    // The answer is in the thread: it replaces the line.
    expect(fixieLineText(answered, [...asked, note("m3", "fixie", T + 9_000)])).toBeNull();
    // A stored answer the thread never shows is let go.
    expect(afterTime(answered, T + 9_000 + ANSWER_GRACE_MS)).toBeUndefined();
  });

  it("stays while Fixie writes other team-only lines in the room: none of them is this answer", () => {
    const line = afterActivity(undefined, { state: "thinking", messageId: "m3" }, T);
    const thread = [note("m1", "lena", T - 9_000), note("m2", "fixie", T - 8_000), note("m3", "lena", T - 10)];
    expect(fixieLineText(line, thread)).toBe(THINKING);
    // A line about a job or about the stay, written by Fixie after the question.
    const other = [...thread, note("m4", "fixie", T + 500)];
    expect(fixieLineText(line, other)).toBe(THINKING);
    // Even once the api says "answered": the line waits for that message, not for any line by Fixie.
    const answered = afterActivity(line, { state: "answered", messageId: "m3", answerId: "m6" }, T + 9_000);
    expect(fixieLineText(answered, other)).toBe(THINKING);
    expect(fixieLineText(answered, [...other, note("m5", "jonas", T + 5_000), note("m6", "fixie", T + 9_000)])).toBeNull();
    // A line to the guest, or a colleague's note, is not the answer either.
    expect(fixieLineText(line, [...thread, note("m4", "fixie", T + 10, false)])).toBe(THINKING);
    expect(fixieLineText(line, [...thread, note("m4", "jonas", T + 10)])).toBe(THINKING);
  });

  it("with an older api that names no answer, any team-only line by Fixie after the question is taken for it", () => {
    const line = afterActivity(undefined, { state: "thinking", messageId: "m2" }, T);
    const answered = afterActivity(line, { state: "answered", messageId: "m2" }, T + 9_000);
    const asked = [note("m2", "lena", T - 10)];
    expect(fixieLineText(answered, asked)).toBe(THINKING);
    expect(fixieLineText(answered, [...asked, note("m3", "fixie", T + 9_000)])).toBeNull();
  });

  it("says Fixie could not answer when the api says so, or after 90 seconds without a word", () => {
    const thinking = afterActivity(undefined, { state: "thinking", messageId: "m2" }, T);
    const thread = [note("m2", "lena", T - 10)];
    const failed = afterActivity(thinking, { state: "failed", messageId: "m2" }, T + 3_000);
    expect(fixieLineText(failed, thread)).toBe(COULD_NOT_ANSWER);
    expect(afterTime(thinking, T + FIXIE_TIMEOUT_MS - 1)).toEqual(thinking);
    const late = afterTime(thinking, T + FIXIE_TIMEOUT_MS);
    expect(late).toEqual({ state: "failed", messageId: "m2", timedOut: true, since: T + FIXIE_TIMEOUT_MS });
    expect(fixieLineText(late, thread)).toBe(COULD_NOT_ANSWER);
    // It stays as time passes, and goes once the room moves on (asked again, or anyone wrote).
    expect(afterTime(failed, T + 600_000)).toEqual(failed);
    expect(fixieLineText(failed, [...thread, note("m3", "jonas", T + 4_000)])).toBeNull();
  });

  it("90 seconds of silence is not a failure when the answer is in the thread: only the word of it was missed", () => {
    const thinking = afterActivity(undefined, { state: "thinking", messageId: "m2" }, T);
    const late = afterTime(thinking, T + FIXIE_TIMEOUT_MS);
    // The stream dropped while Fixie answered: the thread, read again, has its team-only line.
    expect(fixieLineText(late, [note("m2", "lena", T - 10), note("m3", "fixie", T + 20_000)])).toBeNull();
    // A failure the api reported is a failure, whatever Fixie wrote before it.
    const failed = afterActivity(thinking, { state: "failed", messageId: "m2" }, T + 30_000);
    expect(fixieLineText(failed, [note("m2", "lena", T - 10), note("m3", "fixie", T + 20_000)])).toBe(COULD_NOT_ANSWER);
  });

  it("a new question replaces the line; an old question's word never replaces a new question's line", () => {
    const first = afterActivity(undefined, { state: "thinking", messageId: "m2" }, T) as FixieLine;
    const second = afterActivity(afterActivity(first, { state: "failed", messageId: "m2" }, T + 1), { state: "thinking", messageId: "m4" }, T + 2);
    expect(second).toEqual({ state: "thinking", messageId: "m4", since: T + 2 });
    expect(afterActivity(second, { state: "failed", messageId: "m2" }, T + 3)).toEqual(second);
    expect(afterActivity(second, { state: "answered", messageId: "m2", answerId: "m3" }, T + 3)).toEqual(second);
    // The first question's answer arrives while the second is being thought about: the line stays.
    expect(fixieLineText(second, [note("m2", "lena", T - 10), note("m4", "lena", T + 2), note("m5", "fixie", T + 3)])).toBe(THINKING);
  });

  it("shows nothing without a line", () => {
    expect(fixieLineText(undefined, [])).toBeNull();
    expect(afterTime(undefined, T)).toBeUndefined();
  });
});
