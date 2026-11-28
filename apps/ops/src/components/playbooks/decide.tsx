import type { PlaybookProposal } from "@stayfix/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { TextButton } from "@/components/shell/buttons";
import { reasonSentence } from "@/lib/api";
import { PLAYBOOK_UNDO_MS, useHeldAction } from "@/lib/held";
import { decidedElsewhere, decideProposal, failure, playbookQuery, proposalQuery, rewrittenProposal } from "@/lib/queries-docs";

/** A suggestion is not made while someone's draft of the same playbook is open: the api says the same, 409. */
export const DRAFT_OPEN = "Finish or discard the open draft first.";

/** Deciding a suggestion (Fixie's proposal): held with an Undo, then sent; shared by the suggestion pages. */
type Verdict = "publish" | "dismiss";

export function useDecide(p: PlaybookProposal) {
  // A 409 with a `proposal`: the playbook changed meanwhile and Fixie wrote the proposal again on
  // the current version (the page now shows that text: it is put in the cache), or withdrew it when
  // it no longer applies. Any other 409 says itself what happened ("This proposal is already
  // published", "A playbook … already exists"). 422 and 400 list their reasons.
  const onError = (e: Error) => {
    const again = rewrittenProposal(e);
    if (again?.status === "pending") toast.error("The playbook changed since Fixie wrote this. Fixie wrote it again on the current version: read it once more before you decide.");
    else if (again) toast.error("The playbook changed since Fixie wrote this, and the suggestion no longer applies. Fixie withdrew it.");
    else if (decidedElsewhere(e)) toast.error(reasonSentence(e.message));
    else toast.error(failure(e));
  };
  // Both halves of the decision are final once sent: held with an Undo like the other final actions
  // (lib/held.ts); leaving the page sends it. Once the api answers, the page shows the decided
  // proposal ("Published …" / "Dismissed …").
  // Ten seconds, not the six of other final actions: the page is read before deciding.
  const held = useHeldAction<string>(PLAYBOOK_UNDO_MS);
  const qc = useQueryClient();
  // A change to a playbook with an open draft would be published under it (the draft would then meet a 409).
  const { data: playbook } = useQuery({ ...playbookQuery(p.playbookId), enabled: p.kind === "change" && p.status === "pending" });
  const blocked = p.kind === "change" && playbook?.draft ? DRAFT_OPEN : null;
  const key = (d: Verdict) => `${d}:${p.id}`;
  const hold = (decision: Verdict) =>
    held.hold(key(decision), async ({ keepalive }) => {
      try {
        const done = await decideProposal({ id: p.id, decision }, { keepalive });
        qc.setQueryData(proposalQuery(p.id).queryKey, done);
      } catch (e) {
        const again = rewrittenProposal(e as Error);
        if (again) qc.setQueryData(proposalQuery(again.id).queryKey, again);
        onError(e as Error);
      } finally {
        await qc.invalidateQueries({ queryKey: ["playbooks"] });
      }
    });
  const which = (f: (k: string) => boolean): Verdict | null => (f(key("publish")) ? "publish" : f(key("dismiss")) ? "dismiss" : null);
  const heldNow = which(held.isHeld);
  const sendingNow = which(held.isSending);
  return {
    busy: !!sendingNow,
    /** The decision held (with its Undo) or being sent; the card does not come back meanwhile. */
    holding: heldNow ?? sendingNow,
    sending: !!sendingNow,
    undo: held.undo,
    /** Why "Make this change" waits (an open draft of the playbook); null when it may be made. */
    blocked,
    publish: () => (blocked ? undefined : hold("publish")),
    dismiss: () => hold("dismiss"),
  };
}

/**
 * In place of the card while a decision is held: what was done, and the Undo (focus goes there, the
 * button is gone); once sent, what is happening, until the api answers.
 */
export function HeldPublish({ label, sendingLabel, sending, undo }: { label: string; sendingLabel: string; sending: boolean; undo: () => void }) {
  return (
    <p role="status" className="m-0 mb-2 flex min-h-11 flex-wrap items-center gap-x-3 text-muted-foreground">
      {sending ? (
        sendingLabel
      ) : (
        <>
          <span>{label}</span>
          <TextButton autoFocus onClick={undo}>
            Undo
          </TextButton>
        </>
      )}
    </p>
  );
}

