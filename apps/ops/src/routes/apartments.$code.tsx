import type { AccessSecret, ApartmentCodeReveal, ChangeAccessCode, PatchApartmentFile, PatchApartmentFixie, PlanFloor, PlanMarker, PlanUnderlay } from "@stayfix/contracts";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { MaintenanceTab, OpenCasesTab } from "@/components/apartments/apartment-work";
import { CalendarTab } from "@/components/apartments/detail-calendar";
import { ApartmentHeader, FactStrip } from "@/components/apartments/detail-header";
import { AccessPage, ChangeCodeDialog, DetailsPage, TeamsTable } from "@/components/apartments/detail-tabs";
import { FilesTab, FileViewer, readUpload } from "@/components/apartments/files-tab";
import { FixieTab } from "@/components/apartments/fixie-tab";
import { apartmentAccessQuery, apartmentCalendarQuery, apartmentFilesQuery, apartmentFixieQuery, apartmentDetailsQuery, apartmentPlanEditQuery, apartmentPlanQuery, apartmentTeamsQuery, apartmentViewQuery } from "@/components/apartments/queries";
import type { EditorCommands } from "@/components/apartments/plan-editor";
import { PlanTab, type PlanCommands } from "@/components/apartments/plan-tab";
import { FOCUS_RING } from "@/components/shell/buttons";
import { PAGE_COLUMN } from "@/components/shell/panel";
import { api, API_URL, ApiError, ME, send } from "@/lib/api";
import { usePanel } from "@/lib/panel";
import { useNow } from "@/lib/use-now";

import { Failed, Loading } from "./-ref/ref-page";

type Tab = "plan" | "files" | "access" | "fixie" | "details" | "teams" | "cases" | "work" | "calendar";
const TABS: { id: Tab; label: string }[] = [
  { id: "plan", label: "Plan" },
  { id: "files", label: "Files" },
  { id: "access", label: "Access" },
  { id: "fixie", label: "Fixie" },
  { id: "details", label: "Details" },
  { id: "teams", label: "Teams" },
  { id: "cases", label: "Open cases" },
  { id: "work", label: "Maintenance" },
  { id: "calendar", label: "Calendar" },
];

export const Route = createFileRoute("/apartments/$code")({
  validateSearch: (s: Record<string, unknown>): { section?: Tab; cal?: "week" | "month"; marker?: string } => ({
    // Not `tab`: the root keeps that for the case panel (lib/panel.ts).
    section: TABS.some((t) => t.id === s.section) ? (s.section as Tab) : undefined,
    // The calendar opens on the week; `month` is the other view (`week` is still read, as the default).
    cal: s.cal === "month" ? "month" : s.cal === "week" ? "week" : undefined,
    // A marker to open on the Plan tab (the team panel's "Open on the apartment page").
    marker: typeof s.marker === "string" && s.marker ? s.marker : undefined,
  }),
  component: Apartment,
});

/**
 * One apartment's knowledge: the header and the four facts on top; then the tabs: Plan
 * (the floor plan and its markers), Files (manuals and guides as Fixie's knowledge), Access (the steps,
 * the codes behind a logged Show, the Wi-Fi, the changes), Details (where it is, the owner, good to know,
 * the appliances) and Teams; then its open cases (the whole building's too), its maintenance by day, and
 * Calendar (by the hour, the week first, or by night).
 */
