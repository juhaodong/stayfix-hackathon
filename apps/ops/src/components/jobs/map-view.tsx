import type { JobCard as Job, JobsView, MapBuilding, TechnicianOnMap } from "@stayfix/contracts";
import { CloseIcon } from "@stayfix/ui/compound/icon";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { cn } from "@stayfix/ui/lib/utils";
import { lazy, Suspense } from "react";

import { IB } from "@/components/case-group/ui";
import { FOCUS_RING } from "@/components/shell/buttons";
import { Status } from "@/components/shell/status";

import { CITY_MAPS, fallbackMap, frameOf, type LngLat } from "./city-maps";
import { JobCard } from "./job-card";
import { buildingSummary, dueLabel, inBuildingOrder, since } from "./jobs";
import { useStreetMap } from "./street-index";

const StreetMap = lazy(() => import("./street-map"));

/** Older than this, a position says when it was last seen. */
const STALE_MS = 10 * 60_000;

type Props = {
  view: JobsView;
  jobs: Job[];
  city: string;
  building: string | null;
  onBuilding: (id: string | null) => void;
  showTechnicians: boolean;
  now: Date;
  openCaseId?: string;
  onOpen: (job: Job) => void;
  onTake: (job: Job) => void;
  takingId: string | null;
};

/**
 * Map: the same jobs on a drawing of one city. A marker per building says how many jobs and
 * the one thing that matters most there; it turns dark when something there is late or urgent with
 * nobody on it. Choosing a building lists its jobs beside the map as the same cards, and who is there
 * or on the way. Technicians who share their location show as their photo, a dashed line to the
 * building of the job they are heading to, muted when they have no job. A city with street tiles
 * (`street-map.tsx`) is drawn as a street map; the others keep the drawing.
 */
