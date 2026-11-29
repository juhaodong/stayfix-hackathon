import type { GuestRole, Message } from "@stayfix/contracts";
import { Shimmer } from "@stayfix/ui/ai-elements/shimmer";
import { FixieMark } from "@stayfix/ui/compound/brand";
import { ChatText } from "@stayfix/ui/compound/chat-text";
import { HouseIcon } from "@stayfix/ui/compound/icon";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { cn } from "@stayfix/ui/lib/utils";
import { API_URL } from "@/lib/api";
import { t, type Key } from "@/lib/i18n";
import type { UIMessage } from "ai";

import { DeviceCard } from "./device-card";
import { PlanCard } from "./plan-card";

export function Bubble({
  from,
  children,
  who,
  photos = [],
  note,
  after,
  accent,
  automatic = false,
  face,
}: {
  /** Beside the first bubble of a sender's run (with its label): who wrote it. The run's other bubbles keep its place empty. */
  face?: React.ReactNode;
  from: "guest" | "agent" | "staff";
  /** Sent by the booking's automation (an auto-reply, the check-in message): outlined, never like Fixie's. */
  automatic?: boolean;
  /** The channel's colour for the guest's own bubbles. */
  accent?: string | null;
  /** What Fixie sent with the message, under it: a plan card. */
  after?: React.ReactNode;
  children?: React.ReactNode;
  who?: string;
  photos?: string[];
  /** A line under the bubble: whether a queued message has gone. */
  note?: React.ReactNode;
}) {
  const mine = from === "guest";
  return (
    <div className={cn("flex w-full gap-2 animate-in fade-in slide-in-from-bottom-1", mine ? "justify-end" : "justify-start")}>
      {!mine && <div className="flex size-8 shrink-0 items-start">{face}</div>}
      {/* A 280px bubble, its label 10px above. */}
      <div className={cn("flex min-w-0 max-w-[280px] flex-col gap-[10px]", mine && "items-end")}>
        {who && <span className="text-[13px] leading-[1.45] text-muted-foreground">{who}</span>}
        {photos.length > 0 && (
          <div className={cn("flex flex-wrap gap-2", mine && "justify-end")}>
            {photos.map((src) => (
              <a key={src.slice(-40)} href={src.startsWith("data:") ? undefined : src} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-2xl bg-muted">
                <img src={src} alt="Photo you sent" className="max-h-56 max-w-56 object-cover animate-in fade-in" />
              </a>
            ))}
          </div>
        )}
        {children ? (
          <div
            className={cn(
              // A long link or code breaks inside the bubble's fixed width instead of running out of it.
              "whitespace-pre-wrap [overflow-wrap:anywhere] rounded-[18px] px-[14px] py-[10px] text-[15px] leading-[1.45]",
              mine ? "rounded-br-[6px] bg-foreground text-background" : automatic ? "rounded-bl-[6px] border border-dashed border-foreground/25 bg-background text-foreground" : "rounded-bl-[6px] bg-muted text-foreground",
            )}
            style={mine && accent ? { backgroundColor: accent, color: "white" } : undefined}
          >
            {children}
          </div>
        ) : null}
        {after}
        {note ? <div className="px-1">{note}</div> : null}
      </div>
    </div>
  );
}

/** A notice to everyone in the building: shown as a line from StayFix, not as a reply to the guest. */
export function NoticeLine({ text }: { text: string }) {
  return (
    <div className="flex w-full justify-center animate-in fade-in">
      <div className="max-w-[90%] whitespace-pre-wrap rounded-2xl bg-muted px-4 py-3 text-base leading-snug text-foreground">
        <span className="mb-1 block text-sm text-muted-foreground">{t("notice")}</span>
        <ChatText text={text} />
      </div>
    </div>
  );
}

/** The label Fixie's messages carry, papers in the chat included, in the guest's language. */
export const fixieLabel = () => t("fixie");

/**
 * Who speaks, as a key: consecutive messages by the same speaker show the label once. The
 * guest's own messages carry none; a notice line carries its own.
 */
