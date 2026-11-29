export type Tone = "run" | "event" | "pass" | "partial" | "fail" | "fallback";

/** A colleague took the chat before the guest's message went in: the message was not sent. */
export class TakenOver extends Error {
  constructor() {
    super("A colleague took the chat");
  }
}

export type OpenStay = { code: string; reservationId: string; conversationId: string; token: string; title: string };

/**
 * How the simulated guest reaches Fixie. Everything that knows the guest app's pages lives in one
 * implementation of this, so a redesigned app needs only a new adapter.
 */
export interface GuestDriver {
  open(stay: OpenStay): Promise<void>;
  /** Sends the guest's message; resolves once it has been handed over, not when Fixie answered. */
  send(text: string): Promise<void>;
  /** What the run is doing, for whoever watches or records it. */
  status(line: string, tone?: Tone): Promise<void>;
  /** Ends the session; the recording's path when there is one. */
  close(): Promise<string | null>;
}
