/** Loading: grey lines where the cases go, no card. */
export function BoardLoading() {
  return (
    <div role="status" aria-label="Loading the board" className="flex flex-col gap-8 pt-4">
      {[
        ["52%", "78%"],
        ["44%", "70%"],
        ["36%", "62%"],
        ["48%", "56%"],
      ].map(([a, b]) => (
        <div key={a} className="flex flex-col gap-3">
          <span className="h-4 rounded-lg bg-muted" style={{ width: a }} />
          <span className="h-3 rounded-md bg-shell" style={{ width: b }} />
        </div>
      ))}
    </div>
  );
}

/** The board could not load and there is nothing older to show. */
export function BoardError({ message, retrying, onRetry }: { message: string; retrying: boolean; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-2 pt-24 pb-10">
      <span className="text-lg leading-tight font-bold tracking-[-0.02em]">The board did not load</span>
      <span className="max-w-[440px] text-muted-foreground">{message}</span>
      <button type="button" onClick={onRetry} disabled={retrying} className="min-h-11 cursor-pointer text-base font-medium text-primary underline disabled:opacity-60">
        {retrying ? "Trying again…" : "Try again"}
      </button>
    </div>
  );
}

/** No cases at all (or none under the filter the menu names): the title only. */
export function BoardEmpty({ title = "No cases yet" }: { title?: string }) {
  return (
    <div className="flex flex-col gap-2 pt-24 pb-10">
      <span className="text-lg leading-tight font-bold tracking-[-0.02em]">{title}</span>
    </div>
  );
}

/**
 * Nothing needs the viewer: said where the first case would be, on the panel (no tinted card). It
 * never says every case is handled while jobs below have nobody yet: it says how many (`untaken`,
 * from the api); on one team's board it says that instead of "Nothing needs you". Only
 * facts: how many jobs have nobody, how many cases Fixie closed alone today.
 */
export function BoardCalm({ solvedByFixie, mine = false, untaken = 0, teamName }: { solvedByFixie: number; mine?: boolean; untaken?: number; teamName?: string }) {
  const jobs = `${untaken} ${untaken === 1 ? "job" : "jobs"}`;
  const closed = !mine && solvedByFixie > 0 ? `Today Fixie closed ${solvedByFixie} ${solvedByFixie === 1 ? "case" : "cases"} alone.` : "";
  if (teamName && untaken > 0)
    return (
      <Calm title={`${jobs} of ${teamName} ${untaken === 1 ? "has" : "have"} nobody yet.`} />
    );
  if (untaken > 0) return <Calm title="Nothing needs you" line={`${jobs} ${untaken === 1 ? "has" : "have"} nobody yet.${closed ? ` ${closed}` : ""}`} />;
  // Under "Mine" (or a team) there are cases below, none of them needs the viewer: it says only
  // that, not how everyone's cases go.
  return <Calm title="Nothing needs you" line={closed || undefined} />;
}

function Calm({ title, line }: { title: string; line?: string }) {
  return (
    <div className="flex flex-col gap-2 py-5">
      <span className="text-lg leading-tight font-bold tracking-[-0.02em]">{title}</span>
      {line && <span className="text-muted-foreground">{line}</span>}
    </div>
  );
}
