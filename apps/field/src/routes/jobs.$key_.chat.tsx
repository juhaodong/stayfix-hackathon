import type { CaseMessage, TeamNote } from "@stayfix/contracts";
import { ArrowUpIcon, ChevronLeftIcon, LockIcon } from "@stayfix/ui/compound/icon";
import { FixieMark } from "@stayfix/ui/compound/brand";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { cn } from "@stayfix/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { FOCUS_RING } from "@/components/ui";
import { commands, failed, jobQuery, messagesQuery, photoUrl, teamNotesQuery } from "@/lib/api";
import { isExternal, useMe } from "@/lib/session";

export const Route = createFileRoute("/jobs/$key_/chat")({ component: ChatPage });

type Audience = "everyone" | "team";

const time = (iso: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

function ChatPage() {
  const { key } = Route.useParams();
  const { data: job } = useQuery(jobQuery(key));
  const guest = job?.guest ? job.guest.name.split(" ")[0]! : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-3">
        <Link to="/jobs/$key" params={{ key }} aria-label="Back to the job" className={cn("flex size-10 items-center justify-center rounded-xl hover:bg-muted", FOCUS_RING)}>
          <ChevronLeftIcon />
        </Link>
        <div className="flex min-w-0 flex-col">
          <span className="text-base font-semibold">{job ? `${job.place.label} · ${job.case?.key ?? job.key}` : key}</span>
          <span className="truncate text-sm text-muted-foreground">{job?.case?.summary ?? job?.title ?? ""}</span>
        </div>
      </header>
      {job && !job.caseId ? <p className="p-6 text-sm text-muted-foreground">This job has no group.</p> : job?.caseId ? <Room caseId={job.caseId} guest={guest} teamOnly={!job.case} /> : null}
    </div>
  );
}

function Room({ caseId, guest, teamOnly }: { caseId: string; guest: string | null; teamOnly: boolean }) {
  const who = useMe()!;
  const qc = useQueryClient();
  const { data: messages } = useQuery({ ...messagesQuery(caseId), refetchInterval: 30_000 });
  const [text, setText] = useState("");
  const [audience, setAudience] = useState<Audience>(teamOnly ? "team" : "everyone");
  const end = useRef<HTMLDivElement>(null);
  const { data: notes } = useQuery({ ...teamNotesQuery(caseId), enabled: teamOnly && !isExternal(who), refetchInterval: 30_000 });
  const shown: Shown[] = [...(messages ?? []), ...(notes ?? []).map(asShown)].sort((a, b) => a.at.localeCompare(b.at));
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [shown.length]);
  const send = useMutation({
    mutationFn: () => (audience === "team" ? commands.note(caseId, text.trim()) : commands.say(caseId, text.trim())),
    onSuccess: () => {
      if (audience === "team") toast.success("Added to the team notes. Only your team reads it.");
      setText("");
      void qc.invalidateQueries({ queryKey: ["messages", caseId] });
    },
    onError: (e) => toast.error(failed(e, "It was not sent.")),
  });
  const canSend = text.trim().length > 0 && !send.isPending;
  return (
    <>
      <div role="log" aria-label="The group" className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
        {shown.length === 0 && messages && (
          <p className="text-center text-sm text-muted-foreground">{teamOnly && isExternal(who) ? "What you write here goes to the team; you don't see their notes here." : "Nothing said in the group yet."}</p>
        )}
        {shown.map((m) => (
          <Bubble key={m.id} m={m} mine={m.author.id === who.id} />
        ))}
        <div ref={end} />
      </div>
      <div className="flex shrink-0 flex-col gap-2 border-t border-border px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {!teamOnly && (
          <div role="radiogroup" aria-label="Who reads it" className="flex gap-2">
            {(["everyone", "team"] as const).map((a) => (
              <button
                key={a}
                type="button"
                role="radio"
                aria-checked={audience === a}
                onClick={() => setAudience(a)}
                className={cn("inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border px-4 text-sm", audience === a ? "border-foreground font-medium" : "border-foreground/20 text-muted-foreground hover:bg-muted", FOCUS_RING)}
              >
                {a === "team" && <LockIcon />}
                {a === "everyone" ? (guest ? `Everyone, ${guest} too` : "Everyone") : "Team note"}
              </button>
            ))}
          </div>
        )}
        <form
          className="flex items-end gap-1 rounded-2xl border border-foreground/20 p-1 focus-within:ring-3 focus-within:ring-ring/50"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSend) send.mutate();
          }}
        >
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && canSend) {
                e.preventDefault();
                send.mutate();
              }
            }}
            rows={1}
            placeholder={audience === "team" ? "A note only the team reads" : guest ? `Message to ${guest} and the team` : "Message to the team"}
            aria-label="Message"
            className="max-h-40 min-h-10 flex-1 resize-none bg-transparent px-3 py-2 text-base leading-6 outline-none placeholder:text-muted-foreground"
          />
          <button type="submit" aria-label="Send" disabled={!canSend} className={cn("flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:cursor-default disabled:bg-foreground/10 disabled:text-muted-foreground", FOCUS_RING)}>
            <ArrowUpIcon />
          </button>
        </form>
      </div>
    </>
  );
}

type Shown = CaseMessage & { teamNote?: boolean };

const asShown = (n: TeamNote): Shown => ({ ...n, audience: "everyone", update: false, textEn: null, attachments: [], sources: [], teamNote: true });

function Bubble({ m, mine }: { m: Shown; mine: boolean }) {
  if (m.update) return <p className="text-center text-sm text-muted-foreground">{m.text}</p>;
  const name = mine ? "You" : m.author.side === "fixie" ? "Fixie" : m.author.name;
  return (
    <div className={cn("flex gap-2", mine ? "flex-row-reverse" : "flex-row")}>
      {!mine && (m.author.side === "fixie" ? <FixieMark className="mt-6 size-8 shrink-0" /> : <PersonAvatar name={m.author.name} avatarUrl={m.author.avatarUrl} className="mt-6 size-8" />)}
      <div className={cn("flex min-w-0 flex-col gap-1", mine ? "items-end" : "items-start")}>
        <span className="flex items-center gap-1 text-sm text-muted-foreground">
          {name} · {time(m.at)}
          {m.teamNote && (
            <>
              {" · "}
              <LockIcon /> Team note
            </>
          )}
          {m.audience === "private" && (
            <>
              {" · "}
              <LockIcon /> Only you
            </>
          )}
        </span>
        {m.attachments.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {m.attachments.map((a) => (
              <a key={a.id} href={photoUrl(a.id)} target="_blank" rel="noreferrer" className={cn("block overflow-hidden rounded-2xl", FOCUS_RING)}>
                <img src={photoUrl(a.id)} alt="Photo in the group" className="max-h-48 max-w-48 object-cover" />
              </a>
            ))}
          </div>
        )}
        {m.text && (
          <div className={cn("max-w-[85%] rounded-2xl px-4 py-2 text-base whitespace-pre-wrap [overflow-wrap:anywhere]", mine ? "bg-foreground text-background" : "bg-muted")}>
            {m.textEn && m.author.side === "guest" ? m.textEn : m.text}
          </div>
        )}
      </div>
    </div>
  );
}
