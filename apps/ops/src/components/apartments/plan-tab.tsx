import { placeOf, placeSentence, pointInPolygon, TEAM_ONLY_KINDS, type AnchorRel, type FloorPlanEditView, type FloorPlanView, type MarkerKind, type PlanFloor, type PlanMarker } from "@stayfix/contracts";
import { CloseIcon, EyeIcon, PlusIcon } from "@stayfix/ui/compound/icon";
import { markerIcon, PlanDrawing } from "@stayfix/ui/compound/floor-plan";
import { cn } from "@stayfix/ui/lib/utils";
import { useEffect, useMemo, useState } from "react";

import { FOCUS_RING } from "@/components/shell/buttons";
import { TeamOnly } from "@/components/shell/status";

import { Btn, FilledBtn } from "./detail-ui";
import { PlanEditor, SEG, type EditorCommands } from "./plan-editor";

/**
 * The apartment's Plan tab: the plan takes the page's width under one
 * toolbar row (the floors, See it as the guest); a pin opens a small card on the plan (what Fixie says,
 * the note, Edit); editing and adding a marker happen in one dialog; the markers stand as a strip of
 * chips under the plan, a list by room when asked. Drawing switches the same panel to the editor
 * (`plan-editor.tsx`): the Markers / Drawing switch stands first in the toolbar row.
 */

export const KIND_LABEL: Record<MarkerKind, string> = {
  fuse_box: "Fuse box",
  water_main: "Water valve",
  boiler: "Boiler",
  heating: "Heating",
  router: "Wi-Fi router",
  washing_machine: "Washing machine",
  spare_key: "Spare key",
  keybox: "Keybox",
  bins: "Bins",
  fire_extinguisher: "Fire extinguisher",
  first_aid: "First aid kit",
  iron: "Iron",
  other: "Something else",
};
const RELS: AnchorRel[] = ["in", "on", "under", "above", "next to"];
const APPLIANCE: { kind: PlanMarker["applianceKind"]; label: string }[] = [
  { kind: null, label: "None" },
  { kind: "boiler", label: "Boiler" },
  { kind: "heating", label: "Heating" },
  { kind: "router", label: "Wi-Fi router" },
  { kind: "washing_machine", label: "Washing machine" },
  { kind: "dishwasher", label: "Dishwasher" },
  { kind: "oven", label: "Oven" },
  { kind: "water_main", label: "Water main" },
];

/** What the team's console sends: the plan's commands (the api answers 400 with the sentence to show). */
export type PlanCommands = {
  createMarker: (floorId: string, body: Record<string, unknown>) => Promise<PlanMarker>;
  patchMarker: (id: string, body: Record<string, unknown>) => Promise<PlanMarker>;
  deleteMarker: (id: string) => Promise<void>;
  putPhoto: (id: string, dataUrl: string) => Promise<void>;
};

/** Where Fixie says the marker is, as the console reads it; a team-only marker is never told to guests. */
export function fixieSays(m: Pick<PlanMarker, "x" | "y" | "anchor" | "visibility">, floor: PlanFloor): string {
  if (m.visibility === "team") return "Fixie never tells guests where this is.";
  const s = placeSentence(placeOf(m, floor.shapes, floor.name));
  return s ? `“${s}”` : "Fixie says only the note: this spot is in no room yet.";
}

const roomAt = (floor: PlanFloor, x: number, y: number) => floor.shapes.rooms.find((r) => r.polygon && pointInPolygon([x, y], r.polygon));

type Placing = { kind: "new" } | { kind: "move"; id: string } | null;

/** What the drawing editor needs from the page (only the team's console passes it). */
export type PlanEditing = {
  view: FloorPlanEditView | undefined;
  failed: boolean;
  commands: EditorCommands;
  /** Drawing was opened: the page starts reading the editor's view. */
  onOpen: (open: boolean) => void;
  refetch: () => Promise<unknown>;
  /** A new, empty floor of this apartment; answers its id. */
  createFloor: (name: string) => Promise<string>;
};
type Dialog = { kind: "edit"; id: string } | { kind: "new"; x: number; y: number } | null;

