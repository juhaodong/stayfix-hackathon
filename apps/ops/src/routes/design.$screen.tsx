import { createFileRoute, redirect } from "@tanstack/react-router";

import { ApartmentDesignFrame } from "@/components/apartments/design-frames";
import { ApartmentDetailFrame } from "@/components/apartments/detail-frames";
import { DesignFrame } from "@/components/case-group/design-frames";
import { BoardDesignFrame } from "@/components/jobs/design-frames";
import { PlaybookDesignFrame } from "@/components/playbooks/design-frames";
import { FIXTURES } from "@/lib/api";

/**
 * The design harness: one design frame, drawn alone by the
 * real components from `?fixture=design-<screen>`, at the mock's own size, outside the shell. Only
 * with fixtures (`VITE_FIXTURES=1`): otherwise it goes to the console's start.
 */
export const Route = createFileRoute("/design/$screen")({
  beforeLoad: () => {
    if (!FIXTURES) throw redirect({ to: "/" });
  },
  component: Harness,
});

function Harness() {
  const { screen } = Route.useParams();
  return (
    <div className="min-h-screen bg-shell text-foreground">
      {screen.startsWith("T") ? (
        <PlaybookDesignFrame screen={screen} />
      ) : /^A[12]$/.test(screen) ? (
        <ApartmentDesignFrame screen={screen} />
      ) : /^A[3-7]/.test(screen) ? (
        <ApartmentDetailFrame screen={screen} />
      ) : /^B[46]-/.test(screen) ? (
        <BoardDesignFrame screen={screen} />
      ) : (
        <DesignFrame screen={screen} />
      )}
    </div>
  );
}
