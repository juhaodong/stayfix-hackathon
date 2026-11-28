import type { MouseEvent, ReactNode } from "react"

import { cn } from "../lib/utils"
import {
  BoltIcon,
  DropIcon,
  FireIcon,
  FlameIcon,
  KeyIcon,
  LockIcon,
  MapPinIcon,
  MedicalKitIcon,
  RouterIcon,
  TagIcon,
  ThermometerIcon,
  TrashIcon,
  WasherIcon,
  type IconType,
} from "./icon"

/**
 * One floor of an apartment's plan, drawn: walls with their doors and windows, the furniture as
 * simple top-view symbols, the rooms' names, and the markers as pins. The same drawing everywhere: the
 * console's Plan tab and team panel, the owner portal and the guest's plan card. Shapes are the api's
 * `FloorShapes` (metres, origin top-left); typed here by their shape so the kit needs no contracts.
 */

type Pt = [number, number]
export type PlanShapes = {
  size: [number, number]
  walls: { id: string; from: Pt; to: Pt; thick: number; outer?: boolean }[]
  openings: { id: string; type: "door" | "opening" | "window"; wall: string; at: number; len: number; hinge?: "start" | "end"; opens?: "left" | "right"; entrance?: boolean; name?: string }[]
  rooms: { id: string; name: string; label: Pt; polygon?: Pt[] }[]
  furniture: { id: string; type: string; name: string; x: number; y: number; w: number; h: number; rot: 0 | 90 | 180 | 270 }[]
}
export type PlanPin = { id: string; kind: string; name: string; x: number; y: number; team?: boolean }
/** A part of the floor to show, in metres: the whole floor by default. */
export type PlanCrop = { x: number; y: number; w: number; h: number }

const KIND_ICON: Record<string, IconType> = {
  fuse_box: BoltIcon,
  water_main: DropIcon,
  boiler: FlameIcon,
  heating: ThermometerIcon,
  router: RouterIcon,
  washing_machine: WasherIcon,
  spare_key: KeyIcon,
  keybox: LockIcon,
  bins: TrashIcon,
  fire_extinguisher: FireIcon,
  first_aid: MedicalKitIcon,
  iron: TagIcon,
}
/** The icon a marker of this kind carries. */
export const markerIcon = (kind: string): IconType => KIND_ICON[kind] ?? MapPinIcon

/** The box a whole floor takes, with room for the entrance's name under the outer wall. */
export function floorBox(shapes: Pick<PlanShapes, "size">): PlanCrop {
  return { x: -0.6, y: -0.6, w: shapes.size[0] + 1.2, h: shapes.size[1] + 1.7 }
}

/** The room's box plus a margin, to crop a card to it (the room the marker is in). */
export function roomBox(shapes: PlanShapes, roomName: string | null, margin = 0.45): PlanCrop | null {
  const poly = shapes.rooms.find((r) => r.name === roomName)?.polygon
  if (!poly?.length) return null
  const xs = poly.map((p) => p[0])
  const ys = poly.map((p) => p[1])
  const x = Math.min(...xs) - margin
  const y = Math.min(...ys) - margin
  return { x, y, w: Math.max(...xs) + margin - x, h: Math.max(...ys) + margin + 0.4 - y }
}

/** SVG units per metre (centimetres): every drawing of a plan, the editor's too, uses this scale. */
export const S = 100

/**
 * Whether a room's name is drawn: by `roomNames`, and in a crop only when the whole name fits inside it
 * (about 0.11 m per character either side of its label at a card's scale, 0.3 m of height), so a card
 * never shows half a word ("ving + kitchen").
 */
function roomNameShown(r: { name: string; label: Pt }, names: "all" | "room" | "none", room: string | null | undefined, crop: PlanCrop | null): boolean {
  if (names === "none") return false
  if (names === "room" && r.name !== room) return false
  if (!crop) return true
  const half = (r.name.length * 0.11) / 2 + 0.1
  return r.label[0] - half >= crop.x && r.label[0] + half <= crop.x + crop.w && r.label[1] - 0.2 >= crop.y && r.label[1] + 0.2 <= crop.y + crop.h
}

function wallAt(w: PlanShapes["walls"][number], at: number): Pt {
  const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) || 1
  return [w.from[0] + ((w.to[0] - w.from[0]) * at) / L, w.from[1] + ((w.to[1] - w.from[1]) * at) / L]
}

