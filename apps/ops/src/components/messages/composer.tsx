import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@stayfix/ui/core/components/ui/dropdown-menu";
import { IntentRegion } from "@stayfix/ui/compound/intent";
import { cn } from "@stayfix/ui/lib/utils";
import { ChevronDownIcon, ChevronUpIcon, LockIcon } from "@stayfix/ui/compound/icon";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { FixieAvatar } from "@/components/fixie/fixie-avatar";
import { buttonClass } from "@/components/shell/buttons";
import { TEAM_ONLY_SURFACE } from "@/components/shell/status";
import { PrimaryButton, QuietButton } from "@/components/shell/buttons";
import { backToMyText, clearDraft, draftView, readCompose, takeDraft, translateBox, typedWords, updateCompose, useCompose, type Compose } from "@/lib/compose";

/**
 * The box at the bottom of a chat. What is typed lives in the compose store under `storeKey`, so
 * a live update or a tab switch never loses it.
 * One box: a solid 1px border with the panels' radius, white inside. The words on top (no
 * border of their own, two lines at least, growing to about 240px); inside the box at the bottom one
 * bar: the audience at the left as a small outlined button ("To Anna" / "Team only" / "Only you"),
 * the filled button at the right, and between them what else acts on the words (whom a team note can
 * call in, Clear, "Translate to German"). What stands above the box (Fixie writing, "Fixie has a
 * draft", "Back to my text") and under it ("In English: …", a translation that failed) shares the
 * column's left edge and width with the box and the thread. Focus shows as the box's darker border.
 * - `write`: to the guest or a team-only note (the audience menu; `defaultTeam` picks the start; a
 *   team note has the lock and a very light grey in the box, as team notes in the thread have the lock).
 *   With a `draft`, Fixie's reply is shown ready to send until the person edits it: in the same
 *   outlined field, Fixie's mark at its left edge, the words in the text colour; clicking it edits.
 *   That happens only when the draft finds the box empty and untouched: a draft that arrives or is
 *   refreshed while the person writes, edits or has the cursor in the box is offered on one quiet
 *   line above the box ("Fixie has a draft"), and only "Use this draft" puts it in ( *   `draftView`): what a person typed is never replaced, and the box is never swapped out from
 *   under their cursor.
 *   Each audience keeps its own words (`text` for the guest, `note` for the team, lib/compose.ts):
 *   the field shows, sends and clears only the words of the audience shown, and switching audience
 *   never moves, copies or clears either, so a team note can never become a guest message. Fixie's
 *   draft is the guest side's: it shows while the guest's words are empty and not being edited.
 *   `team` (no guest) has one box, `note`; `ask` one box, `text`. The first words typed fix the
 *   audience on screen (`toTeam`), so the room's default changing meanwhile never moves them.
 *   `writing` says Fixie is still writing one (no draft to send, the person can type their own);
 * - `team`: a case without a guest, team-only notes with the people to mention;
 * - `ask`: a question for Fixie (`onStop` while it answers).
 */
export type ComposerMode = "write" | "team" | "ask";

