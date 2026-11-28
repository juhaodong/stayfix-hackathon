import type { PlaybookDetail, PlaybookProposal } from "@stayfix/contracts";
import { mergePatch, type Playbook } from "@stayfix/playbook";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { PrimaryButton, QuietButton } from "@/components/shell/buttons";
import { TEAM_ONLY_SURFACE } from "@/components/shell/status";
import { ApiError, reasonSentence } from "@/lib/api";
import { PLAYBOOK_UNDO_MS, useHeldAction } from "@/lib/held";
import { discardDraft, failure, patchDraft, playbookQuery, publishDraft } from "@/lib/queries-docs";

import { HeldPublish } from "./decide";
import type { DraftPatch } from "./draft-editor";

/** How long a field waits after the last key before its change is sent (one PATCH per pause, not per key). */
const SAVE_AFTER_MS = 600;

/**
 * A person's draft being edited. The page shows `local`: the stored draft with the
 * changes typed since, so a field never jumps back while the api checks it. Changes are sent as one
 * merge patch per pause, each touched top-level section whole (an array is replaced whole anyway, and
 * a removed key goes as null). The api stores only a valid draft: a refused patch leaves `problems`,
 * shown under the fields and on the bar, and Publish waits until they are gone.
 */
export function useDraftEdits(playbookId: string, draft: PlaybookProposal) {
  const qc = useQueryClient();
  const [local, setLocal] = useState<Playbook>(draft.draft as Playbook);
  const [problems, setProblems] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const touched = useRef(new Set<string>());
  const whys = useRef<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(local);
  latest.current = local;

  // Another draft, or the stored one changed elsewhere (Fixie wrote in it) while nothing is typed here: show it.
  useEffect(() => {
    if (touched.current.size === 0 && !saving) {
      setLocal(draft.draft as Playbook);
      setProblems([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.id, JSON.stringify(draft.draft)]);

  const flush = async () => {
    timer.current = null;
    if (touched.current.size === 0) return;
    const shown = latest.current as unknown as Record<string, unknown>;
    const patch = Object.fromEntries([...touched.current].map((k) => [k, shown[k] === undefined ? null : shown[k]]));
    const why = whys.current.filter((x, i, all) => all.indexOf(x) === i).join("; ").slice(0, 300) || undefined;
    touched.current = new Set();
    whys.current = [];
    setSaving(true);
    try {
      const r = await patchDraft(draft.id, { patch, ...(why ? { why } : {}) });
      setProblems([]);
      qc.setQueryData(playbookQuery(playbookId).queryKey, (d: PlaybookDetail | undefined) => (d ? { ...d, draft: r.draft } : d));
    } catch (e) {
      const issues = e instanceof ApiError && e.status === 422 ? ((e.body as { issues?: string[] } | undefined)?.issues ?? []) : null;
      if (issues) setProblems(issues.length ? issues : [reasonSentence((e as Error).message)]);
      else toast.error(failure(e as Error));
      // Not stored: the next change sends these sections again.
      for (const k of Object.keys(patch)) touched.current.add(k);
    } finally {
      setSaving(false);
    }
  };

  const change = ({ patch, why }: DraftPatch) => {
    setLocal((l) => {
      const next = mergePatch(l, patch) as Playbook;
      latest.current = next;
      return next;
    });
    for (const k of Object.keys(patch)) touched.current.add(k);
    whys.current.push(why);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_AFTER_MS);
  };

  // Leaving the page with a change not sent yet: send it now.
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
        void flush();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return { local, problems, saving: saving || !!timer.current, change };
}

/**
 * The draft bar of a person's draft: "Draft", how many steps it changes, who wrote it,
 * whether the checks pass; Discard and Publish (the one filled button), each held 10 s with an Undo.
 * Publish waits while a check fails or a change is being saved. The playbook changed since the draft
 * was opened: the api answers 409 and the bar says so.
 */
export function PersonDraftBar({ playbookId, draft, changes, problems, saving, onDone }: { playbookId: string; draft: PlaybookProposal; changes: number; problems: number; saving: boolean; onDone: () => void }) {
  const qc = useQueryClient();
  const held = useHeldAction<string>(PLAYBOOK_UNDO_MS);
  const run = (what: "publish" | "discard") =>
    held.hold(`${what}:${draft.id}`, async ({ keepalive }) => {
      try {
        await (what === "publish" ? publishDraft(draft.id, { keepalive }) : discardDraft(draft.id, { keepalive }));
        onDone();
      } catch (e) {
        toast.error(e instanceof ApiError && e.status === 409 ? reasonSentence(e.message) : failure(e as Error));
      } finally {
        await qc.invalidateQueries({ queryKey: ["playbooks"] });
        await qc.invalidateQueries({ queryKey: playbookQuery(playbookId).queryKey });
      }
    });
  const which = (f: (k: string) => boolean) => (f(`publish:${draft.id}`) ? "publish" : f(`discard:${draft.id}`) ? "discard" : null);
  const holding = which(held.isHeld) ?? which(held.isSending);
  const by = draft.writtenWith === "fixie" ? "written with Fixie" : `written by ${draft.author && "name" in draft.author ? draft.author.name.split(" ")[0] : "you"}`;
  const checks = saving ? "checking…" : problems ? (problems === 1 ? "1 check fails" : `${problems} checks fail`) : "checks pass";
  return (
    <div className={`mb-4 flex min-h-14 flex-wrap items-center gap-x-5 gap-y-2 rounded-2xl border border-border py-2 pr-3 pl-6 ${TEAM_ONLY_SURFACE}`}>
      <span className="text-sm">Draft</span>
      <span role="status" className="min-w-0 flex-1 text-sm">
        {changes === 1 ? "1 change" : `${changes} changes`} · {by} · {checks}
      </span>
      {holding ? (
        <HeldPublish label={holding === "publish" ? "Published." : "Discarded."} sendingLabel={holding === "publish" ? "Publishing…" : "Discarding…"} sending={!!which(held.isSending)} undo={held.undo} />
      ) : (
        <span className="flex gap-2">
          <QuietButton size="sm" onClick={() => run("discard")}>
            Discard
          </QuietButton>
          <PrimaryButton size="sm" disabled={saving || problems > 0 || changes === 0} onClick={() => run("publish")}>
            Publish
          </PrimaryButton>
        </span>
      )}
    </div>
  );
}