/** A door, an opening or a window cut into its wall (the editor draws them the same way). */
export function Opening({ o, w }: { o: PlanShapes["openings"][number]; w: PlanShapes["walls"][number] }) {
  const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) || 1
  const ux = (w.to[0] - w.from[0]) / L
  const uy = (w.to[1] - w.from[1]) / L
  const nx = uy
  const ny = -ux // the wall's left, looking from `from` to `to` (y down)
  const A = wallAt(w, o.at)
  const B = wallAt(w, o.at + o.len)
  const th = w.thick * S
  const cut = <line x1={A[0] * S} y1={A[1] * S} x2={B[0] * S} y2={B[1] * S} stroke="var(--color-background)" strokeWidth={th + 2} />
  const jamb = (p: Pt, key: string) => (
    <line key={key} x1={p[0] * S + (nx * th) / 2} y1={p[1] * S + (ny * th) / 2} x2={p[0] * S - (nx * th) / 2} y2={p[1] * S - (ny * th) / 2} stroke="currentColor" strokeWidth={2} vectorEffect="non-scaling-stroke" />
  )
  if (o.type === "window") {
    const k = th / 2 - 1
    return (
      <g>
        {cut}
        {[k, -k].map((d) => (
          <line key={d} x1={A[0] * S + nx * d} y1={A[1] * S + ny * d} x2={B[0] * S + nx * d} y2={B[1] * S + ny * d} stroke="currentColor" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        ))}
        {jamb(A, "a")}
        {jamb(B, "b")}
      </g>
    )
  }
  if (o.type === "opening") return <g>{cut}{jamb(A, "a")}{jamb(B, "b")}</g>
  const H = o.hinge === "end" ? B : A
  const C = o.hinge === "end" ? A : B
  const sg = o.opens === "right" ? -1 : 1
  const Lp: Pt = [H[0] + nx * sg * o.len, H[1] + ny * sg * o.len]
  const aL = Math.atan2(Lp[1] - H[1], Lp[0] - H[0])
  const aC = Math.atan2(C[1] - H[1], C[0] - H[0])
  const sweep = (aC - aL + 2 * Math.PI) % (2 * Math.PI) < Math.PI ? 1 : 0
  return (
    <g>
      {cut}
      {jamb(A, "a")}
      {jamb(B, "b")}
      <line x1={H[0] * S} y1={H[1] * S} x2={Lp[0] * S} y2={Lp[1] * S} stroke="currentColor" strokeWidth={o.entrance ? 3 : 1.5} vectorEffect="non-scaling-stroke" />
      <path d={`M${Lp[0] * S} ${Lp[1] * S} A ${o.len * S} ${o.len * S} 0 0 ${sweep} ${C[0] * S} ${C[1] * S}`} fill="none" stroke="var(--color-muted-foreground)" strokeWidth={1} strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
    </g>
  )
}

