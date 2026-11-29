import type {
  ApartmentFixieView, BoardQuery, CaseList, FloorPlanEditView, FloorPlanView, ApartmentAccessView, ApartmentFilesView, ApartmentCalendar, ApartmentDetailsView, ApartmentRow, ApartmentTeamsView, ApartmentView, CityOption } from "@stayfix/contracts";
import { queryOptions } from "@tanstack/react-query";

import { api, retryWhileUnreachable } from "@/lib/api";

/**
 * The Apartments page's reads: one city's rows and the city
 * picker. Keys start with "apartments", which `/stream/ops` refetches on an apartment's events.
 */
const read = <T>(path: string) => ({ queryFn: ({ signal }: { signal: AbortSignal }) => api<T>(path, { signal }), retry: retryWhileUnreachable });

// Every city's rows refetch on any apartment event ("apartments" first in the key); narrowing it to the
// event's `refs.unitCode` waits for more cities (lib/invalidation.ts).
export const apartmentRowsQuery = (city: string) => queryOptions({ queryKey: ["apartments", "rows", city], ...read<ApartmentRow[]>(`/apartments?city=${encodeURIComponent(city)}`) });
/** The open cases the Apartments page's "Open cases" tab filters to its apartments (a case's events refetch "apartments"). */
export const apartmentCasesQuery = (q: Pick<BoardQuery, "scope" | "team" | "manager">) =>
  queryOptions({ queryKey: ["apartments", "cases", q], ...read<CaseList>(`/cases?${new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][])}`) });
export const apartmentCitiesQuery = () => queryOptions({ queryKey: ["apartments", "cities"], ...read<CityOption[]>(`/apartments/cities`) });

/** One apartment's page: the top, and each tab's part on demand. */
export const apartmentViewQuery = (code: string) => queryOptions({ queryKey: ["apartment", code, "view"], ...read<ApartmentView>(`/apartments/${code}`) });
export const apartmentCalendarQuery = (code: string) => queryOptions({ queryKey: ["apartment", code, "calendar"], ...read<ApartmentCalendar>(`/apartments/${code}/calendar`) });
export const apartmentTeamsQuery = (code: string) => queryOptions({ queryKey: ["apartment", code, "teams"], ...read<ApartmentTeamsView>(`/apartments/${code}/teams`) });
export const apartmentDetailsQuery = (code: string) => queryOptions({ queryKey: ["apartment", code, "details"], ...read<ApartmentDetailsView>(`/apartments/${code}/details`) });
export const apartmentAccessQuery = (code: string) => queryOptions({ queryKey: ["apartment", code, "access"], ...read<ApartmentAccessView>(`/apartments/${code}/access`) });
export const apartmentFixieQuery = (code: string) => queryOptions({ queryKey: ["apartment", code, "fixie"], ...read<ApartmentFixieView>(`/apartments/${code}/fixie`) });
export const apartmentFilesQuery = (code: string) => queryOptions({ queryKey: ["apartment", code, "files"], ...read<ApartmentFilesView>(`/apartments/${code}/files`) });
/** The apartment's floor plan: its floors and the building's, every marker (team only). */
export const apartmentPlanQuery = (code: string) => queryOptions({ queryKey: ["apartment", code, "plan"], ...read<FloorPlanView>(`/apartments/${code}/plan`) });
/** The drawing editor's read: the floors with their tracing underlay. */
export const apartmentPlanEditQuery = (code: string) => queryOptions({ queryKey: ["apartment", code, "plan", "edit"], ...read<FloorPlanEditView>(`/apartments/${code}/plan/edit`) });
