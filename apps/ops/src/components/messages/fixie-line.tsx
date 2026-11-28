import type { Message } from "@stayfix/contracts";
import { LockIcon } from "@stayfix/ui/compound/icon";

import { FixieAvatar } from "@/components/fixie/fixie-avatar";
import { fixieLineText, THINKING, useFixieLine } from "@/lib/fixie-activity";

/**
 * Fixie working on its answer to an "@Fixie": a typing bubble with Fixie's face at the end of a
 * room's timeline (with the lock when only the team reads the answer), until the answer in
 * `messages` replaces it: "Fixie is typing…", or "Fixie could not answer. Ask again." when no
 * answer will come. Nothing when Fixie is not working in this room. Put it after the last message of
 * whatever draws the room (the api says on the console's stream what Fixie is doing: `lib/fixie-activity.ts`).
 */
export function FixieLine({ conversationId, messages }: { conversationId: string | undefined; messages: Pick<Message, "id" | "internal" | "author" | "createdAt">[] | undefined }) {
  const line = useFixieLine(conversationId ?? "");
  const text = fixieLineText(line, messages);
  if (!text) return null;
  const thinking = text === THINKING;
  return (
    <div role="status" data-fixie-line={thinking ? "thinking" : "failed"} className="flex gap-3 self-start">
      <FixieAvatar className="size-8" />
      <div className="flex min-w-0 flex-col items-start gap-1">
        <span className="flex min-h-6 items-center gap-2 text-sm text-muted-foreground">
          <span className="font-medium">Fixie</span>
          {!line?.group && <LockIcon label="Team only" />}
        </span>
        <span className="inline-flex items-center gap-2 rounded-2xl rounded-bl-md bg-muted px-4 py-3 text-base text-muted-foreground">
          {thinking && (
            <span aria-hidden="true" className="flex gap-1">
              {[0, 150, 300].map((d) => (
                <span key={d} className="size-1.5 animate-bounce rounded-full bg-current motion-reduce:animate-none" style={{ animationDelay: `${d}ms` }} />
              ))}
            </span>
          )}
          {text}
        </span>
      </div>
    </div>
  );
}
