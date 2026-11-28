import { describe, expect, it, vi } from "vitest";

import { backToMyText, clearDraft, draftView, readCompose, takeDraft, updateCompose, type Compose, translateBox, typedWords } from "./compose";

/** Fixie's draft never replaces what a person typed: the store and its rules. */
const box = (patch: Partial<Compose> = {}): Compose => ({ text: "", note: "", editing: false, outgoing: [], ...patch });
/** What the composer does each render: look where the draft goes, then remember what it says. */
function render(key: string, draft: string | undefined, draftFor: string | undefined, writing = false, guestSide = true) {
  const placed = draftView(readCompose(key), draft, draftFor, writing, guestSide);
  if (placed.remember) updateCompose(key, placed.remember);
  return placed.view;
}

describe("Fixie's draft and the words in the box", () => {
  it("an empty, untouched box shows the draft in its place, ready to send", () => {
    expect(draftView(box(), "Hi Priya.", "m1", false).view).toEqual({ text: "Hi Priya.", where: "box" });
  });

  it("a draft that arrives while the person has typed is only offered beside the box", () => {
    const key = "t-typed";
    updateCompose(key, { text: "Hi Priya, the technician has ", toTeam: false });
    expect(render(key, undefined, "m1", false)).toBeNull(); // Fixie is still writing
    expect(render(key, "Hi Priya, I'm Lena…", "m1")).toEqual({ text: "Hi Priya, I'm Lena…", where: "aside" });
    expect(readCompose(key).text).toBe("Hi Priya, the technician has ");
  });

  it("a draft that arrives while the cursor is in the empty box is offered beside it: the box is not swapped away", () => {
    const key = "t-focused";
    expect(render(key, "Hi Priya, I'm Lena…", "m1", true)).toEqual({ text: "Hi Priya, I'm Lena…", where: "aside" });
    // The cursor leaves with nothing typed: the draft stays beside the box, it does not jump in.
    expect(render(key, "Hi Priya, I'm Lena…", "m1", false)?.where).toBe("aside");
    expect(readCompose(key).text).toBe("");
  });

  it("a refreshed draft (the room got a message) while the person types is offered too; their words stay", () => {
    const key = "t-refresh";
    expect(render(key, "Draft for m1", "m1")?.where).toBe("box");
    updateCompose(key, takeDraft(readCompose(key))); // they clicked it and are editing
    updateCompose(key, { text: "Draft for m1, and my own words" });
    expect(render(key, "Draft for m2", "m2")).toEqual({ text: "Draft for m2", where: "aside" });
    expect(readCompose(key).text).toBe("Draft for m1, and my own words");
  });

  it("only \"Use this draft\" puts the draft's words in the box", () => {
    const key = "t-use";
    updateCompose(key, { text: "half a sentence" });
    render(key, "Fixie's words", "m1");
    expect(readCompose(key).text).toBe("half a sentence");
    updateCompose(key, takeDraft(readCompose(key)));
    expect(readCompose(key)).toMatchObject({ text: "Fixie's words", editing: true, draft: undefined, draftAside: false });
  });

  it("switching to another case and back keeps the words and the offer", () => {
    const key = "t-switch";
    updateCompose(key, { text: "Hi Priya, the technician has " });
    render(key, "Fixie's words", "m1");
    render("t-other-case", "Another draft", "x1");
    expect(readCompose(key).text).toBe("Hi Priya, the technician has ");
    expect(render(key, "Fixie's words", "m1")).toEqual({ text: "Fixie's words", where: "aside" });
  });

  it("the team's side never shows or remembers a draft, and the note is its own", () => {
    const key = "t-note";
    updateCompose(key, { note: "for the team", toTeam: true });
    // What the composer does on "Team only": the draft is not looked at.
    expect(render(key, "Fixie's words", "m1", false, false)).toBeNull();
    expect(readCompose(key)).toMatchObject({ note: "for the team", text: "" });
    expect(readCompose(key).draft).toBeUndefined();
    // Back on the guest's side, the guest's box is empty and untouched: the draft shows there, the note stays.
    expect(render(key, "Fixie's words", "m1")).toEqual({ text: "Fixie's words", where: "box" });
    expect(readCompose(key).note).toBe("for the team");
  });

  it("a draft taken is not offered again for the same state of the room; the next state's is", () => {
    const key = "t-taken";
    render(key, "Fixie's words", "m1");
    updateCompose(key, takeDraft(readCompose(key), "m1"));
    updateCompose(key, { text: "Fixie's words, edited by me" });
    // The room passes the same draft again on every render: nothing comes back above the box.
    expect(render(key, "Fixie's words", "m1")).toBeNull();
    expect(render(key, "Fixie's words", "m1")).toBeNull();
    expect(readCompose(key).text).toBe("Fixie's words, edited by me");
    // A new guest message, a new draft: offered beside the box, the edits stay.
    expect(render(key, "A newer draft", "m2")).toEqual({ text: "A newer draft", where: "aside" });
    expect(readCompose(key).text).toBe("Fixie's words, edited by me");
  });

  it("a draft taken from beside the box is not offered again either", () => {
    const key = "t-taken-aside";
    updateCompose(key, { text: "my words" });
    expect(render(key, "Fixie's words", "m1")?.where).toBe("aside");
    updateCompose(key, takeDraft(readCompose(key), "m1"));
    expect(render(key, "Fixie's words", "m1")).toBeNull();
  });

  it("Clear keeps this state's draft away", () => {
    const key = "t-clear";
    updateCompose(key, { text: "abc" });
    render(key, "Fixie's words", "m1");
    updateCompose(key, clearDraft(readCompose(key), "m1"));
    expect(readCompose(key).text).toBe("");
    expect(render(key, "Fixie's words", "m1")).toBeNull();
  });

  it("\"Back to my text\" brings back exactly what \"Use this draft\" replaced", () => {
    const key = "t-back";
    const mine = "Hi Priya,\n\nthe technician has  two  spaces ";
    updateCompose(key, { text: mine });
    render(key, "Fixie's words", "m1");
    updateCompose(key, takeDraft(readCompose(key), "m1"));
    expect(readCompose(key)).toMatchObject({ text: "Fixie's words", before: mine });
    updateCompose(key, backToMyText(readCompose(key)));
    expect(readCompose(key)).toMatchObject({ text: mine, before: undefined });
    // An empty box replaced has nothing to go back to.
    render("t-back-empty", "Draft", "x1");
    updateCompose("t-back-empty", takeDraft(readCompose("t-back-empty"), "x1"));
    expect(readCompose("t-back-empty").before).toBeUndefined();
  });
});

