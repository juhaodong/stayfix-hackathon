import type { AccessSecret, ApartmentAccessView, ApartmentCodeReveal, ApartmentDetailsView, ApartmentTeamsView, ChangeAccessCode } from "@stayfix/contracts";
import { CheckIcon, ChevronRightIcon, LockIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import { useEffect, useState, type ReactNode } from "react";

import { ICON_16 } from "@/components/case-group/ui";
import { CITY_MAPS, frameOf, type LngLat } from "@/components/jobs/city-maps";
import { FOCUS_RING } from "@/components/shell/buttons";
import { Status } from "@/components/shell/status";

import { BOX, BOX_TIGHT, Btn, Faces, Facts, FilledBtn, LINK_TEXT, Person, SectionHead } from "./detail-ui";

/**
 * The apartment page's tabs after the calendar: Teams, Details
 * (where it is, the owner, good to know, the appliances) and Access (getting in step by step, the codes
 * behind Show, who gets them, the Wi-Fi, the changes, and the dialog that changes a code).
 */

const TH = "border-b border-border px-3 py-2 text-left font-normal whitespace-nowrap text-muted-foreground";
const TD = "border-b border-border p-3 align-middle";
const Chevron = () => <ChevronRightIcon aria-hidden="true" data-row-chevron="" style={ICON_16} className="text-muted-foreground" />;
const TeamOnlyMark = ({ children = "Team only" }: { children?: ReactNode }) => (
  <span className="inline-flex items-center gap-[6px] text-muted-foreground">
    <LockIcon aria-hidden="true" style={ICON_16} />
    {children}
  </span>
);
const Link = ({ children }: { children: ReactNode }) => (
  <button type="button" className={cn(LINK_TEXT, FOCUS_RING)}>
    {children}
  </button>
);

// ---- Teams ----

/** The teams that look after the apartment: who leads, who is on duty now, its people, what is open here. */
export function TeamsTable({ view }: { view: ApartmentTeamsView }) {
  return (
    <section className="grid content-start gap-3">
      <SectionHead title="Teams for this apartment" bare>
        <span className="text-muted-foreground">{view.managedBy}</span>
        <Link>All teams</Link>
      </SectionHead>
      <div className={cn(BOX_TIGHT, "pb-0")}>
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={TH}>Team</th>
              <th className={TH}>Lead</th>
              <th className={TH}>On duty now</th>
              <th className={TH}>People</th>
              <th className={TH}>Open here</th>
              <th className={TH} aria-label="Open" />
            </tr>
          </thead>
          <tbody>
            {view.teams.map((t) => (
              <tr key={t.id} role="button" tabIndex={0} aria-label={t.name} className={cn("cursor-pointer hover:bg-muted [&:last-child>td]:border-b-0", FOCUS_RING)}>
                <td className={TD}>
                  <b className="font-medium">{t.name}</b>
                  <div className="text-muted-foreground">{t.about}</div>
                </td>
                <td className={TD}>{t.lead && <Person name={t.lead.name} />}</td>
                <td className={TD}>{t.onDuty && <Person name={t.onDuty.person.name} line={t.onDuty.until} />}</td>
                <td className={TD}>
                  <Faces people={t.people} />
                </td>
                <td className={TD}>
                  {t.open ? (
                    <Status tone={t.open.tone} size="compact">
                      {t.open.word}
                    </Status>
                  ) : (
                    <span className="text-muted-foreground">Nothing open</span>
                  )}
                </td>
                <td className={cn(TD, "w-8")}>
                  <Chevron />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ---- Details ----

/** Where the building is, drawn on the city's own map (the Board's drawing) with a pin. */
function BuildingMap({ city, at }: { city: string; at: { lat: number; lng: number } | null }) {
  const m = CITY_MAPS[city];
  if (!m || !at) return <div className="map aspect-[400/220] rounded-2xl border border-border bg-muted/40" />;
  const f = frameOf(m);
  // A window of the city around the building, as wide as the box is.
  const w = 260;
  const h = 143;
  const cx = f.x(at.lng);
  const cy = f.y(at.lat);
  const pts = (line: LngLat[]) => line.map(([lng, lat]) => `${f.x(lng).toFixed(1)},${f.y(lat).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`${cx - w / 2} ${cy - h / 2} ${w} ${h}`} className="map block h-auto w-full rounded-2xl border border-border bg-muted/40" role="img" aria-label="Where the building is">
      {m.parks.map((p, i) => (
        <polygon key={i} points={pts(p)} className="fill-muted" />
      ))}
      {m.water.map((wt, i) => (
        <polyline key={i} points={pts(wt.line)} fill="none" className="stroke-input" strokeWidth={wt.wide ? 14 : 8} />
      ))}
      {m.roads.map((r, i) => (
        <polyline key={i} points={pts(r)} fill="none" className="stroke-background" strokeWidth={6} />
      ))}
      <circle cx={cx} cy={cy} r={9} className="fill-foreground/15" />
      <path d={`M${cx} ${cy + 1}s-5-4.5-5-8.5a5 5 0 0 1 10 0c0 4-5 8.5-5 8.5z`} className="fill-foreground" />
    </svg>
  );
}

/** Details: the location and good to know on the left, the owner and the appliances on the right. */
export function DetailsPage({ view, city, at }: { view: ApartmentDetailsView; city: string; at: { lat: number; lng: number } | null }) {
  const o = view.owner;
  return (
    <div className="grid grid-cols-2 items-start gap-8">
      <div className="grid content-start gap-8">
        <section className="grid content-start gap-3">
          <SectionHead title="Location">
            <Link>Open in maps</Link>
          </SectionHead>
          <BuildingMap city={city} at={at} />
          <Facts
            labelWidth={120}
            rows={[
              { label: "Address", value: view.location.address },
              ...(view.location.entrance ? [{ label: "Entrance", value: view.location.entrance }] : []),
              {
                label: "Same building",
                value: (
                  <span className="flex flex-wrap gap-x-3 gap-y-1">
                    {view.location.sameBuilding.map((c) => (
                      <Link key={c}>{c}</Link>
                    ))}
                    {view.location.sameBuildingLine && <span className="text-muted-foreground">{view.location.sameBuildingLine}</span>}
                  </span>
                ),
              },
            ]}
          />
        </section>
        <section className="grid content-start gap-3">
          <SectionHead title="Good to know">
            <Btn size="sm">Edit</Btn>
          </SectionHead>
          <Facts labelWidth={160} rows={view.goodToKnow} />
        </section>
      </div>
      <div className="grid content-start gap-8">
        <section className="grid content-start gap-3">
          <SectionHead title="Owner">
            <TeamOnlyMark>Contact: team only</TeamOnlyMark>
          </SectionHead>
          <div className={cn(BOX, "grid gap-4")}>
            <Person name={o.name} size={36} strong line={o.line} />
            <Facts
              labelWidth={120}
              rows={[
                { label: "Approval limit", value: o.approvalLimit },
                ...(o.emergencies ? [{ label: "Emergencies", value: o.emergencies }] : []),
                { label: "Contact", value: o.contact },
                ...(o.contractEnds
                  ? [
                      {
                        label: "Contract",
                        value: (
                          <>
                            <Link>Management contract</Link> <span className="text-muted-foreground">· {o.contractEnds}</span>
                          </>
                        ),
                      },
                    ]
                  : []),
                ...(o.insurance ? [{ label: "Insurance", value: o.insurance }] : []),
              ]}
            />
            <div className="h-px bg-border" />
            <div className="grid gap-1">
              <span className="text-muted-foreground">Recent decisions here</span>
              {o.decisions.length === 0 && <span className="p-2 text-muted-foreground">No decisions about this apartment yet.</span>}
              {o.decisions.map((d) => (
                <button key={d.title} type="button" className={cn("flex min-w-0 cursor-pointer items-center gap-3 rounded-lg p-2 text-left hover:bg-muted", FOCUS_RING)}>
                  <span className="grid min-w-0 flex-1">
                    <b className="truncate font-medium">{d.title}</b>
                    <span className="truncate text-muted-foreground">{d.line}</span>
                  </span>
                  {d.status.tone === "done" ? (
                    <span className="inline-flex h-6 items-center gap-[6px] font-medium text-muted-foreground">
                      <CheckIcon aria-hidden="true" style={{ width: 14, height: 14, minWidth: 14 }} />
                      {d.status.word}
                    </span>
                  ) : (
                    <Status tone={d.status.tone} size="compact">
                      {d.status.word}
                    </Status>
                  )}
                  <Chevron />
                </button>
              ))}
            </div>
          </div>
        </section>
        <section className="grid content-start gap-3">
          <SectionHead title="Appliances">
            <Btn size="sm">Add</Btn>
          </SectionHead>
          <div className={cn(BOX_TIGHT, "pb-0")}>
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={TH}>Appliance</th>
                  <th className={TH}>Where</th>
                  <th className={TH}>Service</th>
                  <th className={TH}>File</th>
                </tr>
              </thead>
              <tbody>
                {view.appliances.map((a) => (
                  <tr key={a.name} className="[&:last-child>td]:border-b-0">
                    <td className={TD}>
                      <b className="font-medium">{a.name}</b>
                      {a.model && <div className="text-muted-foreground">{a.model}</div>}
                    </td>
                    <td className={TD}>{a.where}</td>
                    <td className={cn(TD, "tabular-nums")}>{a.service}</td>
                    <td className={TD}>{a.file && <Link>{a.file}</Link>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

// ---- Access ----

/** What a Show asks the api for: the secret, logged (`POST /apartments/:code/access/codes/:which/show`). */
export type RevealSecret = (which: AccessSecret) => Promise<ApartmentCodeReveal>;

/**
 * A secret as a mask, and Show: the value appears only once the logged call has answered, and goes back
 * behind the mask when its time is up, on Hide, or when the row goes away. Without `onShow` (the design
 * frames) Show does nothing.
 */
export function SecretValue({ which, dots, onShow }: { which: AccessSecret; dots: number; onShow?: RevealSecret }) {
  const [shown, setShown] = useState<ApartmentCodeReveal | null>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setShown(null), Math.max(0, Date.parse(shown.until) - Date.now()));
    return () => clearTimeout(t);
  }, [shown]);
  const show = async () => {
    if (!onShow || asking) return;
    setAsking(true);
    try {
      setShown(await onShow(which));
    } finally {
      setAsking(false);
    }
  };
  return (
    <>
      <span className="tracking-[.1em] tabular-nums">{shown ? shown.value : "•".repeat(dots)}</span>{" "}
      <Btn size="xs" aria-pressed={!!shown} disabled={asking} onClick={shown ? () => setShown(null) : () => void show()}>
        {shown ? "Hide" : "Show"}
      </Btn>
    </>
  );
}

/** A code behind Show (each Show is logged) and Change (the dialog); marked as the team's only. */
export function CodeRow({ which, label, onShow, onChange }: { which: AccessSecret; label: string; onShow?: RevealSecret; onChange?: (which: AccessSecret) => void }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="text-muted-foreground">{label}</span>
      <SecretValue which={which} dots={6} onShow={onShow} />
      <Btn size="xs" onClick={onChange ? () => onChange(which) : undefined}>
        Change
      </Btn>
      <TeamOnlyMark />
    </span>
  );
}

/** Getting in, step by step: each step a number, what to do, and its code when it has one. */
export function AccessSteps({ steps, onShow, onChange }: { steps: ApartmentAccessView["steps"]; onShow?: RevealSecret; onChange?: (which: AccessSecret) => void }) {
  return (
    <section className="grid content-start gap-3">
      <SectionHead title="Getting in, step by step" bare>
        <Link>Check-in instructions</Link>
        <Btn size="sm">Edit steps</Btn>
      </SectionHead>
      <ol className={cn(BOX, "m-0 grid list-none gap-4")}>
        {steps.map((s, i) => (
          <li key={s.title} className="flex items-start gap-3">
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-muted font-semibold">{i + 1}</span>
            <span className="grid min-w-0 gap-1">
              <b className="font-medium">{s.title}</b>
              <span className="text-muted-foreground">{s.text}</span>
              {s.code && <CodeRow which={s.code.which} label={s.code.label} onShow={onShow} onChange={onChange} />}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Who changed what and who used Show: every Show is logged. */
export function AccessChanges({ changes }: { changes: ApartmentAccessView["changes"] }) {
  return (
    <section className="grid content-start gap-3">
      <SectionHead title="Changes">
        <Link>All changes</Link>
      </SectionHead>
      <div className="grid gap-2">
        {changes.length === 0 && <span className="text-muted-foreground">No changes yet. Every Show and every change is listed here.</span>}
        {changes.map((c) => (
          <span key={c.text}>
            {c.text} <span className="text-muted-foreground">{c.when}</span>
          </span>
        ))}
      </div>
    </section>
  );
}

/** Changes a code: the new code, from when, and whether Fixie sends it to the guest in house. */
export function ChangeCodeDialog({
  which,
  label,
  staying,
  turnover,
  turnoverNote,
  defaultCode = "",
  onSubmit,
  onClose,
}: {
  which: AccessSecret;
  /** "Street door code". */
  label: string;
  staying: string | null;
  turnover: string;
  turnoverNote?: string;
  defaultCode?: string;
  /** Changes it (`POST /apartments/:code/access/codes`); the dialog closes once it answers. */
  onSubmit?: (input: ChangeAccessCode) => Promise<void>;
  onClose: () => void;
}) {
  const [code, setCode] = useState(defaultCode);
  const [from, setFrom] = useState<ChangeAccessCode["from"]>("next_turnover");
  const [tellGuest, setTellGuest] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!onSubmit) return onClose();
    setBusy(true);
    try {
      await onSubmit({ which, code, from, tellGuest: from === "now" && tellGuest });
      onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="change-code-title" className="grid w-[520px] gap-4 rounded-3xl border border-border bg-card p-6 shadow-md">
      <div className="flex items-center gap-3">
        <b id="change-code-title" className="flex-1 text-lg font-bold">
          Change the {label.replace(/ code$/i, "").toLowerCase()} code
        </b>
        <Btn size="sm" icon aria-label="Close" onClick={onClose}>
          ×
        </Btn>
      </div>
      <span className="text-muted-foreground">Set the new code on the keypad first. StayFix keeps the code the guests get; it does not change the lock.</span>
      <label className="grid gap-2">
        <span>New code</span>
        <span className="flex gap-2">
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            inputMode="numeric"
            className="h-11 flex-1 rounded-2xl border border-input bg-background px-3 text-base tracking-[.1em] outline-none focus:border-foreground"
          />
          <Btn size="sm" className="h-11">
            Generate
          </Btn>
        </span>
      </label>
      <fieldset className="m-0 grid gap-2 border-0 p-0">
        <legend className="mb-2 p-0">From when</legend>
        <label className="flex cursor-pointer items-baseline gap-2">
          <input type="radio" name="from" checked={from === "now"} onChange={() => setFrom("now")} className="mt-[3px] mr-[3px] ml-[5px] accent-primary" /> Now
        </label>
        <label className="flex cursor-pointer items-baseline gap-2">
          <input type="radio" name="from" checked={from === "next_turnover"} onChange={() => setFrom("next_turnover")} className="mt-[3px] mr-[3px] ml-[5px] accent-primary" /> At the next turnover · {turnover}
          {turnoverNote && <span className="text-muted-foreground">({turnoverNote})</span>}
        </label>
      </fieldset>
      {staying && (
        <label className="flex cursor-pointer items-baseline gap-2">
          <input type="checkbox" checked={tellGuest} disabled={from !== "now"} onChange={(e) => setTellGuest(e.target.checked)} className="mt-[3px] mr-[3px] ml-[5px] accent-primary" /> {staying} is staying: Fixie sends them the new code in their chat <span className="text-muted-foreground">(only with “Now”)</span>
        </label>
      )}
      <div className="mt-2 flex justify-end gap-2">
        <Btn onClick={onClose}>Cancel</Btn>
        <FilledBtn disabled={busy || code.trim().length < 4} onClick={() => void submit()}>
          Change the code
        </FilledBtn>
      </div>
    </div>
  );
}

/** The Access tab: the steps on the left; who gets the codes, the Wi-Fi and the changes on the right. */
export function AccessPage({ view, onShow, onChange }: { view: ApartmentAccessView; onShow?: RevealSecret; onChange?: (which: AccessSecret) => void }) {
  return (
    <div className="grid grid-cols-2 items-start gap-8">
      <AccessSteps steps={view.steps} onShow={onShow} onChange={onChange} />
      <div className="grid content-start gap-8">
        <section className="grid content-start gap-3">
          <SectionHead title="Codes and guests">
            <Btn size="sm">Edit</Btn>
          </SectionHead>
          <Facts
            labelWidth={140}
            rows={view.facts.map((f) => ({
              label: f.label,
              value: (
                <>
                  {f.label === "If it fails" ? (
                    <>
                      Playbook <Link>Locked out</Link>
                      {f.value.replace(/^Playbook Locked out/, "")}
                    </>
                  ) : (
                    f.value
                  )}
                  {f.more && <span className="text-muted-foreground"> {f.more}</span>}
                </>
              ),
            }))}
          />
        </section>
        <section className="grid content-start gap-3">
          <SectionHead title="Wi-Fi">
            <Btn size="sm">Edit</Btn>
          </SectionHead>
          <Facts
            labelWidth={140}
            rows={[
              { label: "Network", value: view.wifi.network },
              {
                label: "Password",
                value: (
                  <>
                    <SecretValue which="wifi" dots={10} onShow={onShow} /> <span className="text-muted-foreground">{view.wifi.guestLine}</span>
                  </>
                ),
              },
              {
                label: "Router",
                value: (
                  <>
                    {view.wifi.router} · <Link>Quick guide</Link>
                  </>
                ),
              },
            ]}
          />
        </section>
        {view.locks.length > 0 && (
          <section className="grid content-start gap-3">
            <SectionHead title="Smart locks" />
            <Facts
              labelWidth={140}
              rows={view.locks.map((l) => ({
                label: l.where,
                value: (
                  <>
                    {[l.online ? null : "Offline", l.locked ? "Locked" : "Unlocked", l.open ? "door open" : "door closed", l.batteryLevel != null ? `battery ${l.batteryLevel}%` : null].filter(Boolean).join(", ")}
                    {l.updated && <span className="text-muted-foreground"> · {l.updated}</span>}
                  </>
                ),
              }))}
            />
          </section>
        )}
        <AccessChanges changes={view.changes} />
      </div>
    </div>
  );
}