/** A piece of furniture's symbol in its own box (head or back at the top), turned into place. */
export function Symbol({ type, W, H }: { type: string; W: number; H: number }) {
  const F = { fill: "var(--color-muted)", stroke: "var(--color-muted-foreground)", strokeWidth: 1, vectorEffect: "non-scaling-stroke" as const }
  const L = { fill: "none", stroke: "var(--color-muted-foreground)", strokeWidth: 1, vectorEffect: "non-scaling-stroke" as const }
  const mn = Math.min(W, H)
  switch (type) {
    case "bed2":
    case "bed1": {
      const pw = type === "bed2" ? W * 0.38 : W * 0.6
      return (
        <>
          <rect width={W} height={H} rx={3} {...F} />
          {type === "bed2" ? (
            <>
              <rect x={W * 0.08} y={H * 0.05} width={pw} height={H * 0.14} rx={4} {...F} fill="var(--color-background)" />
              <rect x={W * 0.54} y={H * 0.05} width={pw} height={H * 0.14} rx={4} {...F} fill="var(--color-background)" />
            </>
          ) : (
            <rect x={W * 0.2} y={H * 0.05} width={pw} height={H * 0.14} rx={4} {...F} fill="var(--color-background)" />
          )}
          <line x1={0} y1={H * 0.28} x2={W} y2={H * 0.28} {...L} />
        </>
      )
    }
    case "sofa":
      return (
        <>
          <rect width={W} height={H} rx={6} {...F} />
          <rect width={W} height={H * 0.3} rx={6} {...F} />
          <rect width={W * 0.1} height={H} rx={4} {...F} />
          <rect x={W * 0.9} width={W * 0.1} height={H} rx={4} {...F} />
          <line x1={W / 2} y1={H * 0.3} x2={W / 2} y2={H} {...L} />
        </>
      )
    case "table": {
      const tw = W * 0.66
      const th = H * 0.5
      const tx = (W - tw) / 2
      const ty = (H - th) / 2
      const cw = W * 0.22
      const ch = H * 0.17
      return (
        <>
          <rect x={tx} y={ty} width={tw} height={th} rx={3} {...F} />
          {[
            [W * 0.24, ty - ch - 2],
            [W * 0.54, ty - ch - 2],
            [W * 0.24, ty + th + 2],
            [W * 0.54, ty + th + 2],
          ].map(([x, y], i) => (
            <rect key={i} x={x} y={y} width={cw} height={ch} rx={3} {...F} />
          ))}
        </>
      )
    }
    case "wardrobe":
      return (
        <>
          <rect width={W} height={H} {...F} />
          <line x1={W * 0.04} y1={H * 0.5} x2={W * 0.96} y2={H * 0.5} {...L} strokeDasharray="4 3" />
        </>
      )
    case "cupboard":
    case "shower":
      return (
        <>
          <rect width={W} height={H} {...F} />
          <path d={`M0 0L${W} ${H}M${W} 0L0 ${H}`} {...L} />
        </>
      )
    case "sink":
      return (
        <>
          <rect x={W * 0.08} y={H * 0.15} width={W * 0.84} height={H * 0.72} rx={mn * 0.18} {...F} fill="var(--color-background)" />
          <circle cx={W / 2} cy={H * 0.52} r={mn * 0.06} {...L} />
        </>
      )
    case "hob":
      return (
        <>
          {[
            [0.28, 0.3],
            [0.72, 0.3],
            [0.28, 0.72],
            [0.72, 0.72],
          ].map(([a, b], i) => (
            <circle key={i} cx={W * a!} cy={H * b!} r={mn * (i % 3 ? 0.14 : 0.18)} {...L} />
          ))}
        </>
      )
    case "fridge":
      return (
        <>
          <rect width={W} height={H} {...F} />
          <line x1={W * 0.12} y1={H * 0.85} x2={W * 0.88} y2={H * 0.85} {...L} />
        </>
      )
    case "bath":
      return (
        <>
          <rect width={W} height={H} rx={4} {...F} />
          <rect x={W * 0.06} y={H * 0.14} width={W * 0.88} height={H * 0.72} rx={mn * 0.3} {...L} fill="var(--color-background)" />
        </>
      )
    case "wc":
      return (
        <>
          <rect x={W * 0.1} width={W * 0.8} height={H * 0.26} rx={3} {...F} />
          <ellipse cx={W / 2} cy={H * 0.6} rx={W * 0.4} ry={H * 0.36} {...F} fill="var(--color-background)" />
        </>
      )
    case "basin":
      return (
        <>
          <rect width={W} height={H} rx={4} {...F} />
          <ellipse cx={W / 2} cy={H * 0.55} rx={W * 0.34} ry={H * 0.3} {...L} fill="var(--color-background)" />
        </>
      )
    case "washer":
      return (
        <>
          <rect width={W} height={H} rx={3} {...F} />
          <circle cx={W / 2} cy={H * 0.55} r={mn * 0.3} {...L} fill="var(--color-background)" />
        </>
      )
    case "desk":
      return (
        <>
          <rect width={W} height={H * 0.62} {...F} />
          <rect x={W * 0.34} y={H * 0.68} width={W * 0.32} height={H * 0.3} rx={4} {...F} />
        </>
      )
    case "radiator":
    case "racks":
      return (
        <>
          <rect width={W} height={H} {...F} />
          {Array.from({ length: 6 }, (_, i) => (
            <line key={i} x1={(W * (i + 1)) / 7} y1={0} x2={(W * (i + 1)) / 7} y2={H} {...L} />
          ))}
        </>
      )
    case "bins":
      return (
        <>
          {[0, 1, 2].map((i) => (
            <rect key={i} x={(i * W) / 3 + 3} width={W / 3 - 6} height={H} rx={4} {...F} />
          ))}
        </>
      )
    default:
      return (
        <>
          <rect width={W} height={H} {...F} />
          {type === "cabinet" && <line x1={W * 0.06} y1={H * 0.8} x2={W * 0.94} y2={H * 0.8} {...L} />}
        </>
      )
  }
}

