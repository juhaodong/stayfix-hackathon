import { createFileRoute } from "@tanstack/react-router";

import { PersonDayPage } from "@/components/people/person-day";

/** A person's day: `/people/tom?date=2026-11-28`, read only; Teams links to it. */
export const Route = createFileRoute("/people/$personId")({
  validateSearch: (s: Record<string, unknown>): { date?: string } => (typeof s.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? { date: s.date } : {}),
  component: Page,
});

function Page() {
  const { personId } = Route.useParams();
  const { date } = Route.useSearch();
  return <PersonDayPage personId={personId} date={date ?? new Date().toISOString().slice(0, 10)} />;
}
