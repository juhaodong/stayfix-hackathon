import { randomUUID } from "node:crypto";
import type { GuestDriver, OpenStay } from "./driver.js";

/** Talks to the chat endpoint the guest app uses, without a browser. */
export class ApiDriver implements GuestDriver {
  private conversationId = "";

  constructor(private readonly apiUrl: string) {}

  async open(stay: OpenStay): Promise<void> {
    this.conversationId = stay.conversationId;
  }

  async send(text: string): Promise<void> {
    const res = await fetch(`${this.apiUrl}/conversations/${this.conversationId}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: this.conversationId, messages: [{ id: randomUUID(), role: "user", parts: [{ type: "text", text }] }] }),
    });
    if (!res.ok) throw new Error(`chat ${res.status}: ${(await res.text()).slice(0, 200)}`);
    await res.text();
  }

  async status(): Promise<void> {}

  async close(): Promise<string | null> {
    return null;
  }
}
