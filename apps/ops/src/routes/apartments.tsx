import { createFileRoute, Outlet, useChildMatches, useNavigate } from "@tanstack/react-router";

import { ApartmentsPanel } from "@/components/apartments/apartments-page";
import { PAGE_COLUMN } from "@/components/shell/panel";
import { usePanel } from "@/lib/panel";

export const Route = createFileRoute("/apartments")({ component: ApartmentsLayout });

function ApartmentsLayout() {
  return useChildMatches().length ? <Outlet /> : <Apartments />;
}

/**
 * Apartments: one city's apartments as a list or on its map, the
 * viewer's own city first, from `GET /apartments?city=` and `/apartments/cities`. A row opens its page.
 */
function Apartments() {
  const navigate = useNavigate();
  const panel = usePanel();
  return (
    <div className="flex flex-1 flex-col bg-background">
      <div className={`${PAGE_COLUMN} flex flex-col gap-4 pt-8 pb-12 text-sm leading-[1.5]`}>
        <ApartmentsPanel onOpen={(code) => void navigate({ to: "/apartments/$code", params: { code } })} onOpenCase={(id) => panel.openCase(id)} />
      </div>
    </div>
  );
}