/** A piece of furniture placed on the floor: its symbol turned into its box. */
export function Furniture({ f }: { f: PlanShapes["furniture"][number] }) {
  const turned = f.rot % 180 !== 0
  const W = (turned ? f.h : f.w) * S
  const H = (turned ? f.w : f.h) * S
  return (
    <g transform={`translate(${(f.x + f.w / 2) * S} ${(f.y + f.h / 2) * S}) rotate(${f.rot}) translate(${-W / 2} ${-H / 2})`}>
      <Symbol type={f.type} W={W} H={H} />
    </g>
  )
}

export type PlanDrawingProps = {
  shapes: PlanShapes
  pins?: PlanPin[]
  /** The pin that is chosen: drawn filled and larger. */
  selected?: string | null
  /** Fade every other pin. */
  dimOthers?: boolean
  /** The room to tint (the room the chosen marker is in). */
  room?: string | null
  /** Furniture to name on the drawing, by id: under or over the piece. */
  furnitureLabels?: Record<string, "above" | "below">
  /** Name the entrance under the outer wall. */
  entranceLabel?: boolean
  /**
   * Which rooms carry their name: every room, only the chosen marker's room (a small plan, where names
   * would run into pins), or none. A cropped card names only the rooms whose name fits inside it.
   */
  roomNames?: "all" | "room" | "none"
  /** Name every pin beside it. */
  pinNames?: boolean
  /** Name the chosen pin beside it (off on a card that says the name under the drawing). */
  selectedName?: boolean
  crop?: PlanCrop | null
  /** The 0.5 m grid, for drawing. */
  grid?: boolean
  onPin?: (id: string) => void
  /** A click on the floor itself, in metres (placing a marker). */
  onFloor?: (at: Pt) => void
  /** Anything to lay over the drawing, placed by metres (`at(x, y)` gives the CSS left/top). */
  overlay?: (at: (x: number, y: number) => { left: string; top: string }) => ReactNode
  label: string
  className?: string
}

/**
 * The drawing. SVG for the building (walls scale with the floor, lines stay hairline), HTML for what a
 * person reads and clicks (room names, labels, pins), so type keeps its sizes at every scale.
 */
