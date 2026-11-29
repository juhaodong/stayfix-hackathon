import type { OwnerPlanView, OwnerUnitView } from "@stayfix/contracts";
import { CheckCircleIcon, DoorIcon, MapPinIcon, RepairIcon, UserIcon } from "@stayfix/ui/compound/icon";
import { Card, CardContent } from "@stayfix/ui/core/components/ui/card";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { api, retryWhileUnreachable, type SignedIn } from "@/lib/api";

import { PlanDialog } from "./plan-dialog";

import { dateAt, STATUS_WORD } from "./words";


/**
 * One apartment. It explains itself: free tonight after a move says why in its
 * sentence, and "2 open" opens, in place, what is open there, with the words of "Recent work".
 */
export function ApartmentCard({ u, me }: { u: OwnerUnitView; me?: SignedIn }) {
  const [open, setOpen] = useState(false);
  const [fixieOpen, setFixieOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  // The floor plan, read-only: the button shows only when there is one.
  const planQuery = useQuery({ queryKey: ["owner-plan", me?.id, u.code], queryFn: () => api<OwnerPlanView>(`/owners/${me!.id}/apartments/${u.code}/plan`, { as: me }), enabled: !!me, retry: retryWhileUnreachable });
  const plan = planQuery.data;
  const list = u.open ?? [];
  return (
    <Card>
      <CardContent className="flex h-full flex-col gap-4 text-sm">
        <div className="flex flex-col gap-1">
          <p className="text-base font-medium">{u.name}</p>
          <p className="text-muted-foreground">{u.code}</p>
        </div>
        <div className="flex flex-col gap-1 text-muted-foreground">
          <p>{u.address}</p>
          <p>Managed by {u.managedBy}</p>
        </div>
        <div className="mt-auto flex flex-col gap-1">
          <p className="flex items-start gap-2">
            {u.occupied ? <UserIcon className="shrink-0 text-muted-foreground" /> : <DoorIcon className="shrink-0 text-muted-foreground" />}
            <span className="leading-6">{u.note ?? (u.occupied ? (u.checkedInAt ? `Guests checked in ${dateAt(u.checkedInAt, u.timeZone)}` : "Guests in") : "Free tonight")}</span>
          </p>
          <p className="text-muted-foreground">{u.nextArrival ? `Next arrival ${dateAt(u.nextArrival, u.timeZone)}` : "No arrival booked"}</p>
          {/* Its own line: the arrival with its time and the count never squeeze each other on a narrow card. */}
          {u.openIssues > 0 && (
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              disabled={list.length === 0}
              className="-ml-2 flex h-8 items-center gap-1 self-start rounded-lg px-2 whitespace-nowrap outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none"
            >
              <RepairIcon className="text-muted-foreground" /> {u.openIssues} open
            </button>
          )}
          {plan && plan.floors.length > 0 && (
            <button
              type="button"
              onClick={() => setPlanOpen(true)}
              className="-ml-2 flex h-8 items-center gap-1 self-start rounded-lg px-2 whitespace-nowrap outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <MapPinIcon className="text-muted-foreground" /> Floor plan
            </button>
          )}
          {(u.fixie?.length ?? 0) > 0 && (
            <button
              type="button"
              aria-expanded={fixieOpen}
              onClick={() => setFixieOpen(!fixieOpen)}
              className="-ml-2 flex h-8 items-center gap-1 self-start rounded-lg px-2 whitespace-nowrap outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <CheckCircleIcon className="text-muted-foreground" /> What Fixie may do here
            </button>
          )}
          {planQuery.isError && (
            <p className="flex items-center gap-2 text-muted-foreground">
              The floor plan didn't load.
              <button type="button" onClick={() => void planQuery.refetch()} className="cursor-pointer rounded-lg px-1 text-foreground underline underline-offset-[3px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                Try again
              </button>
            </p>
          )}
          {fixieOpen && u.fixie && (
            <dl className="m-0 flex flex-col gap-3 pt-2">
              {u.fixie.map((g) => (
                <div key={g.group} className="flex flex-col gap-1">
                  <dt className="font-medium">{g.group}</dt>
                  {g.items.map((i) => (
                    <dd key={i.label} className="m-0 flex items-start justify-between gap-4">
                      <span className="min-w-0">{i.label}</span>
                      <span className="shrink-0 text-muted-foreground">{i.on ? "Yes" : "No, a colleague does it"}</span>
                    </dd>
                  ))}
                </div>
              ))}
            </dl>
          )}
          {open && list.length > 0 && (
            <ul className="flex flex-col gap-2 pt-2">
              {list.map((x) => (
                <li key={x.key} className="flex items-start justify-between gap-4">
                  <span className="min-w-0">{x.title}</span>
                  <span className="shrink-0 text-muted-foreground">{STATUS_WORD[x.status]}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
      {plan && <PlanDialog plan={plan} managedBy={u.managedBy} open={planOpen} onClose={() => setPlanOpen(false)} />}
    </Card>
  );
}