export function speakerOf(m: Pick<Message, "role" | "author" | "internal" | "isAutomation">): string | null {
  if (m.role === "guest" || m.role === "system") return null;
  if (m.isAutomation) return "automatic";
  if (m.role === "staff") return `staff:${m.author?.id ?? "team"}`;
  return "fixie";
}

/** The booking's automatic messages (confirmation, check-in guide): a neutral house mark, never Fixie's. */
const AutomaticMark = () => (
  <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full border border-dashed border-foreground/25 bg-background text-muted-foreground">
    <HouseIcon className="size-4" />
  </span>
);

/** The face beside a sender's run: Fixie's mark, a colleague's face, the house mark for automatic messages. */
export function faceOf(m: Pick<Message, "role" | "author" | "isAutomation">): React.ReactNode {
  if (m.role === "guest" || m.role === "system") return null;
  if (m.isAutomation) return <AutomaticMark />;
  if (m.role === "staff") return <PersonAvatar name={m.author?.name ?? "Team"} className="size-8" />;
  return <FixieMark className="size-8" />;
}

/** The label above a bubble: Fixie by name and role, a colleague by first name. */
export function labelOf(m: Pick<Message, "role" | "author" | "isAutomation">, roles?: Map<string, GuestRole>): string | undefined {
  if (m.isAutomation) return m.author?.name === "Auto-reply" ? t("msg.autoReply") : t("msg.automatic");
  // In the case's group a colleague is named by what they do: "Tom · technician".
  const role = m.author ? roles?.get(m.author.name) : undefined;
  if (m.role === "staff" && m.author && role) return `${m.author.name} · ${t(`role.${role}` as Key)}`;
  if (m.role === "staff") return m.author ? t("staff", { name: m.author.name }) : t("fromTeam");
  if (m.role === "agent") return t("fixie");
  return undefined;
}

export function StoredBubble({ m, labelled = true, roles, accent }: { m: Message; labelled?: boolean; roles?: Map<string, GuestRole>; accent?: string | null }) {
  // Team-only lines never reach the guest; a visible system line is a notice (a building notice).
  if (m.role === "system") return m.internal ? null : <NoticeLine text={m.text} />;
  const device = m.parts?.find((p) => p.type === "device");
  return (
    <Bubble
      from={m.role === "guest" ? "guest" : m.role === "staff" ? "staff" : "agent"}
      who={labelled ? labelOf(m, roles) : undefined}
      face={labelled ? faceOf(m) : undefined}
      accent={accent}
      automatic={!!m.isAutomation}
      photos={m.attachments.map((a) => `${API_URL}/attachments/${a.id}`)}
      after={m.parts?.map((p) => (p.type === "plan" ? <PlanCard key={p.markerId} conversationId={m.conversationId} markerId={p.markerId} /> : null))}
    >
      {device ? <DeviceCard part={device} fresh={Date.now() - Date.parse(m.createdAt) < FRESH_MS} /> : m.text ? <ChatText text={m.text} /> : null}
    </Bubble>
  );
}

/** A device card plays its animation only on a message this new; older ones are drawn as they ended. */
const FRESH_MS = 15_000;

/** A useChat message still streaming: the text so far (tool traffic never reaches the guest). */
export function LiveBubble({ m, labelled = true, accent }: { m: UIMessage; labelled?: boolean; accent?: string | null }) {
  const text = m.parts.flatMap((p) => (p.type === "text" && p.text.trim() ? [p.text.trim()] : [])).join("\n\n");
  const photos = m.parts.flatMap((p) => (p.type === "file" && p.mediaType.startsWith("image/") ? [p.url] : []));
  if (!text && !photos.length) return null;
  return (
    <Bubble from={m.role === "user" ? "guest" : "agent"} accent={accent} who={labelled && m.role !== "user" ? t("fixie") : undefined} face={labelled && m.role !== "user" ? <FixieMark className="size-8" /> : undefined} photos={photos}>
      {text ? <ChatText text={text} /> : null}
    </Bubble>
  );
}

export function Thinking({ label = t("thinking") }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-sm text-muted-foreground animate-in fade-in">
      <Shimmer>{label}</Shimmer>
    </div>
  );
}
