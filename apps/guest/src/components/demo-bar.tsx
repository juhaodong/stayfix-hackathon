import { useQuery } from "@tanstack/react-query";

import { leaveStay, sessionQuery } from "@/lib/session";

/** Above the phone, one slim line: whose app this is (guests never sign in) and the way back to the start page. */
export function DemoBar() {
  const { data } = useQuery(sessionQuery);
  return (
    <div className="flex w-full max-w-[420px] items-center gap-2 px-4 py-1.5 text-xs text-muted-foreground sm:px-0">
      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] tracking-wider uppercase">Demo</span>
      <span className="min-w-0 flex-1 truncate">{data ? `${data.stay.reservation.guestName} · ${data.stay.unit.name}` : "Choose who you are"}</span>
      {data !== undefined && (
        <button type="button" onClick={() => leaveStay()} className="shrink-0 cursor-pointer rounded-md border border-border bg-background px-2 py-1 text-xs font-medium text-foreground hover:bg-muted">
          Change guest
        </button>
      )}
    </div>
  );
}