describe("Translate to …", () => {
  const base = { text: "", note: "", editing: false, outgoing: [] } as Compose;
  it("puts the translation in the box, keeps the words and their language; back returns the first words", () => {
    const mine = { ...base, text: "I'll be there in 10 minutes." };
    const t = { ...mine, ...translateBox(mine, { text: "Ich bin in 10 Minuten da.", lang: "de" }) };
    expect(t).toMatchObject({ text: "Ich bin in 10 Minuten da.", before: "I'll be there in 10 minutes.", english: { text: "I'll be there in 10 minutes.", lang: "de" } });
    // An edit of the translation keeps both: what they wrote is still its English, "Back to my text" still returns it.
    const edited = { ...t, text: "Ich bin in 10 Minuten bei Ihnen." };
    expect({ ...edited, ...backToMyText(edited) }).toMatchObject({ text: "I'll be there in 10 minutes.", before: undefined, english: undefined });
  });

  it("clearing the box forgets the translation", () => {
    const t = { ...base, text: "Ich bin da.", before: "I'm here.", english: { text: "I'm here.", lang: "de" } };
    expect(clearDraft(t)).toMatchObject({ text: "", before: undefined, english: undefined });
  });
});

describe("a translation and the box that holds it", () => {
  const base = { text: "", note: "", editing: false, outgoing: [] } as Compose;
  const translated = (): Compose => {
    const mine = { ...base, text: "I'll be there in 10 minutes." };
    return { ...mine, ...translateBox(mine, { text: "Ich bin in 10 Minuten da.", lang: "de" }) };
  };

  it("\"Use this draft\" on a draft beside a translation: the draft's own words, no old English, back returns the first words", () => {
    const t = { ...translated(), draft: "Hallo Anna, ich bin gleich da.", draftFor: "m1", draftAside: true };
    const taken = { ...t, ...takeDraft(t, "m1") };
    expect(taken).toMatchObject({ text: "Hallo Anna, ich bin gleich da.", english: undefined, before: "I'll be there in 10 minutes." });
    expect({ ...taken, ...backToMyText(taken) }).toMatchObject({ text: "I'll be there in 10 minutes.", before: undefined, english: undefined });
  });

  it("emptying the box by hand forgets the translation and the words to go back to; the next reply is new", () => {
    const t = translated();
    const emptied = { ...t, ...typedWords(t, "") };
    expect(emptied).toMatchObject({ text: "", before: undefined, english: undefined });
    const next = { ...emptied, ...typedWords(emptied, "Ich komme sofort.") };
    expect(next.english).toBeUndefined();
    expect(next.before).toBeUndefined();
  });

  it("writing over a whole translation at once (select all, then type or paste) is a new reply: no old English", () => {
    const t = translated();
    expect(typedWords(t, "D")).toMatchObject({ text: "D", before: undefined, english: undefined });
    expect(typedWords(t, "Danke, bis gleich.")).toMatchObject({ before: undefined, english: undefined });
    // A word changed in the middle, words added at the end, the first word deleted: edits, the English stays.
    for (const edit of ["Ich bin in 15 Minuten da.", "Ich bin in 10 Minuten da. Danke!", "bin in 10 Minuten da."]) expect({ ...t, ...typedWords(t, edit) }.english, edit).toEqual({ text: "I'll be there in 10 minutes.", lang: "de" });
  });

  it("editing a translation keeps its English and the way back; typing after a draft taken in ends the way back", () => {
    const t = translated();
    expect({ ...t, ...typedWords(t, "Ich bin in 10 Minuten bei Ihnen.") }).toMatchObject({ before: "I'll be there in 10 minutes.", english: { text: "I'll be there in 10 minutes.", lang: "de" } });
    const drafted = { ...base, text: "Fixie's words", before: "my words" };
    expect(typedWords(drafted, "Fixie's words, edited").before).toBeUndefined();
  });

  it("after a reload, the draft already in the box is not offered beside it again", () => {
    const reloaded = { ...base, text: "Hallo Anna, ich bin gleich da.", editing: true, before: "I'll be there in 10 minutes." };
    expect(draftView(reloaded, "Hallo Anna, ich bin gleich da.", "m1", false).view).toBeNull();
    expect(draftView(reloaded, "Hallo Anna, ich komme sofort.", "m2", false).view).toEqual({ text: "Hallo Anna, ich komme sofort.", where: "aside" });
  });

  it("after a reload the box still holds the translation's state", async () => {
    const data = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
    try {
      const first = await import("./compose");
      first.updateCompose("t-reload", { ...translated(), toTeam: false });
      vi.resetModules();
      const second = await import("./compose");
      expect(second.readCompose("t-reload")).toMatchObject({ text: "Ich bin in 10 Minuten da.", before: "I'll be there in 10 minutes.", english: { text: "I'll be there in 10 minutes.", lang: "de" } });
      // Cleared: nothing is kept.
      second.updateCompose("t-reload", second.clearDraft(second.readCompose("t-reload")));
      expect(data.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
