import { APARTMENT_FILE_KIND_LABEL, type CaseManual } from "@stayfix/contracts";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { FileViewer } from "@/components/apartments/files-tab";
import { api, retryUnlessRefused } from "@/lib/api";

import { GROUP_TITLE, Row } from "./ui";

/** `GET /cases/:id/manuals`. Under "apartment": an apartment's file event refetches it. */
export const caseManualsQuery = (caseId: string) =>
  queryOptions({ queryKey: ["apartment", "manuals", caseId], queryFn: () => api<CaseManual[]>(`/cases/${caseId}/manuals`), retry: retryUnlessRefused });

/**
 * The apartment's manuals and guides in the case's Documents tab: the case's appliance
 * first, each opening in the same viewer as on the apartment's page. Team only, like the whole tab; the
 * owner sees none of it. Nothing when the apartment has none.
 */
export function CaseManuals({ caseId }: { caseId: string }) {
  const { data } = useQuery(caseManualsQuery(caseId));
  const [open, setOpen] = useState<CaseManual | null>(null);
  if (!data?.length) return null;
  return (
    <section aria-label="Manuals and guides" className="flex flex-col pt-4">
      <h3 className={`m-0 ${GROUP_TITLE}`}>Manuals and guides</h3>
      {data.map((m) => (
        <Row
          key={m.fileId}
          rowKey={m.fileId}
          title={m.title}
          line={[APARTMENT_FILE_KIND_LABEL[m.kind], m.pages ? `${m.pages} ${m.pages === 1 ? "page" : "pages"}` : null].filter(Boolean).join(" · ")}
          word={m.forThisCase ? "About this case" : undefined}
          tone="strong"
          onClick={() => setOpen(m)}
        />
      ))}
      {open && <FileViewer file={{ id: open.fileId, title: open.title, mediaType: open.mediaType }} onClose={() => setOpen(null)} />}
    </section>
  );
}
