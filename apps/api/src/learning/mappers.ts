import type { PlaybookProposal as PlaybookProposalDto } from "@stayfix/contracts";
import type { PlaybookProposal } from "./entities.js";

export function toProposalDto(p: PlaybookProposal): PlaybookProposalDto {
  return {
    id: p.id,
    kind: p.kind,
    playbookId: p.playbookId,
    playbookTitle: p.playbookTitle,
    headline: p.headline,
    finding: p.finding,
    summary: p.summary,
    caseIds: p.caseIds,
    draft: p.draft,
    changes: p.changes,
    status: p.status,
    createdAt: p.createdAt.toISOString(),
    decidedBy: p.decidedBy ?? null,
    decidedAt: p.decidedAt?.toISOString() ?? null,
    ...(p.kind === "edit" ? { writtenWith: p.writtenWith ?? null, author: p.createdBy } : {}),
  };
}
