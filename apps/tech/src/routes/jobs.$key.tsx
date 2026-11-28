import type { AccessSecret, ApartmentCodeReveal, JobDetail } from "@stayfix/contracts";
import { ChatIcon, ChevronLeftIcon, ChevronRightIcon, KeyIcon, MapPinIcon } from "@stayfix/ui/compound/icon";
import { Skeleton } from "@stayfix/ui/core/components/ui/skeleton";
import { cn } from "@stayfix/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { Field, FOCUS_RING, JobStatus, Panel, PrimaryButton, QuietButton, quietLink, ROW, Section, Status } from "@/components/ui";
import { accessQuery, commands, detailsQuery, failed, jobQuery, jobsQuery, photoUrl } from "@/lib/api";
import { nextStep, waitLine } from "@/lib/jobs";
import { useLocationSharing } from "@/lib/location";
import { useMe } from "@/lib/session";

export const Route = createFileRoute("/jobs/$key")({ component: JobPage });

const clock = (iso: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const dayClock = (iso: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const firstName = (name: string) => name.split(" ")[0]!;

function JobPage() {
  const { key } = Route.useParams();
  const { data: job, error } = useQuery(jobQuery(key));
  return (
    <div className="flex flex-col gap-6 px-6 pt-6 pb-8">
      <Link to="/" className={cn("flex w-fit items-center gap-1 rounded-lg text-sm text-muted-foreground hover:text-foreground", FOCUS_RING)}>
        <ChevronLeftIcon /> Jobs
      </Link>
      {error && !job && <p className="text-sm text-destructive">{failed(error, "This job did not load.")}</p>}
      {!job && !error && <Skeleton className="h-40 rounded-2xl" />}
      {job && <Job job={job} />}
    </div>
  );
}

function Job({ job }: { job: JobDetail }) {
  const unit = job.place.unitCodes.length === 1 ? job.place.unitCodes[0]! : null;
  const { data: details } = useQuery({ ...detailsQuery(unit ?? ""), enabled: !!unit });
  const address = details?.location.address ?? null;
  const destination = address ? address.split(" · ")[0]! : job.place.buildingName ? `${job.place.buildingName}, ${job.place.city}` : null;
  const line = waitLine(job);
  const photos = job.conversation.filter((m) => m.role === "guest").flatMap((m) => m.attachments).reverse();
  return (
    <>
      <header className="flex flex-col gap-2">
        <span className="text-sm text-muted-foreground">
          {job.key} · {job.place.label} · {job.place.city}
        </span>
        <h1 className="text-lg font-semibold">{job.title}</h1>
        <span className="flex flex-wrap items-center gap-2">
          <JobStatus status={job.status} late={job.facts.late} />
          {job.facts.guestWaitingSince && <Status tone="attention">Guest waiting</Status>}
          {line && <span className="text-sm text-muted-foreground">{line}</span>}
        </span>
      </header>

      <Actions job={job} />

      <Section title="Where">
        <div className="flex flex-col gap-4">
          <Field label="Address">{address ?? job.place.buildingName ?? job.place.label}</Field>
          {details?.location.entrance && <Field label="Entrance">{details.location.entrance}</Field>}
        </div>
        {destination && (
          <a href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`} target="_blank" rel="noreferrer" className={cn(quietLink("sm"), "w-fit")}>
            <MapPinIcon /> Navigate
          </a>
        )}
      </Section>

      {unit && <GettingIn code={unit} />}

      <Section title="What">
        <p className="text-base whitespace-pre-wrap">{job.description}</p>
        {photos.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {photos.map((p) => (
              <a key={p.id} href={photoUrl(p.id)} target="_blank" rel="noreferrer" className={cn("block overflow-hidden rounded-xl", FOCUS_RING)}>
                <img src={photoUrl(p.id)} alt="Photo from the guest" className="size-24 object-cover" />
              </a>
            ))}
          </div>
        )}
      </Section>

      {(job.guest || job.case?.nextArrivalAt) && (
        <Section title="Who">
          <div className="grid grid-cols-2 gap-4">
            {job.guest && <Field label="Guest">{firstName(job.guest.name)}</Field>}
            {job.case?.nextArrivalAt && <Field label="Next guests arrive">{dayClock(job.case.nextArrivalAt)}</Field>}
          </div>
        </Section>
      )}

      {job.case && (
        <Link to="/jobs/$key/chat" params={{ key: job.key }} className={ROW}>
          <ChatIcon className="shrink-0" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-base font-medium">Group · {job.case.key}</span>
            <span className="text-sm text-muted-foreground">{job.guest ? `Write to ${firstName(job.guest.name)} and the team` : "Write to the team"}</span>
          </span>
          <ChevronRightIcon className="shrink-0 text-muted-foreground" />
        </Link>
      )}
    </>
  );
}

type Form = null | "way" | "hold" | "estimate" | "done";

function Actions({ job }: { job: JobDetail }) {
  const who = useMe()!;
  const qc = useQueryClient();
  const location = useLocationSharing();
  const { data: list } = useQuery(jobsQuery());
  const [form, setForm] = useState<Form>(null);
  const act = useMutation({
    mutationFn: (work: () => Promise<unknown>) => work(),
    onSuccess: () => {
      setForm(null);
      for (const key of ["job", "jobs", "day", "my-location"]) void qc.invalidateQueries({ queryKey: [key] });
    },
    onError: (e) => toast.error(failed(e, "Nothing changed.")),
  });
  const run = (work: () => Promise<unknown>) => act.mutate(work);
  const busy = act.isPending;
  const mine = job.person?.id === who.id;
  const takeable = !!list?.jobs.find((j) => j.id === job.id)?.takeable;
  const onMyWay = location.onTheWayTo === job.id;
  const next = nextStep(job, mine, takeable, onMyWay);
  const guest = job.guestFacing && job.guest ? firstName(job.guest.name) : null;

  if (next === "take") return <PrimaryButton disabled={busy} onClick={() => run(() => commands.take(job.key))}>Take it</PrimaryButton>;
  if (!mine) return <p className="text-sm text-muted-foreground">{job.person ? `${job.person.name} has this job.` : "This job is not your team's."}</p>;

  const primary: Record<Exclude<typeof next, "take" | null>, ReactNode> = {
    on_my_way: <PrimaryButton disabled={busy} onClick={() => setForm("way")}>On my way</PrimaryButton>,
    start: <PrimaryButton disabled={busy} onClick={() => run(() => commands.move(job.key, "in_progress"))}>I'm there, start work</PrimaryButton>,
    done: <PrimaryButton disabled={busy} onClick={() => setForm("done")}>Mark done</PrimaryButton>,
    resume: <PrimaryButton disabled={busy} onClick={() => run(() => commands.move(job.key, "in_progress"))}>Go on with the work</PrimaryButton>,
  };
  const close = () => setForm(null);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        {form === null && next && primary[next]}
        {next === "start" && <QuietButton disabled={busy} onClick={() => setForm("way")}>Change the time</QuietButton>}
        {form === null && next === "on_my_way" && job.status === "acknowledged" && job.eta && <QuietButton disabled={busy} onClick={() => run(() => commands.move(job.key, "in_progress"))}>I'm there, start work</QuietButton>}
        {(job.status === "in_progress" || job.status === "acknowledged") && <QuietButton disabled={busy} onClick={() => setForm("hold")}>On hold</QuietButton>}
        {job.status === "in_progress" && <QuietButton disabled={busy} onClick={() => setForm("estimate")}>Needs a cost OK</QuietButton>}
      </div>
      {onMyWay && guest && <p className="text-sm text-muted-foreground">{`${guest} sees where you are until you start the work.`}</p>}
      {form === "way" && (
        <WayForm
          guest={guest}
          sharing={location.sharing}
          busy={busy}
          onCancel={close}
          onGo={(at, share) =>
            run(async () => {
              if (job.status === "todo") await commands.move(job.key, "acknowledged");
              await commands.eta(job.key, at);
              if (share && !location.sharing) await commands.sharing(true);
              if (share || location.sharing) await commands.onMyWay(job.key);
            })
          }
        />
      )}
      {form === "hold" && <HoldForm busy={busy} onCancel={close} onSend={(reason) => run(() => commands.move(job.key, "blocked", reason))} />}
      {form === "estimate" && <EstimateForm busy={busy} onCancel={close} onSend={(eur, note) => run(() => commands.estimate(job.key, eur, note))} />}
      {form === "done" && (
        <Panel>
          <p className="text-base">Mark it done?{guest ? ` ${guest} is asked whether it works now.` : ""}</p>
          <div className="flex gap-2">
            <PrimaryButton disabled={busy} onClick={() => run(() => commands.move(job.key, "done"))}>Mark done</PrimaryButton>
            <QuietButton onClick={close}>Not yet</QuietButton>
          </div>
        </Panel>
      )}
    </div>
  );
}

const IN_MINUTES = [15, 30, 45, 60];

function WayForm({ guest, sharing, busy, onGo, onCancel }: { guest: string | null; sharing: boolean; busy: boolean; onGo: (at: Date, share: boolean) => void; onCancel: () => void }) {
  const [minutes, setMinutes] = useState(30);
  const [share, setShare] = useState(true);
  const at = new Date(Date.now() + minutes * 60_000);
  return (
    <Panel>
      <div className="flex flex-col gap-2">
        <span className="text-base font-medium">When will you be there?</span>
        <div role="radiogroup" aria-label="Arrives in" className="flex flex-wrap gap-2">
          {IN_MINUTES.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={minutes === m}
              onClick={() => setMinutes(m)}
              className={cn("h-9 cursor-pointer rounded-lg border px-4 text-sm", minutes === m ? "border-foreground font-medium" : "border-foreground/20 hover:bg-muted", FOCUS_RING)}
            >
              {m} min
            </button>
          ))}
        </div>
        <span className="text-sm text-muted-foreground">{guest ? `${guest} reads “arrives around ${clock(at.toISOString())}”.` : `Your team reads ${clock(at.toISOString())}.`}</span>
      </div>
      {sharing ? (
        <span className="text-sm text-muted-foreground">{guest ? `${guest} sees where you are from now until you start the work.` : "Your team sees where you are."}</span>
      ) : (
        <label className="flex items-start gap-3 text-base">
          <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} className="mt-1 size-4" />
          <span>
            Share my location
            <span className="block text-sm text-muted-foreground">{guest ? `Your team sees you while you are on duty; ${guest} sees you until you start the work.` : "Your team sees you while you are on duty."}</span>
          </span>
        </label>
      )}
      <div className="flex gap-2">
        <PrimaryButton disabled={busy} onClick={() => onGo(at, share)}>On my way</PrimaryButton>
        <QuietButton onClick={onCancel}>Cancel</QuietButton>
      </div>
    </Panel>
  );
}

const INPUT = "rounded-xl border border-foreground/20 bg-background px-3 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

function HoldForm({ busy, onSend, onCancel }: { busy: boolean; onSend: (reason: string) => void; onCancel: () => void }) {
  const [reason, setReason] = useState("");
  return (
    <Panel>
      <label className="flex flex-col gap-2">
        <span className="text-base font-medium">Why is it on hold?</span>
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className={cn(INPUT, "py-2")} />
      </label>
      <div className="flex gap-2">
        <PrimaryButton disabled={busy || !reason.trim()} onClick={() => onSend(reason.trim())}>Put on hold</PrimaryButton>
        <QuietButton onClick={onCancel}>Cancel</QuietButton>
      </div>
    </Panel>
  );
}

function EstimateForm({ busy, onSend, onCancel }: { busy: boolean; onSend: (eur: number, note?: string) => void; onCancel: () => void }) {
  const [eur, setEur] = useState("");
  const [note, setNote] = useState("");
  const amount = Number(eur);
  const ok = Number.isInteger(amount) && amount > 0;
  return (
    <Panel>
      <p className="text-sm text-muted-foreground">Above the owner's limit the job goes on hold until the owner says yes; below it you go on.</p>
      <label className="flex flex-col gap-2">
        <span className="text-base font-medium">What will it cost? (€)</span>
        <input inputMode="numeric" value={eur} onChange={(e) => setEur(e.target.value.replace(/\D/g, ""))} className={cn(INPUT, "h-12")} />
      </label>
      <label className="flex flex-col gap-2">
        <span className="text-base font-medium">What for</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="New heat exchanger" className={cn(INPUT, "h-12")} />
      </label>
      <div className="flex gap-2">
        <PrimaryButton disabled={busy || !ok} onClick={() => onSend(amount, note.trim() || undefined)}>Send the estimate</PrimaryButton>
        <QuietButton onClick={onCancel}>Cancel</QuietButton>
      </div>
    </Panel>
  );
}

const CODE_WORD: Record<AccessSecret, string> = { door: "Door code", keybox: "Keybox code", wifi: "Wi-Fi password" };

/** A code is shown behind a tap, logged in the apartment's access log, and hidden again when its time is up. */
function GettingIn({ code }: { code: string }) {
  const { data } = useQuery(accessQuery(code));
  const [shown, setShown] = useState<ApartmentCodeReveal | null>(null);
  const show = useMutation({ mutationFn: (which: AccessSecret) => commands.showCode(code, which), onSuccess: setShown, onError: (e) => toast.error(failed(e, "The code did not show.")) });
  useEffect(() => {
    if (!shown) return;
    const id = setTimeout(() => setShown(null), Math.max(0, Date.parse(shown.until) - Date.now()));
    return () => clearTimeout(id);
  }, [shown]);
  if (!data) return null;
  return (
    <Section title="Getting in">
      <ol className="m-0 flex list-none flex-col gap-4 p-0">
        {data.steps.map((s, i) => (
          <li key={i} className="flex flex-col gap-2">
            <span className="text-base font-medium">{s.title}</span>
            {s.text && <span className="text-base text-muted-foreground">{s.text}</span>}
            {s.code &&
              (shown?.which === s.code.which ? (
                <Field label={CODE_WORD[s.code.which]}>
                  <span className="font-semibold tabular-nums">{shown.value}</span>
                </Field>
              ) : (
                <QuietButton size="sm" className="w-fit" disabled={show.isPending} onClick={() => show.mutate(s.code!.which)}>
                  <KeyIcon /> Show {s.code.label.toLowerCase()}
                </QuietButton>
              ))}
          </li>
        ))}
      </ol>
      <span className="text-sm text-muted-foreground">Each time a code is shown, the apartment's access log says so.</span>
    </Section>
  );
}
