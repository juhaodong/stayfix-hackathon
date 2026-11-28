import * as React from "react"
import { Menu as MenuPrimitive } from "@base-ui/react/menu"
import { cn } from "cn"
import { CheckIcon, ChevronRightIcon } from "@stayfix/ui/compound/icon"

function DropdownMenu({ ...props }: MenuPrimitive.Root.Props) {
  return <MenuPrimitive.Root data-slot="dropdown-menu" {...props} />
}

function DropdownMenuPortal({ ...props }: MenuPrimitive.Portal.Props) {
  return <MenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />
}

function DropdownMenuTrigger({ ...props }: MenuPrimitive.Trigger.Props) {
  return <MenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />
}

function DropdownMenuContent({
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  className,
  ...props
}: MenuPrimitive.Popup.Props &
  Pick<
    MenuPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset"
  >) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        className="isolate z-50 outline-none"
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
      >
        <MenuPrimitive.Popup
          data-slot="dropdown-menu-content"
          className={cn("z-50 max-h-(--available-height) w-(--anchor-width) min-w-32 origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-xl bg-popover p-2 text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 outline-none data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:overflow-hidden data-closed:fade-out-0 data-closed:zoom-out-95", className )}
          {...props}
        />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  )
}

function DropdownMenuGroup({ ...props }: MenuPrimitive.Group.Props) {
  return <MenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: MenuPrimitive.GroupLabel.Props & {
  inset?: boolean
}) {
  return (
    <MenuPrimitive.GroupLabel
      data-slot="dropdown-menu-label"
      data-inset={inset}
      className={cn(
        "px-2 py-2 text-sm font-medium text-muted-foreground data-inset:pl-8",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: MenuPrimitive.Item.Props & {
  inset?: boolean
  variant?: "default" | "destructive"
}) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(
        "group/dropdown-menu-item relative flex cursor-default items-center gap-2 rounded-sm px-2 py-2 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground not-data-[variant=destructive]:focus:**:text-accent-foreground data-inset:pl-8 data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 data-[variant=destructive]:focus:text-destructive dark:data-[variant=destructive]:focus:bg-destructive/20 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 data-[variant=destructive]:*:[svg]:text-destructive",
        className
      )}
      {...props}
    />
  )
}

/*
 * Sub-menus (DESIGN.md §3.6): an open delay, a close delay and a safe triangle.
 *
 * Base UI's own hover logic for sub-menus is close but not the spec (it closes a sub-menu while the
 * pointer is still inside its safe polygon if the pointer moves slowly, and its polygon starts where
 * the pointer left the item instead of where the pointer is). So the kit turns it off
 * (`openOnHover={false}`; click and the keyboard still go through Base UI) and does it here:
 *
 * - Resting on parent item A for SUBMENU_OPEN_DELAY opens sub-menu B. A click on A while B is open
 *   leaves B open.
 * - While B is open and the pointer is on A, the parent menu's other items ignore the pointer, so the
 *   first item the pointer crosses on its way out does not highlight before the test below runs.
 * - When the pointer leaves A, each move is tested against the triangle from the pointer's previous
 *   position to the top and bottom corners of B's near edge. Inside it, B stays open and the other
 *   items keep ignoring the pointer; the triangle then starts again from the new position.
 * - Resting inside it for SUBMENU_REST gives the other items the pointer back, and B stays open. The
 *   next move either heads on towards B (the block comes back) or does not (the item under the
 *   pointer takes it, and B closes after SUBMENU_CLOSE_DELAY).
 * - Outside the triangle the other items take the pointer and B closes after SUBMENU_CLOSE_DELAY,
 *   unless the pointer reaches B or A first.
 */
export const SUBMENU_OPEN_DELAY = 150
export const SUBMENU_CLOSE_DELAY = 300
export const SUBMENU_REST = 300

type Point = { x: number; y: number }
type SubmenuContext = {
  triggerRef: React.RefObject<HTMLElement | null>
  popupRef: React.RefObject<HTMLElement | null>
  enterTrigger: (e: React.PointerEvent) => void
  leaveTrigger: (e: React.PointerEvent) => void
  enterPopup: () => void
  leavePopup: (e: React.PointerEvent) => void
}
const SubmenuCtx = React.createContext<SubmenuContext | null>(null)