export function PlanDrawing({ shapes, pins = [], roomNames = "all", selected, dimOthers, room, furnitureLabels, entranceLabel = true, pinNames, selectedName = true, crop, grid, onPin, onFloor, overlay, label, className }: PlanDrawingProps) {
  const box = crop ?? floorBox(shapes)
  const at = (x: number, y: number) => ({ left: `${((x - box.x) / box.w) * 100}%`, top: `${((y - box.y) / box.h) * 100}%` })
  const walls = new Map(shapes.walls.map((w) => [w.id, w]))
  const tint = room ? shapes.rooms.find((r) => r.name === room)?.polygon : undefined
  const entrance = shapes.openings.find((o) => o.entrance)
  const entranceAt = entrance && walls.get(entrance.wall) ? wallAt(walls.get(entrance.wall)!, entrance.at + entrance.len / 2) : null
  const place = (e: MouseEvent<HTMLDivElement>) => {
    if (!onFloor) return
    const r = e.currentTarget.getBoundingClientRect()
    onFloor([Math.round((box.x + ((e.clientX - r.left) / r.width) * box.w) * 100) / 100, Math.round((box.y + ((e.clientY - r.top) / r.height) * box.h) * 100) / 100])
  }
  return (
    <div className={cn("relative w-full overflow-hidden bg-background select-none", onFloor && "cursor-crosshair", className)} style={{ aspectRatio: `${box.w} / ${box.h}` }} onClick={onFloor ? place : undefined}>
      <svg viewBox={`${box.x * S} ${box.y * S} ${box.w * S} ${box.h * S}`} className="absolute inset-0 size-full text-foreground dark:text-muted-foreground" role="img" aria-label={label}>
        {grid &&
          Array.from({ length: Math.floor(shapes.size[0] * 2) + 1 }, (_, i) => <line key={`x${i}`} x1={i * 50} y1={0} x2={i * 50} y2={shapes.size[1] * S} stroke="var(--color-border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />).concat(
            Array.from({ length: Math.floor(shapes.size[1] * 2) + 1 }, (_, i) => <line key={`y${i}`} x1={0} y1={i * 50} x2={shapes.size[0] * S} y2={i * 50} stroke="var(--color-border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />),
          )}
        {tint && <polygon points={tint.map((p) => `${p[0] * S},${p[1] * S}`).join(" ")} fill="var(--color-tint)" />}
        {shapes.furniture.map((f) => (
          <Furniture key={f.id} f={f} />
        ))}
        {shapes.walls.map((w) => (
          <line key={w.id} x1={w.from[0] * S} y1={w.from[1] * S} x2={w.to[0] * S} y2={w.to[1] * S} stroke="currentColor" strokeWidth={w.thick * S} strokeLinecap="square" />
        ))}
        {shapes.openings.map((o) => walls.get(o.wall) && <Opening key={o.id} o={o} w={walls.get(o.wall)!} />)}
      </svg>
      {shapes.rooms.filter((r) => roomNameShown(r, roomNames, room, crop ?? null)).map((r) => (
        <span key={r.id} className={cn("pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 text-sm whitespace-nowrap", r.name === room ? "font-semibold text-foreground" : "text-muted-foreground")} style={at(r.label[0], r.label[1])}>
          {r.name}
        </span>
      ))}
      {furnitureLabels &&
        shapes.furniture
          .filter((f) => furnitureLabels[f.id])
          .map((f) => (
            <span
              key={f.id}
              className={cn("pointer-events-none absolute -translate-x-1/2 rounded-md bg-background px-1 text-sm font-semibold whitespace-nowrap text-foreground", furnitureLabels[f.id] === "below" ? "translate-y-1" : "-translate-y-[calc(100%+4px)]")}
              style={at(f.x + f.w / 2, furnitureLabels[f.id] === "below" ? f.y + f.h : f.y)}
            >
              {f.name}
            </span>
          ))}
      {entranceLabel && entrance && entranceAt && (
        <span className={cn("pointer-events-none absolute -translate-x-1/2 translate-y-2 text-sm whitespace-nowrap", furnitureLabels ? "font-semibold text-foreground" : "text-muted-foreground")} style={at(entranceAt[0], entranceAt[1])}>
          {entrance.name ?? "Entrance"}
        </span>
      )}
      {pins.map((p) => {
        const Glyph = markerIcon(p.kind)
        const on = p.id === selected
        // The pin is the circle itself (an outlined control, filled when chosen); its name stands beside it.
        const circle = cn(
          "grid shrink-0 place-items-center rounded-full border bg-card text-foreground",
          on ? "size-9 border-foreground bg-foreground text-background shadow-[0_0_0_6px_var(--color-tint)]" : "size-7",
          !on && (p.team ? "border-dashed border-muted-foreground text-muted-foreground" : "border-foreground"),
        )
        return (
          <span key={p.id} className={cn("absolute flex -translate-x-[14px] -translate-y-1/2 items-center gap-1", on && "z-10 -translate-x-[18px]", dimOthers && selected && !on && "opacity-30")} style={at(p.x, p.y)}>
            {onPin ? (
              <button
                type="button"
                aria-label={`${p.name}${p.team ? ", team only" : ""}`}
                title={p.name}
                aria-pressed={on}
                className={cn(circle, "cursor-pointer hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary", on && "hover:bg-foreground/90")}
                onClick={(e) => {
                  e.stopPropagation()
                  onPin(p.id)
                }}
              >
                <Glyph />
              </button>
            ) : (
              <span className={circle} role="img" aria-label={p.name}>
                <Glyph />
              </span>
            )}
            {(pinNames || (on && selectedName)) && <span className={cn("pointer-events-none rounded-md bg-background px-1 text-sm whitespace-nowrap", on ? "font-semibold" : "")}>{p.name}</span>}
          </span>
        )
      })}
      {overlay?.(at)}
    </div>
  )
}
