import type { PackReservation, Situation } from "./pack.js";

export type GuestMessage = {
  id: string;
  role: "guest" | "agent" | "staff" | "system";
  text: string;
  createdAt: string;
  internal?: boolean;
  audience?: "everyone" | "team" | "private";
  author?: { name: string } | null;
};

export type GuestSnapshot = {
  conversationId: string;
  messages: GuestMessage[];
  case: { caseId: string; playbookId: string; status: string; stage: string; guestStatus: string | null; etaLocal?: string | null } | null;
  presence: { mode: string; staffName: string | null };
  language?: string;
};

export type GuestSession = {
  conversationId: string;
  reservationId: string;
  /** The guest-session token the guest app's routes for this conversation need. */
  token: string;
  stay: { reservation: { code: string; guestName: string; language: string }; unit: Record<string, unknown> };
};

export type Job = { key?: string; caseId?: string; title?: string; name?: string; team?: { name?: string } | string | null; teamName?: string; priority?: string; severity?: string; status?: string; createdAt?: string };

export class Api {
  private readonly tokens = new Map<string, string>();

  constructor(
    readonly base: string,
    private staffId: string | null,
  ) {}

  private async call<T>(path: string, init: RequestInit = {}, staff = false): Promise<{ status: number; body: T | null }> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (staff && this.staffId) headers["x-staff-id"] = this.staffId;
    const res = await fetch(`${this.base}${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
    const text = await res.text();
    return { status: res.status, body: text ? (JSON.parse(text) as T) : null };
  }

  async session(reservationId: string): Promise<GuestSession | null> {
    const r = await this.call<GuestSession>("/guest/session", { method: "POST", body: JSON.stringify({ reservationId }) });
    if ((r.status !== 200 && r.status !== 201) || !r.body) return null;
    this.tokens.set(r.body.conversationId, r.body.token);
    return r.body;
  }

  /** The situation's stay, by the pack's reservation id; `code` is the booking number people quote. */
  async stayFor(s: Situation, res: PackReservation | undefined): Promise<{ code: string; reservationId: string; session: GuestSession } | null> {
    if (!res?.resourceId) return null;
    const session = await this.session(res.resourceId);
    return session ? { code: res.externalId ?? res.resourceId, reservationId: res.resourceId, session } : null;
  }

  async snapshot(conversationId: string): Promise<GuestSnapshot> {
    const r = await this.call<GuestSnapshot>(`/stream/conversations/${conversationId}/guest-snapshot`, { headers: { "x-guest-token": this.tokens.get(conversationId) ?? "" } });
    if (!r.body) throw new Error(`guest snapshot ${r.status}`);
    return r.body;
  }

  async pickStaff(candidates: string[]): Promise<string | null> {
    if (this.staffId) {
      const res = await fetch(`${this.base}/jobs`, { headers: { "x-staff-id": this.staffId } });
      if (!res.ok) throw new Error(`--staff ${this.staffId}: the api answers GET /jobs with ${res.status}`);
      return this.staffId;
    }
    for (const id of candidates) {
      const res = await fetch(`${this.base}/jobs`, { headers: { "x-staff-id": id } });
      if (res.ok) return (this.staffId = id);
    }
    return null;
  }

  async jobsOfCase(caseId: string): Promise<Job[]> {
    if (!this.staffId) return [];
    const r = await this.call<Job[] | { jobs?: Job[]; items?: Job[] }>(`/cases/${caseId}/jobs`, {}, true);
    if (!r.body) return [];
    return Array.isArray(r.body) ? r.body : (r.body.jobs ?? r.body.items ?? []);
  }

  /** The api's own time (`/health`): a demo clock may set it apart from this machine's. */
  async serverNow(): Promise<number> {
    const r = await fetch(`${this.base}/health`).catch(() => null);
    const at = r?.ok ? Date.parse(((await r.json()) as { at?: string }).at ?? "") : NaN;
    return Number.isNaN(at) ? Date.now() : at;
  }

  /** Every case of the conversation that has a job on the Board: Fixie may open more than one in a chat. */
  async casesWithJobs(conversationId: string): Promise<string[]> {
    if (!this.staffId) return [];
    const r = await this.call<{ jobs?: { case?: { id?: string; conversationId?: string } | null }[]; doneToday?: { case?: { id?: string; conversationId?: string } | null }[] }>(`/jobs`, {}, true);
    const cards = [...(r.body?.jobs ?? []), ...(r.body?.doneToday ?? [])];
    return [...new Set(cards.filter((j) => j.case?.conversationId === conversationId && j.case.id).map((j) => j.case!.id!))];
  }

  /** Team-only lines written at or after `since` (ISO time). */
  async teamLines(conversationId: string, since: string): Promise<GuestMessage[]> {
    if (!this.staffId) return [];
    const r = await this.call<GuestMessage[]>(`/conversations/${conversationId}/messages?internal=1`, {}, true);
    if (!Array.isArray(r.body)) return [];
    return r.body.filter((m) => (m.audience ? m.audience !== "everyone" : !!m.internal) && m.createdAt >= since);
  }

  /** Gives the guest chat back to Fixie, as the colleague the run reads as. */
  async handBack(conversationId: string): Promise<boolean> {
    const r = await this.call(`/conversations/${conversationId}/mode`, { method: "PATCH", body: JSON.stringify({ mode: "agent", assigneeId: null }) }, true);
    return r.status < 300;
  }

  async resetDemo(): Promise<boolean> {
    const res = await fetch(`${this.base}/demo/reset`, { method: "POST", headers: { "x-demo-reset": process.env.DEMO_RESET_TOKEN || "1" } });
    return res.ok;
  }
}

/** Lena Hartmann, Guest Communication, in the pack's people. */
export const STAFF_CANDIDATES = ["80204b2637f39f058f9823c3"];
