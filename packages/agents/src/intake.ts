import type { Playbook } from "@stayfix/playbook";

/** A message as the intake reads it: who said it and what. */
export interface Said {
  role: string;
  text: string;
  internal?: boolean;
  /** When it was said (ISO): with `since`, only what was said in this case counts. */
  createdAt?: string;
}

export interface IntakeState {
  key: string;
  question: string;
  required: boolean;
  /** Fixie or a colleague asked it in the chat. */
  asked: boolean;
  /** What the guest wrote next after it was asked, if anything. */
  answer: string | null;
}

const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * Which of the playbook's intake questions were asked in this case, and what the guest answered: so
 * no concierge, rules or model, and no colleague's draft asks a question a second time. `since` is
 * when the case was opened: the chat outlives a case, and an earlier case's questions do not count.
 */
export function intakeState(p: Pick<Playbook, "intake">, messages: Said[], since?: string | null): IntakeState[] {
  const visible = messages.filter((m) => !m.internal && m.role !== "system" && (!since || !m.createdAt || m.createdAt >= since));
  return p.intake.map((q) => {
    const at = visible.findIndex((m) => m.role !== "guest" && norm(m.text).includes(norm(q.question)));
    const answer = at >= 0 ? (visible.slice(at + 1).find((m) => m.role === "guest")?.text ?? null) : null;
    return { key: q.key, question: q.question, required: q.required, asked: at >= 0, answer };
  });
}

/** The next intake question worth asking: the first not asked yet, required ones first. Null when none is left. */
export function nextIntakeQuestion(p: Pick<Playbook, "intake">, messages: Said[], since?: string | null): string | null {
  const open = intakeState(p, messages, since).filter((q) => !q.asked);
  return (open.find((q) => q.required) ?? open[0])?.question ?? null;
}