const sign = (p: Point, a: Point, b: Point) => (p.x - b.x) * (a.y - b.y) - (a.x - b.x) * (p.y - b.y)
/** Whether p is inside the triangle abc (edges included). */
export function inTriangle(p: Point, a: Point, b: Point, c: Point) {
  const d1 = sign(p, a, b)
  const d2 = sign(p, b, c)
  const d3 = sign(p, c, a)
  const neg = d1 < 0 || d2 < 0 || d3 < 0
  const pos = d1 > 0 || d2 > 0 || d3 > 0
  return !(neg && pos)
}
const inRect = (p: Point, r: DOMRect) => p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom

function mergeRefs<T>(...refs: (React.Ref<T> | undefined)[]): React.RefCallback<T> {
  return (value) => {
    for (const ref of refs) {
      if (typeof ref === "function") ref(value)
      else if (ref) (ref as React.RefObject<T | null>).current = value
    }
  }
}

/** Change details for an open or close the kit starts itself (hover), shaped like Base UI's. */
function hoverChangeDetails(event: Event): MenuPrimitive.SubmenuRoot.ChangeEventDetails {
  const details = {
    reason: "trigger-hover" as const,
    event: event as MouseEvent,
    trigger: undefined,
    isCanceled: false,
    isPropagationAllowed: false,
    cancel() {
      details.isCanceled = true
    },
    allowPropagation() {
      details.isPropagationAllowed = true
    },
    preventUnmountOnClose() {},
  }
  return details
}

function useSafeSubmenu(open: boolean, requestOpen: (open: boolean, event: Event) => void): SubmenuContext {
  const triggerRef = React.useRef<HTMLElement | null>(null)
  const popupRef = React.useRef<HTMLElement | null>(null)
  const openRef = React.useRef(open)
  openRef.current = open
  const onTrigger = React.useRef(false)
  const openTimer = React.useRef<number | undefined>(undefined)
  const closeTimer = React.useRef<number | undefined>(undefined)
  const restTimer = React.useRef<number | undefined>(undefined)
  const anchor = React.useRef<Point | null>(null)
  const rested = React.useRef(false)
  const blocked = React.useRef<HTMLElement[]>([])
  const tracking = React.useRef<((e: PointerEvent) => void) | null>(null)

  const clearOpen = () => window.clearTimeout(openTimer.current)
  const clearRest = () => window.clearTimeout(restTimer.current)
  const clearClose = () => {
    window.clearTimeout(closeTimer.current)
    closeTimer.current = undefined
  }
  const block = (on: boolean) => {
    if (on && !blocked.current.length) {
      const menu = triggerRef.current?.closest<HTMLElement>("[data-slot=dropdown-menu-content],[data-slot=dropdown-menu-sub-content]")
      blocked.current = [...(menu?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])].filter((el) => el !== triggerRef.current)
      for (const el of blocked.current) el.style.pointerEvents = "none"
    } else if (!on && blocked.current.length) {
      for (const el of blocked.current) el.style.pointerEvents = ""
      blocked.current = []
    }
  }
  const stopTracking = () => {
    if (tracking.current) document.removeEventListener("pointermove", tracking.current)
    tracking.current = null
    anchor.current = null
    rested.current = false
    clearRest()
  }
  const scheduleClose = (event: Event) => {
    if (closeTimer.current !== undefined) return
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = undefined
      stopTracking()
      block(false)
      requestOpen(false, event)
    }, SUBMENU_CLOSE_DELAY)
  }
  const onMove = (e: PointerEvent) => {
    const p = { x: e.clientX, y: e.clientY }
    const trigger = triggerRef.current?.getBoundingClientRect()
    const popup = popupRef.current?.getBoundingClientRect()
    if (!trigger || !popup || !openRef.current) {
      stopTracking()
      block(false)
      return
    }
    if (inRect(p, popup) || inRect(p, trigger)) {
      clearClose()
      stopTracking()
      if (inRect(p, popup)) block(false)
      return
    }
    const from = anchor.current ?? p
    anchor.current = p
    // B's near edge: its left side when it sits to the right of A (also after a collision shift), else its right side.
    const right = popup.left + popup.width / 2 >= trigger.left + trigger.width / 2
    const x = right ? popup.left : popup.right
    // The apex sits 1px behind the previous point, so a pointer that has not moved counts as inside.
    const apex = { x: from.x + (right ? -1 : 1), y: from.y }
    clearRest()
    const inside = inTriangle(p, apex, { x, y: popup.top }, { x, y: popup.bottom })
    // After a rest, only a move that gets closer to B's edge counts as heading for B.
    const heading = inside && (!rested.current || Math.abs(x - p.x) < Math.abs(x - from.x))
    if (heading) {
      rested.current = false
      clearClose()
      block(true)
      // Resting inside the triangle: give the parent menu back, keep B open.
      restTimer.current = window.setTimeout(() => {
        rested.current = true
        block(false)
      }, SUBMENU_REST)
    } else {
      block(false)
      scheduleClose(e)
    }
  }

  // B just opened (or closed) while the pointer is on A.
  React.useEffect(() => {
    if (open && onTrigger.current) block(true)
    if (!open) {
      clearOpen()
      stopTracking()
      clearClose()
      block(false)
    }
  }, [open])
  React.useEffect(
    () => () => {
      clearOpen()
      clearClose()
      stopTracking()
      block(false)
    },
    [],
  )

  return {
    triggerRef,
    popupRef,
    enterTrigger: (e) => {
      if (e.pointerType !== "mouse") return
      onTrigger.current = true
      clearClose()
      stopTracking()
      if (openRef.current) {
        block(true)
      } else {
        clearOpen()
        const event = e.nativeEvent
        openTimer.current = window.setTimeout(() => {
          // Not after the pointer left, the trigger went away, or the parent menu is closing (Escape).
          const parent = triggerRef.current?.closest("[data-slot=dropdown-menu-content],[data-slot=dropdown-menu-sub-content]")
          if (!onTrigger.current || !triggerRef.current?.isConnected || parent?.hasAttribute("data-closed") || parent?.hasAttribute("data-ending-style")) return
          requestOpen(true, event)
        }, SUBMENU_OPEN_DELAY)
      }
    },
    leaveTrigger: (e) => {
      if (e.pointerType !== "mouse") return
      onTrigger.current = false
      clearOpen()
      if (!openRef.current) {
        block(false)
        return
      }
      anchor.current = { x: e.clientX, y: e.clientY }
      if (!tracking.current) {
        tracking.current = onMove
        document.addEventListener("pointermove", onMove)
      }
      onMove(e.nativeEvent)
    },
    enterPopup: () => {
      clearClose()
      stopTracking()
      block(false)
    },
    leavePopup: (e) => {
      if (e.pointerType !== "mouse") return
      const trigger = triggerRef.current?.getBoundingClientRect()
      if (trigger && inRect({ x: e.clientX, y: e.clientY }, trigger)) return
      scheduleClose(e.nativeEvent)
    },
  }
}

