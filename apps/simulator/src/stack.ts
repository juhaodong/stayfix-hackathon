import type { Situation } from "./pack.js";

/**
 * Stays in the generated seed that can play a situation while the api does not know the pack's
 * reservations: guests in house on the anchor day, each without an open case.
 */
const STAND_INS: Record<string, string> = {
  S01: "R-240105",
  S03: "R-240138",
  S04: "R-240126",
  S09: "R-240108",
  S11: "R-240111",
  S14: "R-240114",
};

export type GuestMessage = {
  id: string;
  role: "guest" | "agent" | "staff" | "system";
  text: string;
  createdAt: string;
  internal?: boolean;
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

  /** The pack's reservation when the api knows it, else the situation's stand-in stay. */
  async stayFor(s: Situation): Promise<{ code: string; session: GuestSession; standIn: boolean } | null> {
    const packId = s.refs.reservationResourceIds?.[0];
    if (packId) {
      const session = await this.session(packId);
      if (session) return { code: session.stay.reservation.code, session, standIn: false };
    }
    const standIn = STAND_INS[s.id];
    if (!standIn) return null;
    const session = await this.session(standIn);
    return session ? { code: standIn, session, standIn: true } : null;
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

  async teamLines(conversationId: string): Promise<GuestMessage[]> {
    if (!this.staffId) return [];
    const r = await this.call<GuestMessage[]>(`/conversations/${conversationId}/messages?internal=1`, {}, true);
    return Array.isArray(r.body) ? r.body.filter((m) => m.internal) : [];
  }

  async resetDemo(): Promise<boolean> {
    const res = await fetch(`${this.base}/demo/reset`, { method: "POST", headers: { "x-demo-reset": process.env.DEMO_RESET_TOKEN || "1" } });
    return res.ok;
  }
}

/** A colleague on file in the generated seed, then one in the pack's people. */
export const STAFF_CANDIDATES = ["lena", "80204b2637f39f058f9823c3"];
