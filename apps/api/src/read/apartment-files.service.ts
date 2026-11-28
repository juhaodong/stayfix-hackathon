import { unitWhere } from "../domain/places.js";
import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, NotFoundException } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import { getPlaybook } from "@stayfix/playbook";
import { badgeOf, SAME_APPLIANCE } from "../domain/apartment-files.js";
import { ApartmentFileSchema, CaseSchema, UnitSchema, type ApartmentFile } from "../entities/index.js";

const MONTH = 30 * 86_400_000;


/** The line under the switch, when there is something to say */
function noteOf(f: Pick<ApartmentFile, "kind" | "fixieMayUse">, cited: number): string | null {
  if (f.kind === "contract") return "Never: not for guests";
  if (f.kind === "check_in") return "No codes: they come from the stay";
  if (f.fixieMayUse && cited) return `Cited ${cited} ${cited === 1 ? "time" : "times"} this month`;
  return null;
}

/**
 * An apartment's files, read: the Files tab and the manuals a case's Documents tab lists.
 * Queries only. A file's citations count every version of it (its lineage).
 */
@Injectable()
export class ApartmentFilesReadService {
  constructor(private readonly em: EntityManager) {}

  /** The apartment's current files, in the tab's order: manuals first, the contract last. */
  private async currentOf(em: EntityManager, unitId: string) {
    const ORDER: C.ApartmentFileKind[] = ["manual", "house_rules", "check_in", "floor_plan", "photos", "other", "contract"];
    const rows = await em.find(ApartmentFileSchema, { unit: unitId, removedAt: null, replacedBy: null }, { orderBy: { createdAt: "asc" } });
    return rows.sort((a, b) => ORDER.indexOf(a.kind as C.ApartmentFileKind) - ORDER.indexOf(b.kind as C.ApartmentFileKind));
  }

  /** `GET /apartments/:code/files`. */
  async view(code: string, now = new Date()): Promise<C.ApartmentFilesView> {
    const em = this.em.fork();
    const u = await em.findOne(UnitSchema, unitWhere(code), { fields: ["id", "idReference"] });
    if (!u) throw new NotFoundException(`No apartment ${code}`);
    const files = await this.currentOf(em, u.id);
    const all = await em.find(ApartmentFileSchema, { unit: u.id }, { fields: ["id", "lineage", "title"] });
    const lineageOf = new Map(all.map((f) => [f.id, f.lineage]));
    // Fixie's answers in the last 30 days that quoted one of this apartment's files (any version), never a
    // private exchange: found by the file ids in the database, not by reading every cited message.
    const ids = [...lineageOf.keys()];
    const rows: { id: string; text: string; created_at: Date; conversation_id: string; sources: C.MessageSource[] }[] = ids.length
      ? await em.getConnection().execute(
          `select m.id, m.text, m.created_at, m.conversation_id, m.sources from message m
            where m.sources is not null and m.audience <> 'private' and m.created_at >= ?
              and exists (select 1 from jsonb_array_elements(m.sources) s where s->>'fileId' in (${ids.map(() => "?").join(", ")}))
            order by m.created_at desc`,
          [new Date(now.getTime() - MONTH), ...ids],
        )
      : [];
    const cited = rows.map((r) => ({ m: { text: r.text, createdAt: new Date(r.created_at), conversation: { id: r.conversation_id } }, s: (r.sources ?? []).filter((x) => lineageOf.has(x.fileId)) })).filter((x) => x.s.length);
    const count = new Map<string, number>();
    for (const { s } of cited) for (const l of new Set(s.map((x) => lineageOf.get(x.fileId)!))) count.set(l, (count.get(l) ?? 0) + 1);

    let lastCitation: C.ApartmentFilesView["lastCitation"] = null;
    const last = cited[0];
    if (last) {
      const c = await em.findOne(CaseSchema, { conversation: last.m.conversation.id }, { orderBy: { createdAt: "desc" }, fields: ["id", "key"] });
      const src = last.s[0]!;
      const title = files.find((f) => f.lineage === lineageOf.get(src.fileId))?.title ?? all.find((f) => f.id === src.fileId)?.title ?? "a file";
      if (c) lastCitation = { group: `${u.idReference} · ${c.key}`, caseId: c.id, at: last.m.createdAt.toISOString(), text: last.m.text, fileId: src.fileId, fileTitle: title, page: src.page ?? null };
    }

    return {
      files: files.map((f) => {
        const n = count.get(f.lineage) ?? 0;
        return {
          id: f.id,
          title: f.title,
          subtitle: f.subtitle,
          kind: f.kind as C.ApartmentFileKind,
          applianceKind: (f.applianceKind ?? null) as C.ApplianceKind | null,
          mediaType: f.mediaType,
          badge: badgeOf(f.mediaType),
          pages: f.pages ?? null,
          fixieMayUse: f.kind === "contract" ? null : f.fixieMayUse,
          note: noteOf(f, n),
          version: f.version,
          updatedAt: f.createdAt.toISOString(),
          citedThisMonth: n,
        };
      }),
      lastCitation,
    };
  }

  /**
   * The manuals and guides a case's Documents tab lists: the apartment's current files but the
   * contract and photos, the case's appliance first. Team only.
   */
  async manualsOf(unitId: string, appliance: C.ApplianceKind | null): Promise<C.CaseManual[]> {
    const files = (await this.currentOf(this.em.fork(), unitId)).filter((f) => f.kind !== "contract" && f.kind !== "photos");
    const rows = files.map((f) => ({
      fileId: f.id,
      title: f.title,
      kind: f.kind as C.ApartmentFileKind,
      applianceKind: (f.applianceKind ?? null) as C.ApplianceKind | null,
      pages: f.pages ?? null,
      mediaType: f.mediaType,
      forThisCase: !!appliance && !!f.applianceKind && (SAME_APPLIANCE[appliance] ?? [appliance]).includes(f.applianceKind as C.ApplianceKind),
    }));
    return [...rows.filter((r) => r.forThisCase), ...rows.filter((r) => !r.forThisCase)];
  }

  /** `GET /cases/:id/manuals`: the case's apartment's manuals, the appliance of its playbook first. */
  async manualsOfCase(caseId: string): Promise<C.CaseManual[]> {
    const c = await this.em.fork().findOne(CaseSchema, { id: caseId }, { fields: ["id", "unit", "playbookId"] });
    if (!c) throw new NotFoundException(`No case ${caseId}`);
    return this.manualsOf(c.unit.id, getPlaybook(c.playbookId)?.selfServe?.appliance ?? null);
  }

  /** File ids → their titles (any version), for a message's citation line. */
  async titles(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await this.em.fork().find(ApartmentFileSchema, { id: { $in: [...new Set(ids)] } }, { fields: ["id", "title"] });
    return new Map(rows.map((r) => [r.id, r.title]));
  }
}
