import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { Switch } from "@stayfix/ui/core/components/ui/switch";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { QuietButton, Section } from "@/components/ui";
import { useLocationSharing } from "@/lib/location";
import { signIn, useMe } from "@/lib/session";

export const Route = createFileRoute("/me")({ component: MePage });

const ago = (iso: string) => {
  const min = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
  return min < 1 ? "just now" : `${min} min ago`;
};

function MePage() {
  const who = useMe()!;
  const qc = useQueryClient();
  const location = useLocationSharing();
  const state = !location.sharing
    ? "Nobody sees where you are."
    : !location.onDuty
      ? "Off duty now: nothing is shared."
      : location.onTheWay
        ? "On your way to a guest: your team and that guest see you until you start the work."
        : "Your team sees you while you are on duty.";
  return (
    <div className="flex flex-col gap-8 px-6 pt-8 pb-8">
      <div className="flex items-center gap-3">
        <PersonAvatar name={who.name} className="size-12" />
        <div className="flex flex-col">
          <h1 className="text-lg font-semibold">{who.name}</h1>
          <span className="text-sm text-muted-foreground">{who.team ?? who.type}</span>
        </div>
      </div>
      <Section title="Location">
        <div className="flex items-start justify-between gap-4">
          <span className="flex flex-col gap-1">
            <span id="share-location" className="text-base">
              Share my location while on duty
            </span>
            <span className="text-sm text-muted-foreground">Your team and its leads see you while you are on duty or have a job. A guest sees you only after you tap “On my way” for their job, until you start the work, the job is cancelled or given to someone else, or an hour after the time you gave (three hours at most). Owners never do. Only the latest position is kept.</span>
          </span>
          <Switch aria-labelledby="share-location" checked={location.sharing} disabled={location.set.isPending} onCheckedChange={(on) => location.set.mutate(!!on)} />
        </div>
        <p className="text-sm text-muted-foreground">
          {state}
          {location.sharing && location.at ? ` Last sent ${ago(location.at)}.` : ""}
        </p>
      </Section>
      <QuietButton
        className="w-fit"
        onClick={() => {
          qc.clear();
          signIn(null);
        }}
      >
        Switch person
      </QuietButton>
    </div>
  );
}
