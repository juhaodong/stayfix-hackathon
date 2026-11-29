import { DEVICE_PERMISSION, FIXIE_PERMISSION_GROUPS, FIXIE_PERMISSION_LABEL, type ApartmentFixieView, type DeviceKind, type FixiePermission, type FixieSource } from "@stayfix/contracts";
import { cn } from "@stayfix/ui/lib/utils";
import { useState } from "react";

import { FOCUS_RING, LINK } from "@/components/shell/buttons";
import { GROUP_TITLE } from "@/components/shell/rows";

const FROM: Record<FixieSource, string> = { unit: "Set for this apartment", building: "From the building", property: "From the property", default: "Default" };
const DEVICE_OF = Object.fromEntries(Object.entries(DEVICE_PERMISSION).map(([k, p]) => [p, k])) as Partial<Record<FixiePermission, DeviceKind>>;

/**
 * The apartment's Fixie tab: what Fixie may do here on its own, grouped, each with where its value
 * comes from (this apartment, the building, the property, or the default). A lead of the
 * apartment's manager switches one here or resets it to what the layer above says; everyone else reads.
 */
export function FixieTab({ view, onSet, onRefundMax }: { view: ApartmentFixieView; onSet: (permission: FixiePermission, on: boolean | null) => Promise<void>; onRefundMax: (eur: number | null) => Promise<void> }) {
  const { rules, mayEdit } = view;
  return (
    <div className="flex flex-col gap-8 pt-2">
      <p className="m-0 text-base text-muted-foreground">
        What Fixie may do here on its own. Without a permission it hands the guest to a colleague.{!mayEdit && " Only a lead of this apartment's manager changes these."}
      </p>
      {FIXIE_PERMISSION_GROUPS.map((g) => (
        <section key={g.title} aria-label={g.title} className="flex flex-col gap-1">
          <h3 className={cn(GROUP_TITLE, "m-0 mb-2")}>{g.title}</h3>
          <ul className="m-0 flex list-none flex-col p-0">
            {g.permissions.map((p) => {
              const device = DEVICE_OF[p];
              const missing = !!device && !rules.devices.some((d) => d.kind === device);
              const value = rules.permissions[p];
              return (
                <li key={p} className="grid min-h-12 grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-b border-border py-2">
                  <span className="flex min-w-0 flex-col">
                    <span className="text-base">{FIXIE_PERMISSION_LABEL[p]}</span>
                    {!missing && (
                      <span className="text-sm text-muted-foreground">
                        {FROM[value.from]}
                        {mayEdit && value.from === "unit" && (
                          <>
                            {" · "}
                            <button type="button" className={cn(LINK, "text-sm")} onClick={() => void onSet(p, null)}>
                              Reset
                            </button>
                          </>
                        )}
                      </span>
                    )}
                    {p === "refunds" && value.on && <RefundMax view={view} onSave={onRefundMax} />}
                  </span>
                  {missing ? <span className="text-sm text-muted-foreground">No such device here</span> : <Switch label={FIXIE_PERMISSION_LABEL[p]} on={value.on} disabled={!mayEdit} onChange={(on) => void onSet(p, on)} />}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {view.changes.length > 0 && (
        <section aria-label="Changes" className="flex flex-col gap-2">
          <h3 className={cn(GROUP_TITLE, "m-0")}>Changes</h3>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
            {view.changes.map((c, i) => (
              <li key={`${c.at}-${i}`} className="flex gap-3">
                <span className="w-36 shrink-0 text-muted-foreground tabular-nums">{new Date(c.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                <span>
                  {c.text} <span className="text-muted-foreground">· {c.who}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Switch({ label, on, disabled, onChange }: { label: string; on: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <span className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">{on ? "On" : "Off"}</span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!on)}
        className={cn("relative h-6 w-10 shrink-0 cursor-pointer rounded-full transition-colors disabled:cursor-default disabled:opacity-60", on ? "bg-primary enabled:hover:bg-primary/85" : "bg-input enabled:hover:bg-muted-foreground/40", FOCUS_RING)}
      >
        <span aria-hidden="true" className={cn("absolute top-1 size-4 rounded-full bg-background transition-[left]", on ? "left-5" : "left-1")} />
      </button>
    </span>
  );
}

/** The most Fixie refunds alone: empty is the manager's limit, as before. */
function RefundMax({ view, onSave }: { view: ApartmentFixieView; onSave: (eur: number | null) => Promise<void> }) {
  const current = view.rules.refundMaxEur;
  const [text, setText] = useState(current.value === null ? "" : String(current.value));
  const save = () => {
    const n = text.trim() === "" ? null : Number.parseInt(text, 10);
    if (n !== null && (!Number.isFinite(n) || n <= 0)) return;
    if (n !== current.value) void onSave(n);
  };
  return (
    <label className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
      At most €
      <input
        type="number"
        min={1}
        inputMode="numeric"
        value={text}
        disabled={!view.mayEdit}
        placeholder="manager's limit"
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && save()}
        aria-label="The most Fixie refunds alone, in euros"
        className="h-8 w-36 rounded-lg border border-input bg-background px-2 text-foreground outline-none focus-visible:border-foreground/60 disabled:opacity-60"
      />
      {current.value !== null && current.from !== "unit" && <span>{FROM[current.from]}</span>}
    </label>
  );
}
