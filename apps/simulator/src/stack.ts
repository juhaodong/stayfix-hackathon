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
  stay: { reservation: { code: string; guestName: string; language: string }; unit: Record<string, unknown> };
};

export type Job = { key?: string; title?: string; name?: string; team?: { name?: string } | string | null; teamName?: string; priority?: string; severity?: string; status?: string };

export class Api {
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

  async session(reservationCode: string): Promise<GuestSession | null> {
    const r = await this.call<GuestSession>("/guest/session", { method: "POST", body: JSON.stringify({ reservationCode }) });
    return r.status === 200 || r.status === 201 ? r.body : null;
  }

  /** The situation's stay, by the booking number the guest app links with (the pack's `externalId`). */
  async stayFor(s: Situation, res: PackReservation | undefined): Promise<{ code: string; session: GuestSession } | null> {
    const code = res?.externalId;
    if (!code) return null;
    const session = await this.session(code);
    return session ? { code, session } : null;
  }

  async snapshot(conversationId: string): Promise<GuestSnapshot> {
    const r = await this.call<GuestSnapshot>(`/stream/conversations/${conversationId}/guest-snapshot`);
    if (!r.body) throw new Error(`guest snapshot ${r.status}`);
    return r.body;
  }

  async pickStaff(candidates: string[]): Promise<string | null> {
    if (this.staffId) return this.staffId;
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
