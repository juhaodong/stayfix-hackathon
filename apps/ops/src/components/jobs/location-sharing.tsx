import type { Team } from "@stayfix/contracts";
import { LocateIcon } from "@stayfix/ui/compound/icon";
import { Switch } from "@stayfix/ui/core/components/ui/switch";
import { useQuery } from "@tanstack/react-query";

import { ICON_16, QB } from "@/components/case-group/ui";
import { ME } from "@/lib/api";
import { mayShareLocation, useLocationSharing } from "@/lib/location";
import { teamsQuery } from "@/lib/queries-docs";

/** The team whose leads would see a technician (theirs, by the signed-in person's id), for the words. */
export function useMyTeamName(): string {
  const { data } = useQuery({ ...teamsQuery, enabled: mayShareLocation });
  return (data ?? []).find((t: Team) => (t.people ?? []).some((p) => p.id === ME.id))?.name ?? "Your team";
}

/**
 * "Share my location while on duty" ("on duty" as everywhere
 * else in the console): the switch, who
 * sees it and when, and that it is off until they turn it on. Their own choice; nothing is kept as a
 * history. Off duty, a line says that nothing is shared.
 */
export function LocationSwitch({ teamName, sharing, onDuty, onChange, busy = false }: { teamName: string; sharing: boolean; onDuty: boolean; onChange: (on: boolean) => void; busy?: boolean }) {
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <span id="share-location" className="font-medium">
            Share my location while on duty
          </span>
          <span className="text-muted-foreground">{teamName} and its leads see where you are while you are on duty or have a job. A guest sees you only after you tap “On my way” for their job in the technician app, until you start the work, the job is cancelled or given to someone else, or an hour after the time you gave (three hours at most). Owners never do. No history is kept.</span>
        </div>
        <Switch aria-labelledby="share-location" checked={sharing} disabled={busy} onCheckedChange={(on) => onChange(!!on)} className="data-[size=default]:h-6 data-[size=default]:w-11 [&_[data-slot=switch-thumb]]:size-5 [&_[data-slot=switch-thumb]]:data-checked:translate-x-5" />
      </div>
      <p className="text-muted-foreground">{!sharing ? "Off until you turn it on." : onDuty ? "On: your team sees where you are now." : "Off duty now: nothing is shared."}</p>
    </div>
  );
}

/**
 * While a technician shares where they are: one line on top of what
 * they look at, with "Pause". Never a surprise that the team sees them.
 */
export function SharingBar({ teamName, onPause, busy = false }: { teamName: string; onPause: () => void; busy?: boolean }) {
  return (
    <div role="status" className="flex items-center gap-2 rounded-xl bg-muted px-3 py-2 text-sm">
      <LocateIcon style={ICON_16} />
      <span className="min-w-0 flex-1">Sharing your location with {teamName}</span>
      <button type="button" disabled={busy} onClick={onPause} className={QB}>
        Pause
      </button>
    </div>
  );
}

/** The bar for the signed-in technician, only while they share and are on duty. */
export function MySharingBar() {
  const location = useLocationSharing();
  const teamName = useMyTeamName();
  if (!mayShareLocation || !location.sharing || !location.onDuty) return null;
  return <SharingBar teamName={teamName} busy={location.set.isPending} onPause={() => location.set.mutate(false)} />;
}
