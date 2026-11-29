import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@stayfix/ui/core/components/ui/alert-dialog";
import { DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@stayfix/ui/core/components/ui/dropdown-menu";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { actionFailed, api, API_URL, FIXTURES } from "@/lib/api";

/** Whether this api runs the demo (DEMO_RESET on): only then is there a demo to reset. */
export const demoQuery = queryOptions({
  queryKey: ["demo-available"],
  queryFn: async () => {
    if (FIXTURES) return false;
    const res = await fetch(`${API_URL}/health`);
    return res.ok && ((await res.json()) as { demo?: boolean }).demo === true;
  },
  staleTime: 5 * 60_000,
  retry: false,
});

type Choice = "clean" | "situations";
type Imported = { imported: string[]; already: string[]; skipped: string[] };

const WORDS: Record<Choice, { item: string; title: string; body: string; action: string; busy: string }> = {
  clean: {
    item: "Reset to a clean world",
    title: "Reset to a clean world?",
    body: "Every case, job and conversation is replaced. Anna arrives at Lindenhof Loft 31 with nothing reported yet.",
    action: "Reset",
    busy: "Resetting…",
  },
  situations: {
    item: "Import demo situations",
    title: "Import demo situations?",
    body: "The demo's guest situations are added on top of what is here now, as if they happened in the last two hours; nothing is removed. Situations already here are not added twice.",
    action: "Import",
    busy: "Importing…",
  },
};

/** What a reset or an import brings is taken as known: no toast or chime per case (`stayfix:quiet-alerts`). */
const quietAlerts = () => window.dispatchEvent(new CustomEvent("stayfix:quiet-alerts", { detail: { ms: 30_000 } }));

/**
 * The demo's two actions, on a demo deployment only: reset to a clean world, or import the demo's
 * situations on top of what is there.
 * `menu` is the "Demo" submenu for the person menu, `dialog` its confirmation, rendered outside that
 * menu (the menu closes before the dialog opens, so the dialog is never behind it).
 */
/** What Anna's apartment door at Lindenhof Loft 31 reports, as its lock vendor would (`POST /demo/lock-events`). The door itself is opened in the guest app. */
const LOCK_SCENES = [
  { scene: "battery_low", item: "Anna's door: battery low", done: "Anna's door lock reports a low battery." },
  { scene: "lock_offline", item: "Anna's door: lock offline", done: "Anna's door lock went offline." },
] as const;

const sendTechnicians = async () => {
  try {
    const { driving } = await api<{ driving: string[] }>("/demo/technicians", { method: "POST" });
    if (driving.length) toast.success(`${driving.length === 1 ? "A technician is" : `${driving.length} technicians are`} on their way. They arrive in about ten minutes.`);
    else toast.error("No technician has a job to drive to right now.");
  } catch (e) {
    toast.error(actionFailed(e, { not: "No technician was sent.", unsure: "We could not confirm that the technicians were sent." }));
  }
};

const fireLockScene = async (s: (typeof LOCK_SCENES)[number]) => {
  try {
    await api("/demo/lock-events", { method: "POST", body: JSON.stringify({ scene: s.scene }) });
    toast.success(s.done);
  } catch (e) {
    toast.error(actionFailed(e, { not: "The lock event was not sent.", unsure: "We could not confirm that the lock event was sent." }));
  }
};

export function useDemoMenu({ closeMenu }: { closeMenu: () => void }): { menu: ReactNode; dialog: ReactNode } {
  const { data: demo } = useQuery(demoQuery);
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  if (!demo) return { menu: null, dialog: null };
  const ask = (choice: Choice) => {
    closeMenu();
    window.setTimeout(() => setConfirm(choice), 150);
  };
  const run = async (choice: Choice) => {
    setBusy(true);
    try {
      quietAlerts();
      if (choice === "situations") {
        const added = await api<Imported>("/demo/replays", { method: "POST" });
        await qc.invalidateQueries();
        toast.success(added.imported.length ? `${added.imported.length} demo situation${added.imported.length === 1 ? "" : "s"} added.` : "The demo situations are already here.");
      } else {
        await api("/demo/reset", { method: "POST", body: JSON.stringify({ scene: "story" }) });
        await qc.invalidateQueries();
        toast.success("Clean world: Anna arrives at Lindenhof Loft 31.");
      }
    } catch (e) {
      toast.error(
        choice === "situations"
          ? actionFailed(e, { not: "The demo situations were not added.", unsure: "We could not confirm that the demo situations were added." })
          : actionFailed(e, { not: "The demo was not reset.", unsure: "We could not confirm that the demo was reset." }),
      );
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };
  const menu = (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className="text-base">Demo</DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-64 text-base">
        <DropdownMenuItem onClick={() => ask("clean")} className="text-base">
          {WORDS.clean.item}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => ask("situations")} className="text-base">
          {WORDS.situations.item}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void sendTechnicians()} className="text-base">
          Send technicians on their way
        </DropdownMenuItem>
        {LOCK_SCENES.map((s) => (
          <DropdownMenuItem key={s.scene} onClick={() => void fireLockScene(s)} className="text-base">
            {s.item}
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
  const dialog = (
    <AlertDialog open={!!confirm} onOpenChange={(open) => !open && !busy && setConfirm(null)}>
      <AlertDialogContent className="text-base">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-lg font-bold">{confirm && WORDS[confirm].title}</AlertDialogTitle>
          <AlertDialogDescription className="text-base">{confirm && WORDS[confirm].body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11 rounded-xl px-5 text-base" disabled={busy}>
            Cancel
          </AlertDialogCancel>
          {/* The reset is destructive: the one place the red is allowed besides an error. The import adds only. */}
          <AlertDialogAction variant={confirm === "clean" ? "destructive" : "default"} className="h-11 rounded-xl px-5 text-base" onClick={() => confirm && void run(confirm)} disabled={busy}>
            {confirm && (busy ? WORDS[confirm].busy : WORDS[confirm].action)}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { menu, dialog };
}

/** "Load demo situations" where there is nothing yet: the demo's situations added, no reset first. */
export function useLoadDemoSituations() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true);
    try {
      quietAlerts();
      const added = await api<Imported>("/demo/replays", { method: "POST" });
      await qc.invalidateQueries();
      toast.success(added.imported.length ? `${added.imported.length} demo situation${added.imported.length === 1 ? "" : "s"} added.` : "The demo situations are already here.");
    } catch (e) {
      toast.error(actionFailed(e, { not: "The demo situations were not added.", unsure: "We could not confirm that the demo situations were added." }));
    } finally {
      setBusy(false);
    }
  };
  return { load, busy };
}
