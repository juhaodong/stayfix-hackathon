import { cn } from "@stayfix/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { CaseGroup } from "./case-group";
import { Composer } from "./chat";
import { AudienceMenu, AvatarStack, MembersTip, PeopleMenu } from "./people";
import { caseApartmentQuery, caseDocumentsQuery, caseStayQuery, caseViewQuery, caseWorkQuery, documentQuery } from "./queries";
import { apartmentPlanQuery } from "@/components/apartments/queries";

import { ApartmentPlace, ApartmentPlan, ApartmentTeams, DocsTab, History, NextJobs, PaperSheet, PlaybookSection, StayTab, TAB_BODY, TeamNotes, TeamTabs, WorkDecision, WorkSteps, type TeamTab } from "./team-panel";
import { OnlyYourTeam, QB, TEAM_SURFACE, TEXT } from "./ui";

/**
 * The group design's frames, each drawn by the real components
 * from the design fixtures, at the mock's own size: G1 and G2 the panel (`.m` in the mock, the
 * group list beside it is not ours), G3 the team panel's cards at 480px. `[data-frame]` is what is
 * compared. The cards that show a part of a tab further down (1b, 2, 9) draw that part alone.
 */
const CASE = "case_wifi";

/** The group panel as the console's right panel draws it: the card, the given size. */
function PanelFrame({ w, h, children }: { w: number; h: number; children: ReactNode }) {
  return (
    <div data-frame="" style={{ width: w, height: h }} className="flex flex-col overflow-hidden rounded-2xl border border-border bg-background">
      {children}
    </div>
  );
}

/** One of the team panel's cards: 480px, the team's grey, the tab bar when the card shows one. */
function Card({ tab, papers = 1, children }: { tab?: TeamTab; papers?: number; children: ReactNode }) {
  return (
    <div data-frame="" className={cn("w-[477.33px] overflow-hidden rounded-2xl border border-border", TEAM_SURFACE, TEXT)}>
      {tab && <TeamTabs tab={tab} onTab={() => undefined} onClose={() => undefined} papersForYou={papers} withStay inset="card" />}
      <div className={TAB_BODY.card}>{children}</div>
    </div>
  );
}

function Loaded<T>({ data, children }: { data: T | undefined; children: (d: T) => ReactNode }) {
  return data === undefined ? null : <>{children(data)}</>;
}

export function DesignFrame({ screen }: { screen: string }) {
  const view = useQuery(caseViewQuery(CASE)).data;
  const work = useQuery({ ...caseWorkQuery(CASE), enabled: screen.startsWith("G3-") }).data;
  const docs = useQuery({ ...caseDocumentsQuery(CASE), enabled: screen === "G3-3" }).data;
  const paper = useQuery({ ...documentQuery("doc_refund"), enabled: screen === "G3-4" }).data;
  const stay = useQuery({ ...caseStayQuery(CASE), enabled: screen === "G3-7" }).data;
  const apt = useQuery({ ...caseApartmentQuery(CASE), enabled: screen === "G3-8" || screen === "G3-8-plan" || screen === "G3-9" }).data;
  const now = new Date();
  const guestFirst = view?.guest?.firstName ?? null;

  switch (screen) {
    case "G1":
      return (
        <PanelFrame w={1504} h={1076}>
          <CaseGroup caseId={CASE} />
        </PanelFrame>
      );
    case "G2":
      return (
        <PanelFrame w={1044} h={876}>
          <CaseGroup caseId={CASE} />
        </PanelFrame>
      );
    case "G3-1":
      return (
        <Loaded data={work}>
          {(w) => (
            <Card tab="work">
              <OnlyYourTeam />
              <WorkDecision callout={w.callouts[0]!} />
              <WorkSteps work={w} guestFirst={guestFirst} />
            </Card>
          )}
        </Loaded>
      );
    case "G3-1b":
      return <Loaded data={work}>{(w) => <Card>{<PlaybookSection progress={w.playbook} guestFirst={guestFirst} />}</Card>}</Loaded>;
    case "G3-2":
      return (
        <Loaded data={work}>
          {(w) => (
            <Card>
              <NextJobs work={w} />
              <TeamNotes notes={w.teamNotes} mentions={view?.composer.mentions} boxSurface="background" />
              <History items={w.history} />
            </Card>
          )}
        </Loaded>
      );
    case "G3-3":
      return <Loaded data={docs}>{(d) => <CardTab tab="docs">{<DocsTab docs={d} inset="card" />}</CardTab>}</Loaded>;
    case "G3-4":
      return <Loaded data={paper}>{(p) => <CardTab tab="docs">{<PaperSheet doc={p} guestFirst={guestFirst} inset="card" />}</CardTab>}</Loaded>;
    case "G3-5":
      return (
        <Loaded data={view}>
          {(v) => (
            <div data-frame="" className="flex w-[477.33px] flex-col items-end gap-4 bg-shell text-base/[1.6]">
              <AvatarStack members={v.members} />
              <MembersTip members={v.members} />
              <PeopleMenu view={v} />
            </div>
          )}
        </Loaded>
      );
    case "G3-6":
      return (
        <div data-frame="" className="flex w-[477.33px] flex-col gap-4 bg-shell text-base/[1.6]">
          <AudienceMenu audience="everyone" guestFirst={guestFirst ?? "Anna"} />
          <Composer
            audience="everyone"
            text="@Fixie can you tell Anna what happens next?"
            onText={() => undefined}
            sendLabel="Send to Anna"
            extra={
              <button type="button" className={QB}>
                @Tom
              </button>
            }
          />
          <Composer audience="private" text="Is the router still under warranty?" onText={() => undefined} sendLabel="Send to Anna" />
        </div>
      );
    case "G3-7":
      return <Loaded data={stay}>{(s) => (view?.guest ? <CardTab tab="stay">{<StayTab stay={s} guest={view.guest} inset="card" />}</CardTab> : null)}</Loaded>;
    case "G3-8":
      return (
        <Loaded data={apt}>
          {(a) => (
            <Card tab="apartment">
              <OnlyYourTeam />
              <ApartmentPlace apt={a} now={now} />
            </Card>
          )}
        </Loaded>
      );
    case "G3-8-plan":
      // Not a design frame: the team panel's Plan section for its own screenshots.
      return (
        <Loaded data={apt}>
          {(a) => (
            <Card tab="apartment">
              <PlanSection code={a.code} />
            </Card>
          )}
        </Loaded>
      );
    case "G3-9":
      return <Loaded data={apt}>{(a) => <Card>{<ApartmentTeams apt={a} />}</Card>}</Loaded>;
    default:
      return <p className="p-8">No design frame “{screen}”.</p>;
  }
}

/** A card whose tab draws its own body (Documents, Stay): the tab bar, then the tab as the panel draws it. */
function CardTab({ tab, children }: { tab: TeamTab; children: ReactNode }) {
  return (
    <div data-frame="" className={cn("w-[477.33px] overflow-hidden rounded-2xl border border-border", TEAM_SURFACE, TEXT)}>
      <TeamTabs tab={tab} onTab={() => undefined} onClose={() => undefined} papersForYou={1} withStay inset="card" />
      {children}
    </div>
  );
}

function PlanSection({ code }: { code: string }) {
  const plan = useQuery(apartmentPlanQuery(code)).data;
  return plan ? <ApartmentPlan plan={plan} /> : null;
}
