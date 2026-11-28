import type { Message } from "@stayfix/contracts";
import { LockIcon } from "@stayfix/ui/compound/icon";

import { fixieLineText, THINKING, useFixieLine } from "@/lib/fixie-activity";

/**
 * Fixie working on its answer to a team-only "@Fixie": one line in Fixie's place at the end
 * of a room's timeline, drawn as its team note will be (the lock, "Fixie"), until the answer in
 * `messages` replaces it: "Fixie is thinking…", or "Fixie could not answer. Ask again." when no
 * answer will come. Nothing when Fixie is not working in this room. Put it after the last message of
 * whatever draws the room (the api says on the console's stream what Fixie is doing: `lib/fixie-activity.ts`).
 */
export function FixieLine({ conversationId, messages }: { conversationId: string | undefined; messages: Pick<Message, "id" | "internal" | "author" | "createdAt">[] | undefined }) {
  const text = fixieLineText(useFixieLine(conversationId ?? ""), messages);
  if (!text) return null;
  const thinking = text === THINKING;
  return (
    <div role="status" data-fixie-line={thinking ? "thinking" : "failed"} className="flex flex-col self-stretch pl-10 text-base text-muted-foreground">
      <div className="grid grid-cols-[24px_minmax(0,1fr)] gap-x-3">
        <LockIcon label="Team only" />
        <div className="flex min-w-0 flex-col gap-1">
          <span className="flex min-h-6 items-center text-sm font-medium">Fixie</span>
          {/* Only while something is going on does the line move. */}
          <span className={thinking ? "animate-pulse motion-reduce:animate-none" : undefined}>{text}</span>
        </div>
      </div>
    </div>
  );
}
