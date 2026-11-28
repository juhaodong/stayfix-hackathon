import type { OwnerPaper } from "@stayfix/contracts";
import { DownloadIcon } from "@stayfix/ui/compound/icon";
import { ScaledPaper, usePrintPaper } from "@stayfix/ui/compound/paper";
import { Button } from "@stayfix/ui/core/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@stayfix/ui/core/components/ui/dialog";
import { Skeleton } from "@stayfix/ui/core/components/ui/skeleton";
import { useQuery } from "@tanstack/react-query";

import { API_URL, api, type SignedIn } from "@/lib/api";

const photoUrl = (id: string) => `${API_URL}/attachments/${id}`;

/**
 * A paper sent to this owner, read-only: the same A4 sheet the console shows, from the
 * owner-safe endpoint (`GET /owners/:id/documents/:docId`). "Download" prints only the sheet.
 */
export function PaperDialog({ me, paperId, onClose }: { me: SignedIn; paperId: string | null; onClose: () => void }) {
  const paper = useQuery({
    queryKey: ["owner-paper", me.id, paperId],
    queryFn: () => api<OwnerPaper>(`/owners/${me.id}/documents/${paperId}`, { as: me }),
    enabled: !!paperId,
    // Read again each time it is opened: a cost approval is signed or declined after the decision.
    staleTime: 0,
  });
  const { print, copy } = usePrintPaper(paper.data?.body, photoUrl);
  return (
    <Dialog open={!!paperId} onOpenChange={(open) => !open && onClose()}>
      {/* One column that never grows past the dialog: a long title truncates, the sheet scales. */}
      <DialogContent className="grid-cols-[minmax(0,1fr)] gap-6 p-6 sm:max-w-3xl sm:p-8">
        <div className="flex min-w-0 items-center gap-4 pr-12">
          <DialogTitle className="min-w-0 flex-1 leading-normal">{paper.data?.title ?? "Paper"}</DialogTitle>
          {/* On a phone the word goes (kept for screen readers) so the paper's name fits on one line. */}
          <Button variant="outline" onClick={print} disabled={!paper.data} className="max-sm:px-2">
            <DownloadIcon /> <span className="max-sm:sr-only">Download</span>
          </Button>
        </div>
        {paper.isError && <p className="text-sm text-muted-foreground">This paper could not be opened.</p>}
        {!paper.data && !paper.isError && <Skeleton className="aspect-[794/1123] w-full rounded-xl" />}
        {paper.data && <ScaledPaper body={paper.data.body} photoUrl={photoUrl} />}
        {copy}
      </DialogContent>
    </Dialog>
  );
}