export function MapView({ view, jobs, city, building, onBuilding, showTechnicians, now, openCaseId, onOpen, onTake, takingId }: Props) {
  const buildings = view.buildings.filter((b) => b.city === city);
  const map = CITY_MAPS[city] ?? fallbackMap(buildings);
  const f = frameOf(map);
  const jobsAt = (b: MapBuilding) => jobs.filter((j) => j.place.buildingId === b.id);
  const ranked = [...buildings].sort((a, b) => {
    const [sa, sb] = [buildingSummary(jobsAt(a)), buildingSummary(jobsAt(b))];
    return Number(sb.urgent) - Number(sa.urgent) || sb.forYou - sa.forYou || sb.count - sa.count;
  });
  // `building`: the one chosen (in the address), "none" when its list was closed, else the most pressing.
  const chosen = building === "none" ? null : (buildings.find((b) => b.id === building) ?? ranked[0] ?? null);
  const techs = showTechnicians ? view.technicians.filter((t) => buildings.some((b) => b.id === t.atBuildingId || b.id === t.job?.buildingId) || inside(map.bounds, t)) : [];
  const pts = (line: LngLat[]) => line.map(([lng, lat]) => `${f.x(lng).toFixed(1)},${f.y(lat).toFixed(1)}`).join(" ");
  const sharing = techs.length;

  // The street map, when the city has tiles: the markers follow its view (moved, zoomed, resized).
  const street = useStreetMap(city);
  const { cityKey, onView, on: onStreet } = street;
  /** Where a point is: on the street map in pixels, on the drawing as a share of its frame. */
  const pos = (lat: number, lng: number) => {
    const p = street.project(lat, lng);
    if (p) return { left: `${p.x}px`, top: `${p.y}px` };
    return { left: `${(f.x(lng) / f.width) * 100}%`, top: `${(f.y(lat) / f.height) * 100}%` };
  };
  const heading = (t: TechnicianOnMap) => (t.job?.buildingId && t.job.buildingId !== t.atBuildingId ? buildings.find((b) => b.id === t.job!.buildingId) : undefined);

  const markers = (
    <>
      {techs
        .filter((t) => !t.atBuildingId)
        .map((t) => (
          <Technician key={t.staffId} t={t} now={now} style={pos(t.lat, t.lng)} />
        ))}
      {spotsOf(buildings).map((spot) => (
        <div key={spot[0]!.id} style={pos(spot[0]!.lat, spot[0]!.lng)} className="absolute flex -translate-x-1/2 -translate-y-full flex-col items-center">
          <div className="flex flex-col items-center gap-1">
            {spot.map((b) => {
              const s = buildingSummary(jobsAt(b));
              const here = techs.filter((t) => t.atBuildingId === b.id);
              const selected = chosen?.id === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onBuilding(b.id)}
                  className={cn(
                    "pointer-events-auto flex cursor-pointer flex-col gap-1 rounded-2xl border px-3 py-2 text-left text-sm whitespace-nowrap",
                    s.urgent ? "border-foreground bg-foreground text-background hover:bg-foreground/85" : "border-foreground/20 bg-background hover:bg-muted",
                    selected && "ring-2 ring-foreground ring-offset-2 ring-offset-background",
                    FOCUS_RING,
                  )}
                >
                  <span className="flex items-center gap-2">
                    <span className="font-semibold">{b.name}</span>
                    <span className={s.urgent ? "text-background/80" : "text-muted-foreground"}>
                      {s.count} {s.count === 1 ? "job" : "jobs"}
                    </span>
                    <PeopleOn jobs={jobsAt(b)} urgent={s.urgent} />
                  </span>
                  {(s.forYou > 0 || s.fact) && (
                    <span className="flex items-center gap-2">
                      {s.forYou > 0 && <Status tone="attention">{s.forYou} to pick up</Status>}
                      {s.fact && <span className={s.urgent ? "" : "text-muted-foreground"}>{s.fact}</span>}
                    </span>
                  )}
                  {here.length > 0 && (
                    <span className="flex items-center gap-1">
                      {here.map((t) => (
                        <PersonAvatar key={t.staffId} name={t.name} title={`${t.name}, at the building`} className="size-6" />
                      ))}
                      <span className={s.urgent ? "text-background/80" : "text-muted-foreground"}>at the building</span>
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <span aria-hidden="true" className="h-3 w-0 border-l-2 border-foreground" />
          <span aria-hidden="true" className="-mt-1 size-3 rounded-full border-2 border-background bg-foreground" />
        </div>
      ))}
    </>
  );

  return (
    <div className="flex min-h-[520px] min-w-0 flex-1 gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="relative min-h-0 flex-1 overflow-hidden rounded-[20px] border border-border bg-muted/40 [container-type:size]">
          {cityKey ? (
            <>
              <Suspense fallback={null}>
                <StreetMap key={cityKey} cityKey={cityKey} bounds={map.bounds} onView={onView} />
              </Suspense>
              {onStreet && (
                <div className="pointer-events-none absolute inset-0 z-[1]">
                  <svg className="absolute inset-0 size-full" aria-hidden="true">
                    {techs.map((t) => {
                      const to = heading(t);
                      if (!to) return null;
                      const [a, b] = [street.project(t.lat, t.lng)!, street.project(to.lat, to.lng)!];
                      return <line key={t.staffId} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="stroke-foreground" strokeWidth={2} strokeDasharray="6 6" />;
                    })}
                  </svg>
                  {markers}
                </div>
              )}
            </>
          ) : (
            <div className="absolute inset-0 m-auto" style={{ aspectRatio: `${f.width} / ${f.height}`, width: `min(100cqw, calc(100cqh * ${f.width} / ${f.height}))` }}>
              <svg viewBox={`0 0 ${f.width} ${f.height}`} className="base absolute inset-0 size-full" aria-hidden="true">
                {map.parks.map((p, i) => (
                  <polygon key={i} points={pts(p)} className="fill-muted" />
                ))}
                {map.water.map((w, i) => (
                  <polyline key={i} points={pts(w.line)} fill="none" className="stroke-input" strokeWidth={w.wide ? 14 : 8} strokeLinejoin="round" strokeLinecap="round" />
                ))}
                {map.roads.map((r, i) => (
                  <polyline key={i} points={pts(r)} fill="none" className="stroke-background" strokeWidth={6} strokeLinejoin="round" strokeLinecap="round" />
                ))}
                {techs.map((t) => {
                  const to = heading(t);
                  return to ? <line key={t.staffId} x1={f.x(t.lng)} y1={f.y(t.lat)} x2={f.x(to.lng)} y2={f.y(to.lat)} className="stroke-foreground" strokeWidth={2} strokeDasharray="6 6" /> : null;
                })}
              </svg>
              {map.labels.map((l) => (
                <span key={l.name} aria-hidden="true" style={pos(l.at[1], l.at[0])} className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 text-sm whitespace-nowrap text-muted-foreground">
                  {l.name}
                </span>
              ))}
              {markers}
            </div>
          )}
          {showTechnicians && (
            <p className="absolute bottom-3 left-3 z-[2] rounded-xl border border-border bg-background px-3 py-2 text-sm text-muted-foreground">
              {sharing ? `${sharing} ${sharing === 1 ? "technician shares" : "technicians share"} where they are: your teams' people and whoever works your jobs.` : "Nobody of your teams or on your jobs shares where they are."}
            </p>
          )}
        </div>
      </div>
      {chosen && <BuildingList b={chosen} onClose={() => onBuilding("none")} jobs={[...jobsAt(chosen)].sort(inBuildingOrder)} techs={techs.filter((t) => t.atBuildingId === chosen.id || (t.job?.buildingId === chosen.id && !t.atBuildingId))} now={now} openCaseId={openCaseId} onOpen={onOpen} onTake={onTake} takingId={takingId} />}
    </div>
  );
}

const inside = (b: { west: number; east: number; north: number; south: number }, p: { lat: number; lng: number }) => p.lng >= b.west && p.lng <= b.east && p.lat <= b.north && p.lat >= b.south;

/** A technician on the way or free: photo, name, and the job with its time, or "No job now"; when stale, since when. */
function Technician({ t, now, style }: { t: TechnicianOnMap; now: Date; style: { left: string; top: string } }) {
  const stale = now.getTime() - new Date(t.at).getTime() > STALE_MS;
  const line = t.job ? `${t.job.key}${t.job.eta ? ` · ETA ${dueLabel(t.job.eta, now)}` : ""}` : "No job now";
  return (
    <div style={style} className={cn("absolute flex -translate-x-4 -translate-y-1/2 items-center gap-2", !t.job && "opacity-60")}>
      <PersonAvatar name={t.name} className={cn("size-8 rounded-full ring-2 ring-offset-2 ring-offset-background", t.job ? "ring-foreground" : "ring-border")} />
      <span className="flex flex-col rounded-xl border border-border bg-background px-2 py-1 text-sm whitespace-nowrap">
        <span className="font-medium">{t.name}</span>
        <span className="text-muted-foreground">
          {line}
          {stale && ` · Last seen ${since(t.at, now)} ago`}
        </span>
      </span>
    </div>
  );
}

/** Buildings within 60 m of a spot's first building share its marker column, so none covers another. */
function spotsOf(buildings: MapBuilding[]): MapBuilding[][] {
  const spots: MapBuilding[][] = [];
  for (const b of buildings) {
    const spot = spots.find(([first]) => metresBetween(first!, b) <= SPOT_METRES);
    if (spot) spot.push(b);
    else spots.push([b]);
  }
  return spots;
}

const SPOT_METRES = 60;

/** Equirectangular distance: exact enough within a city. */
function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const x = (b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return Math.hypot(x, y) * 6_371_000;
}

/** Beside the map: the chosen building's jobs as the same cards, and who is there or on the way. */
function BuildingList({ b, jobs, techs, now, openCaseId, onOpen, onTake, takingId, onClose }: { b: MapBuilding; jobs: Job[]; techs: TechnicianOnMap[]; now: Date; openCaseId?: string; onOpen: (j: Job) => void; onTake: (j: Job) => void; takingId: string | null; onClose: () => void }) {
  const where = b.area ? [b.area, b.apartments !== undefined ? `${b.apartments} ${b.apartments === 1 ? "apartment" : "apartments"}` : null].filter(Boolean).join(" · ") : b.address;
  return (
    <aside aria-label={`Jobs at ${b.name}`} className="flex w-[384px] shrink-0 flex-col gap-3 overflow-y-auto rounded-[20px] border border-border p-4 [scrollbar-width:none] max-[1279px]:w-80">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold">{b.name}</h3>
          <p className="text-sm text-muted-foreground">
            {where} · {jobs.length} {jobs.length === 1 ? "job" : "jobs"}
          </p>
        </div>
        <button type="button" aria-label={`Close the list of ${b.name}`} title="Close" className={IB} onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      {techs.length > 0 && (
        <div className="flex flex-col gap-2 border-b border-border pb-3">
          <p className="text-sm text-muted-foreground">At the building or on the way</p>
          {techs.map((t) => (
            <p key={t.staffId} className="flex items-center gap-2 text-sm">
              <PersonAvatar name={t.name} className="size-6" />
              <span>{t.name}</span>
              <span className="text-muted-foreground">
                {/* Here: which job; on the way: when they arrive. */}
                · {t.atBuildingId === b.id ? `here${t.job ? ` · ${t.job.key}` : ""}` : `on the way${t.job?.eta ? ` · ETA ${dueLabel(t.job.eta, now)}` : t.job ? ` · ${t.job.key}` : ""}`}
              </span>
            </p>
          ))}
        </div>
      )}
      {jobs.map((j) => (
        <JobCard key={j.id} job={j} now={now} open={!!j.case && j.case.id === openCaseId} showTeam showState onOpen={onOpen} onTake={onTake} taking={takingId === j.id} />
      ))}
      {jobs.length === 0 && <p className="text-sm text-muted-foreground">No open jobs here.</p>}
      {techs.length === 0 && jobs.length > 0 && <p className="text-sm text-muted-foreground">Nobody is here or on the way.</p>}
    </aside>
  );
}

/** Faces on a building's pin shown before "+N". */
const FACES = 3;

/** Who has the building's jobs, stacked: at most three faces, "+N" for the rest, a dashed ring when a job has nobody yet. */
function PeopleOn({ jobs, urgent }: { jobs: Job[]; urgent: boolean }) {
  const people = [...new Set(jobs.flatMap((j) => (j.assignee ? [j.assignee] : [])))];
  const nobody = jobs.some((j) => !j.assignee);
  if (!people.length && !nobody) return null;
  const more = people.length - FACES;
  return (
    <span className="flex items-center" aria-label={[...people, ...(nobody ? ["Nobody yet"] : [])].join(", ")}>
      {people.slice(0, FACES).map((name, i) => (
        <PersonAvatar key={name} name={name} title={name} className={cn("size-6 ring-2", urgent ? "ring-foreground" : "ring-background", i > 0 && "-ml-2")} />
      ))}
      {more > 0 && <span className={cn("ml-1 text-xs tabular-nums", urgent ? "text-background/80" : "text-muted-foreground")}>+{more}</span>}
      {nobody && <span title="Nobody yet" className={cn("size-6 shrink-0 rounded-full border border-dashed", urgent ? "border-background/60" : "border-input", people.length > 0 && "ml-1")} />}
    </span>
  );
}
