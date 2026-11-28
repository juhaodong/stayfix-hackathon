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
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { QuietButton } from "@/components/shell/buttons";
import { API_URL, FIXTURES, send } from "@/lib/api";
import { failure } from "@/lib/queries-docs";

/** Whether this api runs the demo (DEMO_RESET on): only then is there demo data to import. */
const demoQuery = queryOptions({
  queryKey: ["demo-available"],
  queryFn: async () => {
    if (FIXTURES) return false;
    const res = await fetch(`${API_URL}/health`);
    return res.ok && ((await res.json()) as { demo?: boolean }).demo === true;
  },
  staleTime: 5 * 60_000,
  retry: false,
});

type Imported = { imported: string[]; already: string[]; skipped: string[] };

const said = (r: Imported) =>
  [
    r.imported.length ? `${r.imported.length} situation${r.imported.length === 1 ? "" : "s"} imported (${r.imported.join(", ")})` : "Nothing new to import",
    r.already.length ? `${r.already.length} already there` : null,
    r.skipped.length ? `${r.skipped.length} skipped` : null,
  ]
    .filter(Boolean)
    .join(" · ");

/** "Import demo data": the demo's frozen situations, on request, with a confirmation first. */
export function ImportDemoData() {
  const { data: demo } = useQuery(demoQuery);
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const importIt = useMutation({
    mutationFn: () => send<Imported>("POST", "/demo/replays"),
    onSuccess: (r) => {
      toast.success(said(r));
      void qc.invalidateQueries();
    },
    onError: (e) => toast.error(failure(e)),
  });
  if (!demo) return null;
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <QuietButton size="sm" disabled={importIt.isPending} onClick={() => setOpen(true)}>
        {importIt.isPending ? "Importing…" : "Import demo data"}
      </QuietButton>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Import the demo's situations?</AlertDialogTitle>
          <AlertDialogDescription>
            Adds the demo's guest situations with their chats, cases and jobs, as if they happened in the last two hours. Situations already here stay as they are. A demo reset removes them again.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => importIt.mutate()}>Import</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
