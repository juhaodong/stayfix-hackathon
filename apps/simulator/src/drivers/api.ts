import { randomUUID } from "node:crypto";
import { TakenOver, type GuestDriver, type OpenStay } from "./driver.js";

/** Talks to the chat endpoint the guest app uses, without a browser. */
export class ApiDriver implements GuestDriver {
  private conversationId = "";
  private token = "";

  constructor(private readonly apiUrl: string) {}

  async open(stay: OpenStay): Promise<void> {
    this.conversationId = stay.conversationId;
    this.token = stay.token;
  }

  async send(text: string): Promise<void> {
    const res = await fetch(`${this.apiUrl}/conversations/${this.conversationId}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-guest-token": this.token },
      body: JSON.stringify({ id: this.conversationId, whileFixieAnswers: true, messages: [{ id: randomUUID(), role: "user", parts: [{ type: "text", text }] }] }),
    });
    if (res.status === 409) throw new TakenOver();
    if (!res.ok) throw new Error(`chat ${res.status}: ${(await res.text()).slice(0, 200)}`);
    await res.text();
  }

  async status(): Promise<void> {}

  async close(): Promise<string | null> {
    return null;
  }
}