export function Composer({
  storeKey,
  mode,
  name,
  draft,
  draftFor,
  writing = false,
  defaultTeam = false,
  inRoom = true,
  mentions = [],
  glossOf,
  translateTo,
  onTranslate,
  streaming,
  onStop,
  onSend,
  quietSend = false,
}: {
  /** Another filled button is the panel's main action (a pinned decision): Send is outlined. */
  quietSend?: boolean;
  storeKey: string;
  mode: ComposerMode;
  /** The guest's first name; null without a guest. */
  name: string | null;
  draft?: string;
  /** The state of the room the draft was written for (its newest message). */
  draftFor?: string;
  /** Fixie is writing the draft for the room as it is now. */
  writing?: boolean;
  defaultTeam?: boolean;
  inRoom?: boolean;
  mentions?: string[];
  /** What one of Fixie's drafts says in English, by its exact text; none for anything else. */
  glossOf?: (text: string | undefined) => string | undefined;
  /** The guest's language by name ("German") when a reply to them can be translated into it. */
  translateTo?: string;
  /** Translates the person's words into the guest's language; rejects when it cannot. */
  onTranslate?: (text: string) => Promise<{ text: string; lang: string }>;
  streaming?: boolean;
  onStop?: () => void;
  /** `english`: the box holds a translation of the person's words: what they wrote, sent beside it. */
  onSend: (text: string, internal: boolean, english?: { text: string; lang: string }) => void;
}) {
  const c = useCompose(storeKey);
  const set = (patch: Parameters<typeof updateCompose>[1]) => updateCompose(storeKey, patch);
  const input = useRef<HTMLTextAreaElement>(null);
  // The draft's field height when it was clicked: the textarea starts at least that tall, so the
  // field does not shrink under the pointer (the draft's words wrap beside Fixie's mark, a little
  // narrower). Only while there is text; a cleared or sent box goes back to its own height.
  const draftBox = useRef<HTMLButtonElement>(null);
  const draftHeight = useRef<number | undefined>(undefined);
  const id = useId();

  // the group has two audiences, everyone in it and "Only you" (a private question to Fixie).
  // `toTeam` is the stored choice's old name: true means "Only you". A room without a guest starts on everyone.
  const toTeam = (mode === "write" && (c.toTeam ?? defaultTeam)) || (mode === "team" && (c.toTeam ?? false));
  /** The cursor is in the box: a draft arriving now must not take the box away. */
  const [focused, setFocused] = useState(false);
  /** The audience menu ("To Anna ▾"). */
  const [menuOpen, setMenuOpen] = useState(false);
  /** "Fixie has a draft" opened to read. */
  const [asideOpen, setAsideOpen] = useState(false);
  // A draft on screen is not swapped for a newer one while the room stays as it is: the first one
  // shown stays until it is used. Once the room moved on (a new message), it was written for a state
  // that is gone and is dropped; what the person typed or took into the box is never touched.
  // Where it shows (in the empty box, or beside a box that is being written in): `draftView`.
  const guestSide = mode === "write" && !toTeam;
  const placed = draftView(c, draft, draftFor, focused, guestSide);
  const shownDraft = placed.view?.text;
  // The words of the audience shown: the team's (`note`) on "Team only" and in a room without a
  // guest, the guest's or the question for Fixie (`text`) otherwise.
  const slot: "text" | "note" = mode !== "ask" && toTeam ? "note" : "text";
  const value = c[slot];
  // The first words typed fix the audience on screen: from then on only the person changes it (the
  // room's default may flip while they type, when the guest asks for a person or they are assigned).
  const fix = (): Partial<Compose> => (mode !== "ask" && c.toTeam === undefined ? { toTeam } : {});
  const words = (v: string): Partial<Compose> => ({ ...(slot === "note" ? { note: v } : { text: v }), ...fix() });
  const showDraft = placed.view?.where === "box";
  const showAside = placed.view?.where === "aside";
  // The English of exactly the words shown: under the box while it holds a draft untouched
  // (shown in it, or taken in with "Use this draft"); with the draft beside the box, there. The
  // person's own words, or a draft they edited, have none.
  // A translation of their words (edited or not) shows what they wrote; a draft untouched, its English.
  const boxGloss = guestSide ? (c.english && !showDraft ? c.english.text : glossOf?.(showDraft ? shownDraft : c.text)) : undefined;
  const asideGloss = guestSide && glossOf ? glossOf(shownDraft) : undefined;
  // "Translate to German": in the box's bar while it holds the person's own words to the guest
  // (not a draft or a translation already: those have their English). Only on their click.
  const [translating, setTranslating] = useState(false);
  const [translateFailed, setTranslateFailed] = useState<string | null>(null);
  // Not while the box holds a translation (edited or not): "Back to my text" returns the words.
  const ownWords = guestSide && !showDraft && !!c.text.trim() && !c.english && !glossOf?.(c.text);
  const canTranslate = !!translateTo && !!onTranslate && ownWords;
  const translate = async () => {
    if (!onTranslate || translating) return;
    const words = c.text;
    setTranslating(true);
    setTranslateFailed(null);
    try {
      const out = await onTranslate(words);
      // Only if the box still holds the words that were translated.
      if (readCompose(storeKey).text === words) set((x) => translateBox(x, out));
    } catch {
      setTranslateFailed(words);
    } finally {
      setTranslating(false);
    }
  };
  const showWriting = guestSide && !c.editing && !c.text && !placed.view && writing;
  const remember = placed.remember ? JSON.stringify(placed.remember) : null;
  useEffect(() => {
    if (remember) updateCompose(storeKey, JSON.parse(remember) as Partial<Compose>);
  }, [remember, storeKey]);
  useEffect(() => {
    if (!showAside) setAsideOpen(false);
  }, [showAside]);

  const send = () => {
    const t = (showDraft ? shownDraft! : value).trim();
    if (!t || streaming) return;
    onSend(t, toTeam, slot === "text" && !showDraft ? c.english : undefined);
    draftHeight.current = undefined;
    // Only what was sent is cleared: the other audience's words stay.
    set((x) => (slot === "note" ? { note: "" } : { text: "", editing: false, draft: undefined, draftAside: false, draftDone: x.draftFor ?? draftFor, before: undefined, english: undefined }));
  };
  // Editing Fixie's draft: the cursor goes to the end, so new words follow the draft.
  const caretToEnd = useRef(false);
  const edit = () => {
    caretToEnd.current = true;
    draftHeight.current = draftBox.current?.offsetHeight;
    set((x) => ({ ...takeDraft({ ...x, draft: shownDraft }, x.draftFor ?? draftFor), ...fix() }));
  };
  // "Use this draft": only on that click do the draft's words replace what is in the box.
  const applyDraft = () => {
    setAsideOpen(false);
    caretToEnd.current = true;
    set((x) => ({ ...takeDraft({ ...x, draft: shownDraft }, x.draftFor ?? draftFor), ...fix() }));
  };
  // Once the box shows the draft: focus it with the cursor after the last word.
  useLayoutEffect(() => {
    const el = input.current;
    if (!caretToEnd.current || !el) return;
    caretToEnd.current = false;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  });
  // Start from nothing. Fixie's draft stays away while the box is open; leaving the room with the
  // box still empty brings it back next time.
  useEffect(
    () => () => {
      if (!readCompose(storeKey).text) updateCompose(storeKey, { editing: false });
    },
    [storeKey],
  );
  const clear = () => {
    draftHeight.current = undefined;
    // The guest's box stays empty: this draft does not come back (`draftDone`); a newer one, after a new
    // message, is offered beside the box. The note box just empties.
    set((x) => (slot === "note" ? { note: "" } : clearDraft(x, x.draftFor ?? draftFor)));
    requestAnimationFrame(() => input.current?.focus());
  };
  // The field's name, short: who reads it. No hints (DESIGN.md).
  const placeholder = mode === "ask" || toTeam ? "Ask Fixie" : name ? "Write to everyone" : "Write to the team";

  const audience =
    mode !== "ask" ? (
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          render={
            <button type="button" className={cn(buttonClass("outlined", "sm"), "gap-1 pr-2", toTeam ? "pl-2" : "pl-3")} />
          }
        >
          {toTeam && <LockIcon />}
          {/* Transparent by default: everyone in the group reads it, the guest too. "Only you"
              is a question to Fixie that nobody else reads. */}
          {toTeam ? "Only you" : "Everyone"}
          <ChevronDownIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-44">
          <DropdownMenuRadioGroup
            value={toTeam ? "team" : "guest"}
            onValueChange={(v) => {
              set({ toTeam: v === "team" });
              // The choice is made: the menu closes, whatever the item's own setting.
              setMenuOpen(false);
            }}
          >
            <DropdownMenuRadioItem value="guest" className="text-base" onClick={() => setMenuOpen(false)}>
              {name ? `Everyone, ${name} too` : "Everyone in the group"}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="team" className="text-base" onClick={() => setMenuOpen(false)}>
              Only you, with Fixie
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    ) : (
      // The private chat with Fixie (Ask Fixie): who reads it, said the same way (lock, words).
      <span className="flex h-9 shrink-0 items-center gap-1 pr-2 text-sm text-muted-foreground">
        <LockIcon />
        Only you
      </span>
    );

  return (
    <form
      className="@container w-full shrink-0 px-10 pt-2 pb-8 max-md:px-4 max-md:pb-4 [@media(max-height:820px)]:pb-6"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <IntentRegion className="flex flex-col gap-2">
        {showWriting && (
          <span role="status" className="flex min-h-9 items-center gap-2 text-base text-muted-foreground">
            <FixieAvatar className="size-6" />
            Fixie is writing a reply…
          </span>
        )}
        {/* Fixie's draft beside a box being written in: one small button above the box; opened,
            the draft to read and "Use this draft", the only way its words get into the box. */}
        {showAside && (
          <div className="flex flex-col gap-3">
            <button
              type="button"
              aria-expanded={asideOpen}
              aria-controls={`${id}-aside`}
              onClick={() => setAsideOpen((o) => !o)}
              className={cn(buttonClass("outlined", "sm"), "gap-2 self-start pr-2 pl-2")}
            >
              <FixieAvatar className="size-5" />
              Fixie has a draft
              {asideOpen ? <ChevronUpIcon /> : <ChevronDownIcon />}
            </button>
            {asideOpen && (
              <div id={`${id}-aside`} className="flex flex-col gap-3">
                {/* The draft and its English scroll together: opened, the block is no taller than the draft alone was. */}
                <div className="flex max-h-40 flex-col gap-2 overflow-y-auto">
                  <p className="text-base whitespace-pre-wrap text-foreground">{shownDraft}</p>
                  {asideGloss && <p className="text-sm whitespace-pre-wrap text-muted-foreground">{`In English: ${asideGloss}`}</p>}
                </div>
                <QuietButton size="sm" className="self-start" onClick={applyDraft}>
                  Use this draft
                </QuietButton>
              </div>
            )}
          </div>
        )}
        {/* "Back to my text": the words "Use this draft" replaced, until the person types again or sends.
            Where "Fixie has a draft" stood: the way back from the same place. */}
        {slot === "text" && c.before !== undefined && (
          <QuietButton size="sm" className="self-start" onClick={() => set(backToMyText)}>
            Back to my text
          </QuietButton>
        )}
        {/* The box: the words, and under them its bar. A team note has the lock and a very light grey,
            never a dashed line. On a short window the words grow less, so the thread keeps its room. */}
        <div
          data-composer-box=""
          className={cn(
            "flex flex-col rounded-2xl border border-foreground/20 transition-colors focus-within:border-foreground/60 motion-reduce:transition-none",
            toTeam ? TEAM_ONLY_SURFACE : "bg-background",
          )}
        >
          {showDraft ? (
            // Fixie's draft, not sent yet: in the box where the typed text stands, Fixie's mark at its
            // left edge, the words in the text colour (what the guest will read). The words
            // themselves start editing. Named for what it does; the draft is its description. A click
            // that ends a selection does not start editing.
            <button
              ref={draftBox}
              type="button"
              aria-label="Edit Fixie's draft"
              aria-describedby={`${id}-draft`}
              onClick={() => {
                if (window.getSelection()?.toString()) return;
                edit();
              }}
              className="flex max-h-60 min-h-16 min-w-0 [@media(max-height:820px)]:max-h-40 cursor-text items-start gap-3 overflow-y-auto rounded-t-2xl px-4 pt-3 pb-1 text-left text-base text-foreground select-text outline-none"
            >
              <FixieAvatar className="size-6" />
              <span id={`${id}-draft`} className="min-w-0 flex-1">
                {shownDraft}
              </span>
            </button>
          ) : (
            <>
              <label htmlFor={id} className="sr-only">
                {mode === "ask" || toTeam ? "Question for Fixie, only you read it" : name ? `Message to everyone, ${name} too` : "Message to everyone in the group"}
              </label>
              <textarea
                id={id}
                ref={input}
                rows={2}
                value={value}
                onChange={(e) => {
                  if (!e.target.value) draftHeight.current = undefined;
                  // Typing again: "Back to my text" goes (a draft taken in); after a translation it stays; an
                  // emptied box forgets the translation (`typedWords`).
                  set({ ...words(e.target.value), ...(slot === "text" ? typedWords(c, e.target.value) : {}) });
                }}
                onFocus={() => setFocused(true)}
                // The window going to the background blurs the box too: the cursor is still in it
                // for the person, and comes back with the window.
                onBlur={() => {
                  if (document.hasFocus()) setFocused(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder={placeholder}
                style={slot === "text" && c.text && draftHeight.current ? { minHeight: draftHeight.current } : undefined}
                className="max-h-60 min-h-16 w-full min-w-0 [@media(max-height:820px)]:max-h-40 resize-none rounded-t-2xl bg-transparent px-4 pt-3 pb-1 text-base outline-none [field-sizing:content] placeholder:text-muted-foreground"
              />
            </>
          )}
          {/* The box's bar, on one line: who reads it, what else acts on the words, the filled button. In
              a panel too narrow for all of it, "Translate to …" takes a second line of the bar, whole
              (never cut, never outside the box). */}
          <div className="flex flex-wrap items-center gap-2 px-3 pt-1 pb-3">
            {audience}
            {/* Whom a message to everyone can call in (@Fixie, a colleague or technician), on intent:
                as many as the bar has room for (one that does not fit is not shown, never cut). */}
            <div className="flex h-9 min-w-0 flex-1 flex-wrap gap-2 overflow-hidden">
              {!toTeam && mode !== "ask" && inRoom && mentions.length > 0 &&
                mentions
                  .filter((m) => !new RegExp(`@${m}\\b`, "i").test(value))
                  .map((m) => (
                    <QuietButton
                      key={m}
                      size="sm"
                      onClick={() => {
                        set((x) => words(`@${m} ${x[slot]}`));
                        input.current?.focus();
                      }}
                      className="intent-control px-3 font-normal"
                    >
                      @{m}
                    </QuietButton>
                  ))}
            </div>
            {/* Clear: whenever the field shown has words (the chat with Fixie keeps its own Stop). */}
            {/* Not beside "Back to my text": one way out at a time. */}
            {mode !== "ask" && !showDraft && !!value && !(slot === "text" && c.before !== undefined) && (
              <QuietButton size="sm" onClick={clear} className="intent-control px-3">
                Clear
              </QuietButton>
            )}
            {/* "Translate to German": the person's own words into the guest's language, on their click. */}
            {canTranslate && (
              <span className="order-last flex basis-full @md:order-none @md:basis-auto">
                <QuietButton size="sm" onClick={() => void translate()} disabled={translating}>
                  {translating ? `Translating to ${translateTo}…` : `Translate to ${translateTo}`}
                </QuietButton>
              </span>
            )}
            {streaming && onStop ? (
              <QuietButton size="sm" className="min-w-24" onClick={onStop}>
                Stop
              </QuietButton>
            ) : (
              (() => {
                // One filled button per panel: outlined while a pinned decision holds it.
                const Send = quietSend ? QuietButton : PrimaryButton;
                return (
                  <Send type="submit" size="sm" disabled={!showDraft && !value.trim()} className="min-w-24">
                    {/* The button names who gets it, so nobody writes to the guest by accident. */}
                    {mode === "ask" ? "Ask" : toTeam ? "Ask Fixie privately" : name ? `Send to ${name}` : "Send"}
                  </Send>
                );
              })()
            )}
          </div>
        </div>
        {boxGloss && <p className="text-sm whitespace-pre-wrap text-muted-foreground">{`In English: ${boxGloss}`}</p>}
        {/* A translation that did not come: said under the box; the words in it are as they were. */}
        {canTranslate && translateFailed === c.text && (
          <p role="alert" className="m-0 text-sm text-destructive">
            Could not translate. Your text is unchanged.
          </p>
        )}
      </IntentRegion>
    </form>
  );
}
