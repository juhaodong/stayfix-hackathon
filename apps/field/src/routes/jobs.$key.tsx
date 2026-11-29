import { FIELD_PROBLEM_LABEL, FieldProblem, type AccessSecret, type Hold, type ApartmentCodeReveal, type JobDetail, type JobPlace } from "@stayfix/contracts";
import { CameraIcon, ChatIcon, ChevronLeftIcon, ChevronRightIcon, KeyIcon, MapPinIcon } from "@stayfix/ui/compound/icon";
import { Skeleton } from "@stayfix/ui/core/components/ui/skeleton";
import { cn } from "@stayfix/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { Field, FOCUS_RING, JobStatus, Panel, PrimaryButton, QuietButton, quietLink, ROW, Section, Status } from "@/components/ui";
import { ApiError, commands, failed, jobQuery, jobsQuery, newKey, photoUrl, placeQuery } from "@/lib/api";
import { gaveTimeThemselves, nextStep, waitLine } from "@/lib/jobs";
import { useLocationSharing } from "@/lib/location";
import { isExternal, useMe } from "@/lib/session";

export const Route = createFileRoute("/jobs/$key")({ component: JobPage });

const clock = (iso: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const dayClock = (iso: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const firstName = (name: string) => name.split(" ")[0]!;
const DEPARTMENT_WORD: Record<string, string> = { housekeeping: "Cleaning", maintenance: "Repair" };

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
  const { data: place } = useQuery(placeQuery(job.key));
  const { data: list } = useQuery(jobsQuery());
  const card = [...(list?.jobs ?? []), ...(list?.doneToday ?? [])].find((j) => j.id === job.id);
  const open = job.status !== "done" && job.status !== "cancelled";
  const department = card?.department;
  const destination = place?.point ? `${place.point.lat},${place.point.lng}` : place ? place.address : job.place.buildingName ? `${job.place.buildingName}, ${job.place.city}` : null;
  const line = waitLine(job);
  const photos = job.conversation.filter((m) => m.role === "guest").flatMap((m) => m.attachments).reverse();
  return (
    <>
      <header className="flex flex-col gap-2">
        <span className="text-sm text-muted-foreground">
          {[job.key, DEPARTMENT_WORD[department ?? ""], place?.name ?? job.place.label, job.place.city].filter(Boolean).join(" · ")}
        </span>
        <h1 className="text-lg font-semibold">{job.title}</h1>
        <span className="flex flex-wrap items-center gap-2">
          <JobStatus status={job.status} late={job.facts.late} phase={card?.phase} />
          {open && job.facts.guestWaitingSince && <Status tone="attention">Guest waiting</Status>}
          {line && !card?.phase && <span className="text-sm text-muted-foreground">{line}</span>}
        </span>
      </header>

      <Actions job={job} />

      <Section title="Where">
        <div className="flex flex-col gap-4">
          <Field label="Address">{place?.address ?? job.place.buildingName ?? job.place.label}</Field>
          {place?.entrance && <Field label="Entrance">{place.entrance}</Field>}
          {place?.whereInBuilding && <Field label="In the building">{place.whereInBuilding}</Field>}
        </div>
        {destination && (
          <a href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`} target="_blank" rel="noreferrer" className={cn(quietLink("sm"), "w-fit")}>
            <MapPinIcon /> Navigate
          </a>
        )}
      </Section>

      {place && place.steps.length > 0 && <GettingIn place={place} />}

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
        {job.ownerNote && <Field label={`The owner ${job.ownerNote.approved ? "approved" : "declined"} the cost · ${dayClock(job.ownerNote.at)}`}>“{job.ownerNote.note}”</Field>}
      </Section>

      {(job.guest || job.case?.nextArrivalAt) && (
        <Section title="Who">
          <div className="grid grid-cols-2 gap-4">
            {job.guest && <Field label="Guest">{firstName(job.guest.name)}</Field>}
            {job.case?.nextArrivalAt && <Field label="Next guests arrive">{dayClock(job.case.nextArrivalAt)}</Field>}
          </div>
        </Section>
      )}

      {job.caseId && (
        <Link to="/jobs/$key/chat" params={{ key: job.key }} className={ROW}>
          <ChatIcon className="shrink-0" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-base font-medium">Group{job.case ? ` · ${job.case.key}` : ""}</span>
            <span className="text-sm text-muted-foreground">{job.guest ? `Write to ${firstName(job.guest.name)} and the team` : "Write to the team"}</span>
          </span>
          <ChevronRightIcon className="shrink-0 text-muted-foreground" />
        </Link>
      )}
    </>
  );
}

type Form = null | "way" | "hold" | "estimate" | "done" | "report";

function Actions({ job }: { job: JobDetail }) {
  const who = useMe()!;
  const qc = useQueryClient();
  const location = useLocationSharing();
  const { data: list } = useQuery(jobsQuery());
  const [form, setForm] = useState<Form>(null);
  const root = useRef<HTMLDivElement>(null);
  const act = useMutation({
    mutationFn: ({ work }: { work: () => Promise<unknown>; key: string }) => work(),
    onSuccess: () => {
      setForm(null);
      // The form closes above where the person scrolled to: bring the job's new state back into view.
      root.current?.closest("main")?.scrollTo({ top: 0, behavior: "smooth" });
      for (const key of ["job", "jobs", "day", "my-location"]) void qc.invalidateQueries({ queryKey: [key] });
    },
    onError: (e) => toast.error(failed(e, "Nothing changed.")),
  });
  const run = (key: string, work: () => Promise<unknown>) => act.mutate({ work, key });
  const busy = act.isPending;
  const sending = (key: string) => busy && act.variables?.key === key;
  const mine = job.person?.id === who.id;
  const takeable = !!list?.jobs.find((j) => j.id === job.id)?.takeable;
  const onMyWay = location.onTheWayTo === job.id;
  const next = nextStep(job, mine, takeable, onMyWay || (!!job.eta && gaveTimeThemselves(job.timeline, who.id)));
  const guest = job.guestFacing && job.guest ? firstName(job.guest.name) : null;

  if (next === "take") return <PrimaryButton disabled={busy} sending={sending("take")} onClick={() => run("take", () => commands.take(job.key))}>Take it</PrimaryButton>;
  if (!mine) return <p className="text-sm text-muted-foreground">{job.person ? `${job.person.name} has this job.` : "This job is not your team's."}</p>;
  const open = job.status !== "done" && job.status !== "cancelled";

  const primary: Record<Exclude<typeof next, "take" | null>, ReactNode> = {
    on_my_way: <PrimaryButton disabled={busy} onClick={() => setForm("way")}>On my way</PrimaryButton>,
    start: <PrimaryButton disabled={busy} sending={sending("start")} onClick={() => run("start", () => commands.move(job.key, "in_progress"))}>I'm there, start work</PrimaryButton>,
    done: <PrimaryButton disabled={busy} onClick={() => setForm("done")}>Mark done</PrimaryButton>,
    resume: <PrimaryButton disabled={busy} sending={sending("resume")} onClick={() => run("resume", () => commands.move(job.key, "in_progress"))}>Go on with the work</PrimaryButton>,
  };
  const close = () => setForm(null);

  return (
    <div ref={root} className="flex flex-col gap-4">
      {form === null && (
        <div className="flex flex-wrap gap-2">
          {next && primary[next]}
          {next === "start" && <QuietButton disabled={busy} onClick={() => setForm("way")}>Change the time</QuietButton>}
          {(job.status === "in_progress" || job.status === "acknowledged") && <QuietButton disabled={busy} onClick={() => setForm("hold")}>On hold</QuietButton>}
          {job.status === "in_progress" && !isExternal(who) && <QuietButton disabled={busy} onClick={() => setForm("estimate")}>Needs a cost OK</QuietButton>}
          {open && <QuietButton disabled={busy} onClick={() => setForm("report")}>Report a problem</QuietButton>}
          {!job.visitEndedAt && (job.status === "in_progress" || (job.status === "blocked" && job.heldFrom === "in_progress")) && (
            <QuietButton disabled={busy} sending={sending("leave")} onClick={() => run("leave", () => commands.endVisit(job.key))}>
              Leave for now
            </QuietButton>
          )}
        </div>
      )}
      {onMyWay && guest && <p className="text-sm text-muted-foreground">{`${guest} sees where you are until you start the work.`}</p>}
      {form === "way" && (
        <WayForm
          guest={guest}
          sharing={location.sharing}
          busy={busy}
          onCancel={close}
          onGo={(at, share) =>
            run("form", async () => {
              if (job.status === "todo") await commands.move(job.key, "acknowledged");
              await commands.eta(job.key, at);
              if (share && !location.sharing) await commands.sharing(true);
              if (share || location.sharing) await commands.onMyWay(job.key);
            })
          }
        />
      )}
      {form === "hold" && <HoldForm busy={busy} cleaning={job.department === "housekeeping"} onCancel={close} onSend={(hold) => run("form", () => commands.move(job.key, "blocked", undefined, hold))} />}
      {form === "report" && (
        <ReportForm
          busy={busy}
          canHold={job.status !== "blocked"}
          onCancel={close}
          onSend={(report) =>
            run("form", async () => {
              const { act, ...body } = report;
              const r = await commands.reportProblem(job.key, body, act);
              toast.success(r.opened ? "Sent to Property Management in a new case group." : "Sent to the case group.");
            })
          }
        />
      )}
      {form === "estimate" && <EstimateForm busy={busy} onCancel={close} onSend={(eur, note) => run("form", () => commands.estimate(job.key, eur, note))} />}
      {form === "done" && (
        <DoneForm
          guest={guest}
          group={!!job.caseId}
          busy={busy}
          onCancel={close}
          onSend={(note, photo) =>
            run("form", async () => {
              await commands.done(job.key, note, photo);
              toast.success(guest ? `Done. ${guest} is asked whether it works now.` : "Done.");
            })
          }
        />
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
        <PrimaryButton sending={busy} onClick={() => onGo(at, share)}>
          On my way
        </PrimaryButton>
        <QuietButton onClick={onCancel}>Cancel</QuietButton>
      </div>
    </Panel>
  );
}

const INPUT = "rounded-xl border border-foreground/20 bg-background px-3 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

/** On hold for a part (what, and the day it arrives: the guest reads it) or for something else in words. */
function HoldForm({ busy, cleaning, onSend, onCancel }: { busy: boolean; cleaning: boolean; onSend: (hold: Hold) => void; onCancel: () => void }) {
  const [kind, setKind] = useState<"part" | "other">(cleaning ? "other" : "part");
  const [part, setPart] = useState("");
  const [arrives, setArrives] = useState("");
  const [reason, setReason] = useState("");
  const hold: Hold | null = kind === "part" ? (part.trim() ? { kind: "part", part: part.trim(), orderedBy: null, arrives: arrives || null } : null) : reason.trim() ? { kind: "other", text: reason.trim() } : null;
  return (
    <Panel>
      <span className="text-base font-medium">What does it wait for?</span>
      <div role="radiogroup" aria-label="What it waits for" className="flex gap-2">
        {(["part", "other"] as const).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={cn("h-10 flex-1 cursor-pointer rounded-xl border border-foreground/20 text-base", kind === k ? "bg-muted font-medium" : "text-muted-foreground", FOCUS_RING)}>
            {k === "part" ? "A part" : "Something else"}
          </button>
        ))}
      </div>
      {kind === "part" ? (
        <>
          <label className="flex flex-col gap-2">
            <span className="text-sm text-muted-foreground">Which part</span>
            <input value={part} onChange={(e) => setPart(e.target.value)} placeholder="Ignition electrode" className={cn(INPUT, "h-12")} />
          </label>
          <label className="flex flex-col gap-2">
            <span className="text-sm text-muted-foreground">Arrives on</span>
            <input type="date" value={arrives} onChange={(e) => setArrives(e.target.value)} className={cn(INPUT, "h-12")} />
          </label>
        </>
      ) : (
        <label className="flex flex-col gap-2">
          <span className="text-sm text-muted-foreground">Why is it on hold?</span>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className={cn(INPUT, "py-2")} />
        </label>
      )}
      <div className="flex gap-2">
        <PrimaryButton disabled={!hold} sending={busy} onClick={() => hold && onSend(hold)}>
          Put on hold
        </PrimaryButton>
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
        <PrimaryButton disabled={!ok} sending={busy} onClick={() => onSend(amount, note.trim() || undefined)}>
          Send the estimate
        </PrimaryButton>
        <QuietButton onClick={onCancel}>Cancel</QuietButton>
      </div>
    </Panel>
  );
}

const CODE_WORD: Record<AccessSecret, string> = { door: "Door code", keybox: "Keybox code", wifi: "Wi-Fi password" };

/** A code is shown behind a tap, logged in the apartment's access log, and hidden again when its time is up. */
function GettingIn({ place }: { place: JobPlace }) {
  const [shown, setShown] = useState<ApartmentCodeReveal | null>(null);
  const [refused, setRefused] = useState<{ step: number; message: string } | null>(null);
  const show = useMutation({
    mutationFn: ({ which }: { which: AccessSecret; step: number }) => commands.showCode(place.unitId, which),
    onSuccess: (r) => {
      setRefused(null);
      setShown(r);
    },
    onError: (e, { step }) => (e instanceof ApiError && (e.status === 422 || e.status === 404) ? setRefused({ step, message: e.message }) : toast.error(failed(e, "The code did not show."))),
  });
  useEffect(() => {
    if (!shown) return;
    const id = setTimeout(() => setShown(null), Math.max(0, Date.parse(shown.until) - Date.now()));
    return () => clearTimeout(id);
  }, [shown]);
  return (
    <Section title="Getting in">
      <ol className="m-0 flex list-none flex-col gap-4 p-0">
        {place.steps.map((s, i) => (
          <li key={i} className="flex flex-col gap-2">
            <span className="text-base font-medium">{s.title}</span>
            {s.text && <span className="text-base text-muted-foreground">{s.text}</span>}
            {s.code &&
              (shown?.which === s.code.which ? (
                <Field label={CODE_WORD[s.code.which]}>
                  <span className="font-semibold tabular-nums">{shown.value}</span>
                </Field>
              ) : (
                <QuietButton size="sm" className="w-fit" disabled={show.isPending} onClick={() => show.mutate({ which: s.code!.which, step: i })}>
                  <KeyIcon /> Show {s.code.label.toLowerCase()}
                </QuietButton>
              ))}
            {refused?.step === i && <p className="text-sm text-muted-foreground">{refused.message}</p>}
          </li>
        ))}
      </ol>
      <span className="text-sm text-muted-foreground">Each time a code is shown, the apartment's access log says so.</span>
    </Section>
  );
}

const PHOTO_MAX_BYTES = 5 * 1024 * 1024;

const asDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

/** "Mark it done?" with an optional note, and a photo for the case group when the job has one (`group`). */
function DoneForm({ guest, group, busy, onSend, onCancel }: { guest: string | null; group: boolean; busy: boolean; onSend: (note?: string, photo?: string) => void; onCancel: () => void }) {
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const pick = async (file: File | undefined) => {
    setPhotoError(null);
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > PHOTO_MAX_BYTES) return setPhotoError("A photo up to 5 MB.");
    setPhoto(await asDataUrl(file));
  };
  return (
    <Panel>
      <p className="text-base">Mark it done?{guest ? ` ${guest} is asked whether it works now.` : ""}</p>
      <label className="flex flex-col gap-2">
        <span className="text-sm text-muted-foreground">Note for the team (optional)</span>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={2000} placeholder="What you did, what is left" className={cn(INPUT, "py-3")} />
      </label>
      {group && (
      <div className="flex flex-wrap items-center gap-3">
        <label className={cn(quietLink("sm"), "cursor-pointer")}>
          <CameraIcon /> {photo ? "Another photo" : "Add a photo"}
          <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
        </label>
        {photo && <img src={photo} alt="Photo for the team" className="size-24 rounded-xl object-cover" />}
        {photoError && <span className="text-sm text-destructive">{photoError}</span>}
      </div>
      )}
      <div className="flex gap-2">
        <PrimaryButton sending={busy} onClick={() => onSend(note.trim() || undefined, (group && photo) || undefined)}>
          Mark done
        </PrimaryButton>
        <QuietButton onClick={onCancel}>Not yet</QuietButton>
      </div>
    </Panel>
  );
}

function ReportForm({ busy, canHold, onSend, onCancel }: { busy: boolean; canHold: boolean; onSend: (r: { problem: FieldProblem; text: string; photo?: string; blocks: boolean; act: string }) => void; onCancel: () => void }) {
  const sent = useRef<{ body: string; key: string } | null>(null);
  const [problem, setProblem] = useState<FieldProblem | null>(null);
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState<{ name: string; url: string } | null>(null);
  const [blocks, setBlocks] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  // One key per report as written: a changed report after an unconfirmed send is a new one.
  const ok = !!problem && (problem !== "other" || !!text.trim());
  // The key belongs to the report exactly as sent: the same report sent again keeps it, a changed one gets a new one.
  const send = (report: { problem: FieldProblem; text: string; photo?: string; blocks: boolean }) => {
    const body = JSON.stringify(report);
    if (sent.current?.body !== body) sent.current = { body, key: newKey() };
    onSend({ ...report, act: sent.current.key });
  };
  const pick = async (file: File | undefined) => {
    setPhotoError(null);
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > PHOTO_MAX_BYTES) return setPhotoError("A photo up to 5 MB.");
    setPhoto({ name: file.name, url: await asDataUrl(file) });
  };
  return (
    <Panel>
      <div className="flex flex-col gap-2">
        <span className="text-base font-medium">What is wrong?</span>
        <div role="radiogroup" aria-label="Problem" className="flex flex-col gap-2">
          {FieldProblem.options.map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={problem === p}
              onClick={() => setProblem(p)}
              className={cn("min-h-11 cursor-pointer rounded-xl border px-4 py-2 text-left text-base", problem === p ? "border-foreground font-medium" : "border-foreground/20 hover:bg-muted", FOCUS_RING)}
            >
              {FIELD_PROBLEM_LABEL[p]}
            </button>
          ))}
        </div>
      </div>
      <label className="flex flex-col gap-2">
        <span className="text-base font-medium">{problem === "other" ? "Say what is wrong" : "Anything to add"}</span>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} className={cn(INPUT, "py-2")} />
      </label>
      <div className="flex flex-col gap-2">
        <label className={cn(quietLink("sm"), "w-fit cursor-pointer")}>
          <CameraIcon /> {photo ? "Another photo" : "Add a photo"}
          <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
        </label>
        {photo && <img src={photo.url} alt="Photo to send" className="size-24 rounded-xl object-cover" />}
        {photoError && <span className="text-sm text-destructive">{photoError}</span>}
      </div>
      {canHold && (
        <label className="flex items-start gap-3 text-base">
          <input type="checkbox" checked={blocks} onChange={(e) => setBlocks(e.target.checked)} className="mt-1 size-4" />
          <span>
            I can't go on with the work
            <span className="block text-sm text-muted-foreground">The job goes on hold with this as the reason.</span>
          </span>
        </label>
      )}
      <div className="flex gap-2">
        <PrimaryButton disabled={!ok} sending={busy} onClick={() => problem && send({ problem, text: text.trim(), ...(photo ? { photo: photo.url } : {}), blocks })}>
          Send
        </PrimaryButton>
        <QuietButton onClick={onCancel}>Cancel</QuietButton>
      </div>
    </Panel>
  );
}