function Apartment() {
  const { code } = Route.useParams();
  const search = Route.useSearch();
  const tab: Tab = search.section ?? "plan";
  const navigate = useNavigate();
  const panel = usePanel();
  const now = new Date(useNow(60_000));
  const qc = useQueryClient();
  const view = useQuery(apartmentViewQuery(code));
  const cal = useQuery({ ...apartmentCalendarQuery(code), enabled: tab === "calendar" });
  const teams = useQuery({ ...apartmentTeamsQuery(code), enabled: tab === "teams" });
  const access = useQuery({ ...apartmentAccessQuery(code), enabled: tab === "access" });
  const details = useQuery({ ...apartmentDetailsQuery(code), enabled: tab === "details" });
  const files = useQuery({ ...apartmentFilesQuery(code), enabled: tab === "files" });
  const fixie = useQuery({ ...apartmentFixieQuery(code), enabled: tab === "fixie" });
  const [viewing, setViewing] = useState<{ file: { id: string; title: string; mediaType: string }; page?: number | null } | null>(null);
  const plan = useQuery({ ...apartmentPlanQuery(code), enabled: tab === "plan" });
  // The drawing editor's read, only once someone opens Drawing (it carries the tracing underlay).
  const [drawing, setDrawing] = useState(false);
  const planEdit = useQuery({ ...apartmentPlanEditQuery(code), enabled: tab === "plan" && drawing });
  const [changing, setChanging] = useState<AccessSecret | null>(null);
  const go = (s: { section?: Tab; cal?: "week" | "month" }) => void navigate({ to: "/apartments/$code", params: { code }, search: { ...search, ...s }, replace: true });

  if (view.isPending) return <Loading label="Loading the apartment" />;
  if (view.error) return <Failed title={view.error instanceof ApiError && view.error.status === 404 ? "Apartment not found" : "This apartment did not load"} error={view.error} retry={() => void view.refetch()} />;
  const v = view.data;
  const reveal = (which: AccessSecret) => api<ApartmentCodeReveal>(`/apartments/${code}/access/codes/${which}/show`, { method: "POST" });
  const change = async (input: ChangeAccessCode) => {
    await send("POST", `/apartments/${code}/access/codes`, input);
    await qc.invalidateQueries({ queryKey: ["apartment", code] });
  };
  const patchFixie = async (patch: PatchApartmentFixie) => {
    await send("PATCH", `/apartments/${code}/fixie`, patch);
    await qc.invalidateQueries({ queryKey: ["apartment", code, "fixie"] });
  };
  const refetchFiles = () => qc.invalidateQueries({ queryKey: ["apartment", code, "files"] });
  const uploadFiles = async (list: File[]) => {
    for (const f of list) await send("POST", `/apartments/${code}/files`, await readUpload(f));
    await refetchFiles();
  };
  const replaceFile = async (id: string, f: File) => {
    await send("PUT", `/files/${id}`, await readUpload(f));
    await refetchFiles();
  };
  const patchFile = async (id: string, patch: PatchApartmentFile) => {
    await send("PATCH", `/files/${id}`, patch);
    await refetchFiles();
  };
  const removeFile = async (id: string) => {
    await send("DELETE", `/files/${id}`);
    await refetchFiles();
  };
  const refreshPlan = () => qc.invalidateQueries({ queryKey: ["apartment", code, "plan"] });
  const commands: PlanCommands = {
    createMarker: async (floorId, body) => {
      const m = await send<PlanMarker>("POST", `/floors/${floorId}/markers`, body);
      await refreshPlan();
      return m;
    },
    patchMarker: async (id, body) => {
      const m = await send<PlanMarker>("PATCH", `/markers/${id}`, body);
      await refreshPlan();
      return m;
    },
    deleteMarker: async (id) => {
      await send("DELETE", `/markers/${id}`);
      await refreshPlan();
    },
    putPhoto: async (id, dataUrl) => {
      await api(`/markers/${id}/photo`, { method: "PUT", body: JSON.stringify({ dataUrl }) });
      await refreshPlan();
    },
  };
  const editor: EditorCommands = {
    putShapes: async (floorId, shapes, updatedAt) => {
      const f = await send<PlanFloor>("PUT", `/floors/${floorId}/shapes`, { shapes, updatedAt });
      // The markers' view reads the new rooms; the editor keeps its own drawing (no refetch of the edit read).
      await qc.invalidateQueries({ queryKey: ["apartment", code, "plan"], exact: true });
      return f;
    },
    putUnderlay: (floorId, body) => send<PlanUnderlay>("PUT", `/floors/${floorId}/underlay`, body),
    deleteUnderlay: async (floorId) => {
      await send("DELETE", `/floors/${floorId}/underlay`);
    },
    underlayUrl: (floorId, attachmentId) => `${API_URL}/floors/${floorId}/underlay?staff=${encodeURIComponent(ME.id)}&v=${attachmentId}`,
    reload: () => void planEdit.refetch(),
  };
  const createFloor = async (name: string) => {
    const f = await send<PlanFloor>("POST", `/apartments/${code}/plan/floors`, { name, scope: "unit" });
    await qc.invalidateQueries({ queryKey: ["apartment", code, "plan"] });
    return f.id;
  };
  const label = (which: AccessSecret) => access.data?.steps.find((s) => s.code?.which === which)?.code?.label ?? "Wi-Fi password";

  return (
    <div className="flex flex-1 flex-col bg-background">
      <div className={`${PAGE_COLUMN} flex flex-col gap-8 pt-8 pb-12 text-sm leading-[1.5]`}>
        <ApartmentHeader view={v} onBack={() => void navigate({ to: "/apartments" })} />
        <FactStrip facts={v.facts} />
        <div role="tablist" aria-label="About this apartment" className="-mb-4 flex gap-6 border-b border-border">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => go({ section: t.id === "plan" ? undefined : t.id })}
              className={cn("-mb-px cursor-pointer border-b-2 border-transparent pt-2 pb-3 text-base font-medium text-muted-foreground hover:text-foreground aria-selected:border-foreground aria-selected:font-semibold aria-selected:text-foreground", FOCUS_RING)}
            >
              {t.label}
            </button>
          ))}
        </div>
        {tab === "calendar" && cal.data && <CalendarTab cal={cal.data} view={search.cal === "month" ? "month" : "week"} onView={(x) => go({ cal: x === "month" ? "month" : undefined })} />}
        {tab === "plan" && plan.data && <PlanTab plan={plan.data} focus={search.marker} commands={commands} edit={{ view: planEdit.data, failed: !!planEdit.error, commands: editor, onOpen: setDrawing, refetch: () => planEdit.refetch(), createFloor }} />}
        {tab === "files" && files.data && (
          <FilesTab
            view={files.data}
            onUpload={uploadFiles}
            onReplace={replaceFile}
            onPatch={patchFile}
            onRemove={removeFile}
            onOpen={(file, page) => setViewing({ file, page })}
            onOpenCase={(id) => panel.openCase(id)}
          />
        )}
        {tab === "fixie" && fixie.data && <FixieTab view={fixie.data} onSet={(permission, on) => patchFixie({ permission, on })} onRefundMax={(refundMaxEur) => patchFixie({ refundMaxEur })} />}
        {tab === "teams" && teams.data && <TeamsTable view={teams.data} />}
        {tab === "cases" && <OpenCasesTab place={{ code, buildingId: v.place.buildingId ?? null }} now={now} onOpenCase={(id) => panel.openCase(id)} />}
        {tab === "work" && <MaintenanceTab place={{ code, buildingId: v.place.buildingId ?? null }} now={now} onOpenCase={(id) => panel.openCase(id)} />}
        {tab === "access" && access.data && <AccessPage view={access.data} onShow={reveal} onChange={setChanging} />}
        {tab === "details" && details.data && <DetailsPage view={details.data} city={v.place.city} at={v.place.lat !== null && v.place.lng !== null ? { lat: v.place.lat, lng: v.place.lng } : null} />}
      </div>
      {viewing && <FileViewer file={viewing.file} page={viewing.page} onClose={() => setViewing(null)} />}
      {changing && (
        <div className="fixed inset-0 z-20 grid place-items-center bg-foreground/30">
          <ChangeCodeDialog
            which={changing}
            label={label(changing)}
            staying={v.now.staying?.person.name ?? null}
            turnover={v.now.staying ? "when the guest leaves" : "now"}
            onSubmit={change}
            onClose={() => setChanging(null)}
          />
        </div>
      )}
    </div>
  );
}