export function PlanTab({ plan, focus, commands, drawnBy, edit }: { plan: FloorPlanView; focus?: string; commands?: PlanCommands; drawnBy?: boolean; edit?: PlanEditing }) {
  const first = plan.floors.find((f) => f.markers.some((m) => m.id === focus)) ?? plan.floors[0];
  const [floorId, setFloorId] = useState(first?.id ?? "");
  const [sel, setSel] = useState<string | null>(focus ?? null);
  const [guest, setGuest] = useState(false);
  const [placing, setPlacing] = useState<Placing>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [listOpen, setListOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"markers" | "drawing">("markers");
  // A reload after someone else's save starts the editor again from what is stored.
  const [reloads, setReloads] = useState(0);
  const floor = plan.floors.find((f) => f.id === floorId) ?? first;
  const openDrawing = (on: boolean) => {
    setMode(on ? "drawing" : "markers");
    setPlacing(null);
    setSel(null);
    edit?.onOpen(on);
  };
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (placing) setPlacing(null);
      else if (!dialog) setSel(null);
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [placing, dialog]);
  if (!floor)
    return (
      <NoPlan
        onDraw={
          edit
            ? async () => {
                const id = await edit.createFloor("Apartment");
                setFloorId(id);
                openDrawing(true);
              }
            : undefined
        }
      />
    );
  const drawing = mode === "drawing" && !!edit;
  const editFloor = drawing ? edit!.view?.floors.find((f) => f.id === floor.id) : undefined;
  const markers = floor.markers.filter((m) => !guest || m.visibility === "everyone");
  const selected = markers.find((m) => m.id === sel) ?? null;
  const editing = dialog?.kind === "edit" ? floor.markers.find((m) => m.id === dialog.id) : undefined;

  const placed = async ([x, y]: [number, number]) => {
    if (!placing) return;
    if (placing.kind === "new") {
      setPlacing(null);
      setDialog({ kind: "new", x, y });
      return;
    }
    const id = placing.id;
    setPlacing(null);
    try {
      await commands?.patchMarker(id, { x, y });
      setSel(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The marker did not move.");
    }
  };

  return (
    <section className="grid gap-3" aria-label="Floor plan">
      <div className="overflow-hidden rounded-[20px] border border-border">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
          {edit && (
            <div role="tablist" aria-label="What to change" className="inline-flex h-9 gap-[2px] rounded-xl bg-muted p-[2px]">
              {(["markers", "drawing"] as const).map((m) => (
                <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => openDrawing(m === "drawing")} className={SEG}>
                  {m === "markers" ? "Markers" : "Drawing"}
                </button>
              ))}
            </div>
          )}
          <div role="group" aria-label="Floor" className="flex flex-wrap gap-2">
            {plan.floors.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={f.id === floor.id}
                onClick={() => {
                  setFloorId(f.id);
                  setSel(null);
                }}
                className={cn("h-9 cursor-pointer rounded-lg border border-input px-3 text-sm font-medium hover:bg-muted aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background", FOCUS_RING)}
              >
                {f.name}
              </button>
            ))}
          </div>
          {drawing && (
            <Btn
              size="sm"
              onClick={async () => {
                try {
                  setFloorId(await edit!.createFloor(`Floor ${plan.floors.length + 1}`));
                } catch (e) {
                  setError(e instanceof Error ? e.message : "The floor was not added.");
                }
              }}
            >
              <PlusIcon />
              Add a floor
            </Btn>
          )}
          <span className="flex-1" />
          {!drawing && <Btn
            size="sm"
            aria-pressed={guest}
            className={cn(guest && "border-foreground bg-foreground text-background hover:bg-foreground/90")}
            onClick={() => {
              setGuest(!guest);
              setPlacing(null);
              if (!guest && selected?.visibility === "team") setSel(null);
            }}
          >
            <EyeIcon />
            {guest ? "Seeing it as the guest" : "See it as the guest"}
          </Btn>}
        </div>
        {drawing ? (
          editFloor ? (
            <PlanEditor
              key={`${editFloor.id}:${reloads}`}
              floor={editFloor}
              commands={{
                ...edit!.commands,
                reload: () =>
                  void edit!.refetch().then(() => setReloads((n) => n + 1)),
              }}
            />
          ) : (
            <p className="m-0 p-6 text-muted-foreground">{edit!.failed ? "The drawing did not load." : "Loading the drawing…"}</p>
          )
        ) : (
        <>
        <div className="relative p-4">
          <PlanDrawing
            shapes={floor.shapes}
            label={`Floor plan of ${plan.code}, ${floor.name}`}
            pins={markers.map((m) => ({ id: m.id, kind: m.kind, name: m.name, x: m.x, y: m.y, team: m.visibility === "team" }))}
            selected={placing ? null : sel}
            onPin={placing ? undefined : (id) => setSel(id === sel ? null : id)}
            onFloor={placing ? (at) => void placed(at) : undefined}
            overlay={(at) =>
              selected && !placing ? (
                <MarkerCard m={selected} floor={floor} at={at(selected.x, selected.y)} guest={guest} canEdit={!!commands} onClose={() => setSel(null)} onEdit={() => setDialog({ kind: "edit", id: selected.id })} onMove={() => setPlacing({ kind: "move", id: selected.id })} />
              ) : null
            }
          />
          {placing && (
            <div className="pointer-events-none absolute top-6 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-lg bg-foreground px-3 py-2 font-medium whitespace-nowrap text-background">
              {placing.kind === "new" ? "Click the spot for the new marker." : "Click the marker's new spot."} Esc cancels.
            </div>
          )}
        </div>
        {error && (
          <p role="alert" className="m-0 border-t border-border px-4 py-2 text-destructive">
            {error}
          </p>
        )}
        <div className="flex items-center gap-3 border-t border-border px-4 py-3">
          {commands && !guest && (
            <Btn size="sm" aria-pressed={placing?.kind === "new"} onClick={() => setPlacing(placing?.kind === "new" ? null : { kind: "new" })}>
              <PlusIcon />
              Add a marker
            </Btn>
          )}
          <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto py-1" aria-label="Markers on this floor">
            {markers.map((m) => {
              const Glyph = markerIcon(m.kind);
              return (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={m.id === sel}
                  onClick={() => setSel(m.id === sel ? null : m.id)}
                  className={cn(
                    "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2 text-sm whitespace-nowrap hover:bg-muted aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background",
                    m.visibility === "team" ? "border-dashed border-input text-muted-foreground" : "border-input",
                    FOCUS_RING,
                  )}
                >
                  <Glyph />
                  {m.name}
                </button>
              );
            })}
            {markers.length === 0 && <span className="self-center text-muted-foreground">No markers on this floor yet.</span>}
          </div>
          <Btn size="sm" aria-expanded={listOpen} onClick={() => setListOpen(!listOpen)}>
            {listOpen ? "Hide the list" : "List by room"}
          </Btn>
        </div>
        {listOpen && <MarkerList markers={markers} floor={floor} sel={sel} onPick={setSel} />}
        <div className="flex flex-wrap items-center gap-4 border-t border-border px-4 py-3 text-muted-foreground">
          <span>
            {floor.name}
            {drawnBy !== false && ` · last changed by ${floor.updatedBy}`}
            {guest && " · Guests only ever see one marker at a time, in a plan card from Fixie, during their stay"}
          </span>
          <span className="flex-1" />
          <span className="inline-flex items-center gap-2">
            <span className="size-4 rounded-full border border-foreground" aria-hidden="true" />
            Everyone
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="size-4 rounded-full border border-dashed border-muted-foreground" aria-hidden="true" />
            Team only
          </span>
        </div>
        </>
        )}
      </div>
      {dialog && commands && (
        <div className="fixed inset-0 z-20 grid place-items-center bg-foreground/30" onClick={(e) => e.target === e.currentTarget && setDialog(null)}>
          <MarkerDialog
            floor={floor}
            marker={editing}
            at={dialog.kind === "new" ? { x: dialog.x, y: dialog.y } : undefined}
            onClose={() => setDialog(null)}
            onSave={async (body, photo) => {
              const m = editing ? await commands.patchMarker(editing.id, body) : await commands.createMarker(floor.id, body);
              if (photo) await commands.putPhoto(m.id, photo);
              setSel(m.id);
            }}
            onRemove={
              editing
                ? async () => {
                    await commands.deleteMarker(editing.id);
                    setSel(null);
                  }
                : undefined
            }
          />
        </div>
      )}
    </section>
  );
}