/**
 * A sub-menu. `open` / `onOpenChange` may be controlled; hover opening and closing go through
 * `onOpenChange` too (reason `trigger-hover`).
 */
function DropdownMenuSub({ open: openProp, defaultOpen = false, onOpenChange, ...props }: MenuPrimitive.SubmenuRoot.Props) {
  const [openState, setOpenState] = React.useState(defaultOpen)
  const open = openProp ?? openState
  const change = (next: boolean, details: MenuPrimitive.SubmenuRoot.ChangeEventDetails) => {
    onOpenChange?.(next, details)
    if (details.isCanceled) return
    if (openProp === undefined) setOpenState(next)
  }
  const ctx = useSafeSubmenu(open, (next, event) => change(next, hoverChangeDetails(event)))
  return (
    <SubmenuCtx.Provider value={ctx}>
      <MenuPrimitive.SubmenuRoot
        data-slot="dropdown-menu-sub"
        open={open}
        onOpenChange={(next, details) => {
          // A click on the trigger of an open sub-menu (often right after hover opened it) leaves it open.
          if (!next && open && details.reason === "trigger-press") return
          change(next, details)
        }}
        {...props}
      />
    </SubmenuCtx.Provider>
  )
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ref,
  onPointerEnter,
  onPointerLeave,
  ...props
}: Omit<MenuPrimitive.SubmenuTrigger.Props, "openOnHover" | "delay" | "closeDelay"> & {
  inset?: boolean
  ref?: React.Ref<HTMLDivElement>
}) {
  const ctx = React.useContext(SubmenuCtx)
  return (
    <MenuPrimitive.SubmenuTrigger
      ref={mergeRefs<HTMLDivElement>(ref, ctx?.triggerRef as React.Ref<HTMLDivElement>)}
      openOnHover={false}
      onPointerEnter={(e) => {
        onPointerEnter?.(e)
        ctx?.enterTrigger(e)
      }}
      onPointerLeave={(e) => {
        onPointerLeave?.(e)
        ctx?.leaveTrigger(e)
      }}
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset}
      className={cn(
        "flex cursor-default items-center gap-2 rounded-sm px-2 py-2 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground not-data-[variant=destructive]:focus:**:text-accent-foreground data-inset:pl-8 data-popup-open:bg-accent data-popup-open:text-accent-foreground data-open:bg-accent data-open:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ml-auto" />
    </MenuPrimitive.SubmenuTrigger>
  )
}

function DropdownMenuSubContent({
  align = "start",
  alignOffset = -8,
  side = "right",
  sideOffset = 12,
  className,
  ref,
  onPointerEnter,
  onPointerLeave,
  ...props
}: React.ComponentProps<typeof DropdownMenuContent>) {
  const ctx = React.useContext(SubmenuCtx)
  return (
    <DropdownMenuContent
      ref={mergeRefs<HTMLDivElement>(ref, ctx?.popupRef as React.Ref<HTMLDivElement>)}
      onPointerEnter={(e) => {
        onPointerEnter?.(e)
        ctx?.enterPopup()
      }}
      onPointerLeave={(e) => {
        onPointerLeave?.(e)
        ctx?.leavePopup(e)
      }}
      data-slot="dropdown-menu-sub-content"
      className={cn("w-auto min-w-[96px] rounded-xl bg-popover p-2 text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95", className )}
      align={align}
      alignOffset={alignOffset}
      side={side}
      sideOffset={sideOffset}
      {...props}
    />
  )
}

/*
 * A choice in a radio or checkbox menu closes the menu (Base UI keeps it open unless told): the
 * menu is done once the person picked. Pass `closeOnClick={false}` for a menu that stays open to
 * tick several boxes.
 */
function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  inset,
  closeOnClick = true,
  ...props
}: MenuPrimitive.CheckboxItem.Props & {
  inset?: boolean
}) {
  return (
    <MenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      data-inset={inset}
      className={cn(
        "relative flex cursor-default items-center gap-2 rounded-sm py-2 pr-8 pl-2 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground focus:**:text-accent-foreground data-inset:pl-8 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      checked={checked}
      closeOnClick={closeOnClick}
      {...props}
    >
      <span
        className="pointer-events-none absolute right-2 flex items-center justify-center"
        data-slot="dropdown-menu-checkbox-item-indicator"
      >
        <MenuPrimitive.CheckboxItemIndicator>
          <CheckIcon />
        </MenuPrimitive.CheckboxItemIndicator>
      </span>
      {children}
    </MenuPrimitive.CheckboxItem>
  )
}

function DropdownMenuRadioGroup({ ...props }: MenuPrimitive.RadioGroup.Props) {
  return (
    <MenuPrimitive.RadioGroup
      data-slot="dropdown-menu-radio-group"
      {...props}
    />
  )
}

function DropdownMenuRadioItem({
  className,
  children,
  inset,
  closeOnClick = true,
  ...props
}: MenuPrimitive.RadioItem.Props & {
  inset?: boolean
}) {
  return (
    <MenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      data-inset={inset}
      className={cn(
        "relative flex cursor-default items-center gap-2 rounded-sm py-2 pr-8 pl-2 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground focus:**:text-accent-foreground data-inset:pl-8 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      closeOnClick={closeOnClick}
      {...props}
    >
      <span
        className="pointer-events-none absolute right-2 flex items-center justify-center"
        data-slot="dropdown-menu-radio-item-indicator"
      >
        <MenuPrimitive.RadioItemIndicator>
          <CheckIcon />
        </MenuPrimitive.RadioItemIndicator>
      </span>
      {children}
    </MenuPrimitive.RadioItem>
  )
}

function DropdownMenuSeparator({
  className,
  ...props
}: MenuPrimitive.Separator.Props) {
  return (
    <MenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn("-mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  )
}

function DropdownMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn(
        "ml-auto text-sm tracking-widest text-muted-foreground group-focus/dropdown-menu-item:text-accent-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  DropdownMenu,
  DropdownMenuPortal,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
}
