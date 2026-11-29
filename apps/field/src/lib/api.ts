import type {
  ApartmentCodeReveal,
  AccessSecret,
  CaseMessage,
  CaseWork,
  FieldReport,
  FieldReportResult,
  JobDetail,
  JobPlace,
  JobsView,
  JobView,
  MyLocation,
  PersonDay,
  SignInPerson,
  TicketStatus,
  Hold,
} from "@stayfix/contracts";
import { queryOptions } from "@tanstack/react-query";

import { me, signIn } from "./session";

export const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3000";

/** `status` 0: the api was not reached at all. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, { anonymous, ...init }: RequestInit & { anonymous?: boolean } = {}): Promise<T> {
  const who = anonymous ? null : me();
  const headers: Record<string, string> = {
    ...(init.body ? { "content-type": "application/json" } : {}),
    ...(who ? { "x-staff-id": who.id, "x-staff-name": who.name } : {}),
    ...(init.headers as Record<string, string> | undefined),
  };
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, "Can't reach the server.");
  }
  if (res.status === 401 && who) signIn(null);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new ApiError(res.status, body?.error?.message ?? res.statusText);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

/** A refusal is the api's own sentence; anything else means we do not know whether it went through. */
export function failed(e: unknown, not: string): string {
  if (e instanceof ApiError && e.status >= 400 && e.status < 500) return `${not} ${e.message.replace(/\.?$/, ".")}`;
  return "We could not confirm that it went through. Try again.";
}

const enc = encodeURIComponent;

export const peopleQuery = () => queryOptions({ queryKey: ["people"], queryFn: () => api<SignInPerson[]>("/people", { anonymous: true }) });

export const jobsQuery = () => queryOptions({ queryKey: ["jobs", me()?.id], queryFn: () => api<JobsView>("/jobs?scope=mine") });

export const jobQuery = (key: string) => queryOptions({ queryKey: ["job", key], queryFn: () => api<JobDetail>(`/jobs/${enc(key)}`) });

export const placeQuery = (key: string) => queryOptions({ queryKey: ["job-place", key], queryFn: () => api<JobPlace>(`/jobs/${enc(key)}/place`), staleTime: 5 * 60_000, retry: false });

/** A case's team notes (the console's Work tab). Not for cleaners and technicians. */
export const teamNotesQuery = (caseId: string) =>
  queryOptions({ queryKey: ["messages", caseId, "team"], queryFn: async () => (await api<CaseWork>(`/cases/${enc(caseId)}/work`)).teamNotes });

export const messagesQuery = (caseId: string) => queryOptions({ queryKey: ["messages", caseId], queryFn: () => api<CaseMessage[]>(`/cases/${enc(caseId)}/messages`) });

export const dayQuery = (date: string) => queryOptions({ queryKey: ["day", me()?.id, date], queryFn: () => api<PersonDay>(`/people/${enc(me()?.id ?? "")}/day?date=${date}`) });

export const myLocationQuery = () => queryOptions({ queryKey: ["my-location", me()?.id], queryFn: () => api<MyLocation>("/me/location") });

const send = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** The console's commands, and the field app's own report. */
export const commands = {
  take: (key: string) => api<JobView>(`/jobs/${enc(key)}/take`, send("POST", {})),
  move: (key: string, to: TicketStatus, reason?: string, hold?: Hold) => api<JobView>(`/jobs/${enc(key)}/move`, send("POST", { to, ...(reason ? { reason } : {}), ...(hold ? { hold } : {}) })),
  done: (key: string, note?: string, photo?: string) => api<JobView>(`/jobs/${enc(key)}/move`, send("POST", { to: "done", ...(note ? { note } : {}), ...(photo ? { photo } : {}) })),
  eta: (key: string, at: Date) => api<JobView>(`/jobs/${enc(key)}/set-eta`, send("POST", { eta: at.toISOString() })),
  estimate: (key: string, amountEur: number, note?: string) => api<JobView>(`/jobs/${enc(key)}/estimate`, send("POST", { amountEur, ...(note ? { note } : {}) })),
  endVisit: (key: string) => api<JobView>(`/jobs/${enc(key)}/visit-ended`, send("POST", {})),
  onMyWay: (key: string) => api<MyLocation>(`/jobs/${enc(key)}/on-my-way`, send("POST", {})),
  sharing: (on: boolean) => api<MyLocation>("/me/location/sharing", send("PUT", { on })),
  report: (p: { lat: number; lng: number; accuracy?: number }) => api<MyLocation>("/me/location", send("POST", p)),
  say: (caseId: string, text: string) => api(`/cases/${enc(caseId)}/messages`, send("POST", { text, audience: "everyone" })),
  note: (caseId: string, text: string) => api(`/cases/${enc(caseId)}/notes`, send("POST", { text })),
  /** `act`: one key per report, the same on every retry of it, so a report sent twice is filed once. */
  reportProblem: (key: string, report: Partial<FieldReport> & Pick<FieldReport, "problem">, act: string) =>
    api<FieldReportResult>(`/jobs/${enc(key)}/report`, { ...send("POST", report), headers: { "idempotency-key": act } }),
  showCode: (code: string, which: AccessSecret) => api<ApartmentCodeReveal>(`/apartments/${enc(code)}/access/codes/${which}/show`, send("POST", {})),
};

export const photoUrl = (id: string) => `${API_URL}/attachments/${id}?staff=${enc(me()?.id ?? "")}`;