function NoPlan({ onDraw }: { onDraw?: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <section aria-label="Floor plan" className="grid justify-items-start gap-2 rounded-[20px] border border-border p-6">
      <b className="text-base font-semibold">No floor plan yet</b>
      <span className="text-muted-foreground">With a plan, Fixie can show a guest where the fuse box, the boiler or the bins are: one sentence and the spot on the plan. Draw the walls first, then the doors and windows on them; every area they close becomes a room you name.</span>
      {onDraw && (
        <Btn
          size="sm"
          onClick={() =>
            void onDraw().catch((e: unknown) => setError(e instanceof Error ? e.message : "The floor was not added."))
          }
        >
          <PlusIcon />
          Draw the first floor
        </Btn>
      )}
      {error && (
        <p role="alert" className="m-0 text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}

/** The small card on the plan beside the chosen pin. */
function MarkerCard({ m, floor, at, guest, canEdit, onClose, onEdit, onMove }: { m: PlanMarker; floor: PlanFloor; at: { left: string; top: string }; guest: boolean; canEdit: boolean; onClose: () => void; onEdit: () => void; onMove: () => void }) {
  const Glyph = markerIcon(m.kind);
  const left = parseFloat(at.left);
  const top = parseFloat(at.top);
  return (
    <div
      role="dialog"
      aria-label={m.name}
      className="absolute z-20 grid w-[300px] gap-2 rounded-2xl border border-border bg-card p-4 text-sm shadow-md"
      style={{ ...at, transform: `translate(${left > 58 ? "calc(-100% - 24px)" : "24px"}, ${top > 55 ? "-80%" : "-24px"})` }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-2">
        <span className={cn("grid size-7 place-items-center rounded-full border", m.visibility === "team" ? "border-dashed border-muted-foreground text-muted-foreground" : "border-foreground")}>
          <Glyph />
        </span>
        <b className="flex-1 font-semibold">{m.name}</b>
        {m.visibility === "team" ? <TeamOnly /> : <span className="text-muted-foreground">Everyone</span>}
        <Btn size="xs" icon className="w-7" aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </Btn>
      </div>
      <span>
        <span className="text-muted-foreground">Fixie says </span>
        {fixieSays(m, floor)}
      </span>
      {m.note && <span>{m.note}</span>}
      {canEdit && !guest && (
        <div className="flex gap-2">
          <Btn size="xs" onClick={onEdit}>
            Edit
          </Btn>
          <Btn size="xs" onClick={onMove}>
            Move
          </Btn>
        </div>
      )}
    </div>
  );
}

function MarkerList({ markers, floor, sel, onPick }: { markers: PlanMarker[]; floor: PlanFloor; sel: string | null; onPick: (id: string) => void }) {
  const byRoom = new Map<string, PlanMarker[]>();
  for (const m of markers) {
    const r = roomAt(floor, m.x, m.y)?.name ?? "Not in a room";
    byRoom.set(r, [...(byRoom.get(r) ?? []), m]);
  }
  return (
    <div className="grid grid-cols-4 gap-4 border-t border-border px-4 py-3">
      {[...byRoom].map(([room, ms]) => (
        <div key={room} className="grid content-start gap-1">
          <span className="text-muted-foreground">{room}</span>
          {ms.map((m) => (
            <button key={m.id} type="button" onClick={() => onPick(m.id)} aria-pressed={m.id === sel} className={cn("grid cursor-pointer rounded-lg px-2 py-1 text-left hover:bg-muted aria-pressed:bg-muted", FOCUS_RING)}>
              <span className="font-medium">{m.name}</span>
              <span className="truncate text-muted-foreground">{m.note || "No note"}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

const readFile = (file: File) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => fail(r.error);
    r.readAsDataURL(file);
  });

/** Editing a marker, or a new one at the spot clicked: everything about it in one dialog. */
export function MarkerDialog({
  floor,
  marker,
  at,
  onClose,
  onSave,
  onRemove,
}: {
  floor: PlanFloor;
  marker?: PlanMarker;
  at?: { x: number; y: number };
  onClose: () => void;
  onSave: (body: Record<string, unknown>, photo: string | null) => Promise<void>;
  onRemove?: () => Promise<void>;
}) {
  const x = marker?.x ?? at?.x ?? 0;
  const y = marker?.y ?? at?.y ?? 0;
  const room = roomAt(floor, x, y);
  const pieces = useMemo(() => floor.shapes.furniture.filter((f) => room?.polygon && pointInPolygon([f.x + f.w / 2, f.y + f.h / 2], room.polygon)), [floor, room]);
  const [kind, setKind] = useState<MarkerKind | "">(marker?.kind ?? "");
  const [name, setName] = useState(marker?.name ?? "");
  const [rel, setRel] = useState<AnchorRel | "">(marker?.anchor?.rel ?? "");
  const [piece, setPiece] = useState(marker?.anchor?.furnitureId ?? "");
  const [note, setNote] = useState(marker?.note ?? "");
  const [appliance, setAppliance] = useState<PlanMarker["applianceKind"]>(marker?.applianceKind ?? null);
  const locked = kind !== "" && TEAM_ONLY_KINDS.includes(kind);
  const [team, setTeam] = useState(marker?.visibility === "team");
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const anchor = rel && piece ? { furnitureId: piece, rel } : null;
  const preview = fixieSays({ x, y, anchor, visibility: team || locked ? "team" : "everyone" }, floor);
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    run(() =>
      onSave(
        {
          kind,
          name: name.trim() || (kind ? KIND_LABEL[kind] : ""),
          ...(marker ? {} : { x, y }),
          anchor,
          note: note.trim(),
          applianceKind: appliance,
          ...(locked ? {} : { visibility: team ? "team" : "everyone" }),
        },
        photo,
      ),
    );
  const field = "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-foreground";
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="marker-dialog-title" className="grid w-[620px] gap-4 rounded-3xl border border-border bg-card p-6 shadow-md">
      <div className="flex items-center gap-3">
        <b id="marker-dialog-title" className="flex-1 text-lg font-bold">
          {marker ? "Edit marker" : "New marker"}
        </b>
        <span className="text-muted-foreground">{room?.name ?? "Not in a room"}</span>
        <Btn size="sm" icon aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </Btn>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <label className="grid gap-2">
          <span className="text-muted-foreground">Kind</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as MarkerKind)} className={field}>
            {!marker && <option value="">Choose a kind</option>}
            {(Object.keys(KIND_LABEL) as MarkerKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-2">
          <span className="text-muted-foreground">Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={kind ? KIND_LABEL[kind] : "What guests call it"} className={field} />
        </label>
        <div className="col-span-2 grid gap-2">
          <span className="text-muted-foreground">Where, on the plan</span>
          <div className="grid grid-cols-[160px_1fr] gap-2">
            <select aria-label="How it sits" value={rel} onChange={(e) => setRel(e.target.value as AnchorRel)} className={field}>
              <option value="">No furniture</option>
              {RELS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <select aria-label="Furniture" value={piece} disabled={!rel} onChange={(e) => setPiece(e.target.value)} className={field}>
              <option value="">{pieces.length ? "Choose a piece" : "No furniture in this room"}</option>
              {pieces.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
          <span className="text-muted-foreground">Fixie says {preview} The room and the nearest door or furniture come from where the pin sits.</span>
        </div>
        <label className="col-span-2 grid gap-2">
          <span className="text-muted-foreground">{team || locked ? "Note for the team" : "Note for the guest"}</span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="How to use it, what to look for" className="w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:border-foreground" />
        </label>
        <label className="grid gap-2">
          <span className="text-muted-foreground">Photo</span>
          <span className="flex items-center gap-3">
            <span className={cn("inline-flex h-9 cursor-pointer items-center rounded-lg border border-input px-3 font-medium hover:bg-muted has-focus-visible:outline-2 has-focus-visible:outline-primary")}>
              {marker?.photoId || photo ? "Replace the photo" : "Add a photo"}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={async (e) => setPhoto(e.target.files?.[0] ? await readFile(e.target.files[0]) : null)} />
            </span>
            <span className="text-muted-foreground">{photo ? "New, saved with the marker" : marker?.photoId ? "Has a photo" : "No photo yet"}</span>
          </span>
          {!(team || locked) && <span className="text-muted-foreground">Guests may see this photo. No codes or keys in it.</span>}
        </label>
        <label className="grid gap-2">
          <span className="text-muted-foreground">Appliance and manual</span>
          <select value={appliance ?? ""} onChange={(e) => setAppliance((e.target.value || null) as PlanMarker["applianceKind"])} className={field}>
            {APPLIANCE.map((a) => (
              <option key={a.label} value={a.kind ?? ""}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <div className="col-span-2 grid gap-2">
          <span className="text-muted-foreground">Who sees it</span>
          <div className="flex flex-wrap items-center gap-3">
            <div role="group" aria-label="Who sees it" className="inline-flex h-9 overflow-hidden rounded-lg border border-input">
              {(["everyone", "team"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={v === "team" ? team || locked : !team && !locked}
                  disabled={locked && v === "everyone"}
                  onClick={() => setTeam(v === "team")}
                  className={cn("cursor-pointer px-3 text-sm font-medium hover:bg-muted disabled:cursor-default disabled:text-muted-foreground aria-pressed:bg-muted aria-pressed:font-semibold", FOCUS_RING)}
                >
                  {v === "team" ? "Team only" : "Everyone"}
                </button>
              ))}
            </div>
            <span className="text-muted-foreground">{locked ? "Spare keys and keyboxes are always team only." : team ? "Never shown to guests or the owner." : "Fixie may send it to the guest in a plan card during the stay. The owner sees it."}</span>
          </div>
        </div>
      </div>
      {error && (
        <p role="alert" className="m-0 text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center gap-2">
        {onRemove &&
          (confirmRemove ? (
            <>
              <span>Remove the {marker!.name.toLowerCase()}?</span>
              <Btn size="sm" disabled={busy} onClick={() => void run(onRemove)}>
                Remove
              </Btn>
              <Btn size="sm" onClick={() => setConfirmRemove(false)}>
                Keep it
              </Btn>
            </>
          ) : (
            <Btn size="sm" onClick={() => setConfirmRemove(true)}>
              Remove
            </Btn>
          ))}
        <span className="flex-1" />
        <Btn onClick={onClose}>Cancel</Btn>
        <FilledBtn disabled={busy || !kind} onClick={() => void save()}>
          {marker ? "Save" : "Add marker"}
        </FilledBtn>
      </div>
    </div>
  );
}
