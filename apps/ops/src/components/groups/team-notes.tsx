import { cn } from "@stayfix/ui/lib/utils";
import type { Message } from "@stayfix/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FixieAvatar } from "@/components/fixie/fixie-avatar";
import { ChatText } from "@/components/messages/rich-text";
import { WebSources } from "@/components/messages/web-sources";
import { QuietButton } from "@/components/shell/buttons";
import { GROUP_TITLE } from "@/components/shell/rows";
import { actionFailed, send } from "@/lib/api";
import { clock, firstName } from "@/lib/format";
import { messagesQuery } from "@/lib/queries";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { EmptyState } from "@/components/shell/empty-state";

const SHOWN = 12;

/**
 * The team's own lines of a guest's case, in the Work drawer and never in the group's chat:
 * colleagues' notes to each other, Fixie's summaries and hand-overs, the jobs' lines. Older cases'
 * team-only messages are here too. A colleague adds a note below; `@Fixie` in it is answered here, team
 * only. The drawer has no filled button (the chat keeps the panel's one): "Add team note" is outlined.
 */
export function TeamNotes({ conversationId }: { conversationId: string }) {
  const qc = useQueryClient();
  const { data } = useQuery(messagesQuery(conversationId));
  const notes = (data ?? []).filter((m) => m.internal && !m.privateTo);
  const [all, setAll] = useState(false);
  const shown = all ? notes : notes.slice(-SHOWN);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: (t: string) => send<Message>("POST", `/conversations/${conversationId}/messages`, { text: t, audience: "team" }),
    onSuccess: () => {
      setText("");
      setError(null);
      void qc.invalidateQueries({ queryKey: ["messages", conversationId] });
    },
    onError: (e) => setError(actionFailed(e, { not: "The note was not added.", unsure: "We could not confirm that the note was added." })),
  });
  return (
    <section aria-label="Team notes" className="flex flex-col gap-4 px-6 pb-10">
      <h3 className={GROUP_TITLE}>Team notes</h3>
      {notes.length > shown.length && (
        <QuietButton size="sm" className="self-start" onClick={() => setAll(true)}>
          Show all {notes.length}
        </QuietButton>
      )}
      {shown.length === 0 && <EmptyState compact title="No notes yet" body="Notes here are for the team only; the guest never sees them." />}
      <ul className="m-0 flex list-none flex-col gap-4 p-0">
        {shown.map((m) => {
          const fixie = m.author?.id === "fixie" || m.role === "agent";
          const who = m.role === "system" ? "StayFix" : fixie ? "Fixie" : firstName(m.author?.name ?? "A colleague");
          return (
            <li key={m.id} className="flex gap-3">
              <span className="w-8 shrink-0">{fixie ? <FixieAvatar className="size-8" /> : m.author ? <PersonAvatar name={m.author.name} /> : null}</span>
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-sm text-muted-foreground">
                  <span className="font-medium">{who}</span> · {clock(m.createdAt)}
                </span>
                <LongNote text={m.text} />
                <WebSources sources={(m.parts ?? []).flatMap((p) => (p.type === "web" ? [p] : []))} />
              </div>
            </li>
          );
        })}
      </ul>
      <form
        data-composer-box=""
        className="flex flex-col gap-2 rounded-2xl border border-input bg-background p-3 focus-within:border-foreground/40"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim() && !add.isPending) add.mutate(text.trim());
        }}
      >
        <label htmlFor={`team-note-${conversationId}`} className="sr-only">
          Note for the team
        </label>
        <textarea
          id={`team-note-${conversationId}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={2}
          placeholder="Note for the team"
          className="min-h-12 resize-none bg-transparent text-base outline-none placeholder:text-muted-foreground"
        />
        {error && <span className="text-sm text-destructive">{error}</span>}
        <QuietButton type="submit" size="sm" className="self-end" disabled={!text.trim() || add.isPending}>
          Add team note
        </QuietButton>
      </form>
    </section>
  );
}

/** A long note (a web look-up) shows two lines, with "more" for the rest. */
function LongNote({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 180 || text.split("\n").length > 2;
  return (
    <div className="flex flex-col items-start gap-1">
      <div className={cn("text-base whitespace-pre-wrap", long && !open && "line-clamp-2")}>
        <ChatText text={text} />
      </div>
      {long && (
        <button type="button" onClick={() => setOpen((x) => !x)} className="cursor-pointer rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
          {open ? "less" : "more"}
        </button>
      )}
    </div>
  );
}
