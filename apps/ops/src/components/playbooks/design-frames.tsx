import { flowOf, validatePlaybook, visitKey, type Playbook, type VisitSettings } from "@stayfix/playbook";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { PrimaryButton, QuietButton } from "@/components/shell/buttons";
import { Status, TEAM_ONLY_SURFACE } from "@/components/shell/status";
import { VisitJobCard } from "@/components/groups/my-job";
import { PersonDayPage } from "@/components/people/person-day";
import { wifiBefore, wifiDraft, wifiStats } from "@/fixtures/design/T1";
import { swapRouterVisit } from "@/fixtures/design/T3-job";
import { RefPage } from "@/routes/-ref/ref-page";

import { FlowList } from "./flow-list";
import { VisitSettingsForm } from "./visit-settings";

/**
 * The visit-booking frames of the Playbook design drawn alone:
 * T1, a person's draft of Wi-Fi not working with its "Book a visit" step and the step's settings.
 * The parts are the real ones; the draft lives in the frame.
 */
export function PlaybookDesignFrame({ screen }: { screen: string }) {
  // `[data-frame]` is what `audit:clickable --design` looks at.
  if (screen === "T1")
    return (
      <div data-frame="">
        <T1 />
      </div>
    );
  // T3: the technician's day (a page) and the group's job card with the visit, each as the design draws it.
  if (screen === "T3-day")
    return (
      <div data-frame="" className="flex min-h-screen flex-col bg-background">
        <PersonDayPage personId="tom" date="2026-11-28" />
      </div>
    );
  if (screen === "T3-job")
    return (
      <div data-frame="" className="w-[618px] bg-background">
        <VisitJobCard title="Swap the router" visit={swapRouterVisit} onStart={() => undefined} />
      </div>
    );
  return null;
}

/** A person's own draft on the flow: checked as it is typed; Publish waits until nothing is wrong. */
export function PersonDraftBar({ problems, onDiscard }: { problems: number; onDiscard: () => void }) {
  return (
    <div className={`mt-1 mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-border py-[10px] pr-3 pl-4 ${TEAM_ONLY_SURFACE}`}>
      <Status tone="open" size="sm">
        Draft
      </Status>
      <span className="min-w-0 flex-1 text-sm">
        Your changes · checked as you type
        {problems > 0 ? ` · ${problems === 1 ? "1 problem" : `${problems} problems`} to fix before publishing` : " · ready to publish"}
      </span>
      <QuietButton size="sm" onClick={onDiscard}>
        Discard
      </QuietButton>
      <PrimaryButton size="sm" disabled={problems > 0}>
        Publish
      </PrimaryButton>
    </div>
  );
}

function T1() {
  const navigate = useNavigate();
  const [draft, setDraft] = useState<Playbook>(wifiDraft);
  const job = draft.tickets.find((t) => t.id === "swap_router")!;
  const before = flowOf(wifiBefore, wifiStats);
  const flow = flowOf(draft, wifiStats);
  const changed = new Set(flow.nodes.filter((n) => JSON.stringify(n.lines) !== JSON.stringify(before.nodes.find((b) => b.key === n.key)?.lines)).map((n) => n.key));
  const added = new Set(flow.nodes.filter((n) => !before.nodes.some((b) => b.key === n.key)).map((n) => n.key));
  const setVisit = (visit: VisitSettings) => setDraft({ ...draft, tickets: draft.tickets.map((t) => (t.id === job.id ? { ...t, visit } : t)) });
  const selected = visitKey(job.id);
  return (
    <RefPage title="Wi-Fi not working" back={{ label: "Playbooks", onClick: () => void navigate({ to: "/playbooks" }) }} compact="flow">
      <PersonDraftBar problems={validatePlaybook(draft).length} onDiscard={() => setDraft(wifiDraft)} />
      <div className="@container">
        <div className="grid grid-cols-1 gap-6 @5xl:grid-cols-[minmax(0,1fr)_460px]">
          <FlowList flow={flow} selected={selected} onSelect={() => undefined} changed={changed} added={added} before={before} />
          <aside className="flex min-w-0 flex-col gap-4 border-t border-border pt-6 @5xl:border-t-0 @5xl:border-l @5xl:pt-0 @5xl:pl-6">
            <div className="flex flex-col">
              <span className="text-sm text-muted-foreground">Book a visit · for the job "{job.name}"</span>
              <h3 className="m-0 text-lg font-bold">How Fixie finds a time with the guest</h3>
            </div>
            {job.visit && <VisitSettingsForm job={{ ...job, visit: job.visit }} onChange={setVisit} />}
          </aside>
        </div>
      </div>
    </RefPage>
  );
}
