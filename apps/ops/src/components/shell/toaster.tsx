import { Toaster } from "@stayfix/ui/core/components/ui/sonner";
import { useLayoutEffect, useState, type CSSProperties } from "react";

/** As wide as one or two lines of a toast need; narrower only when the panel is. */
const WIDTH = { max: 440, min: 280 };
/** Kept from the panel's edges, on the 4px grid. */
const GAP = 24;

type Place = { position: "bottom-left" | "top-left"; offset: { left: number; bottom?: number; top?: number }; width: number };

/**
 * Where a toast goes: never over the sidebar (the pages, Ask Fixie, who is signed in), a
 * panel's header or its controls. With the left panel open it stands centred at the bottom of that
 * panel, over the end of its list. When the left panel is a rail (the case expanded), it stands
 * centred under the case's tab row (Work / Stay / Apartment), over the first lines of the tab's
 * content: never on the title, the "now in …, moved from …" line, the tabs or the people menu. A
 * right panel without tabs (Fixie, a chat) has it at the top of its content, clear of the title row.
 * `width` is the most a toast may take; each toast is as wide as its text needs, from 280px.
 */
function placeFor(left: Element | null, right: Element | null): Place | null {
  const panel = left ?? right;
  if (!panel) return null;
  const r = panel.getBoundingClientRect();
  const inset = left ? GAP : 40;
  const width = Math.round(Math.max(WIDTH.min, Math.min(WIDTH.max, r.width - 2 * inset)));
  const x = Math.round(r.left + (r.width - width) / 2);
  if (left) return { position: "bottom-left", offset: { left: x, bottom: Math.round(window.innerHeight - r.bottom + GAP) }, width };
  const tabs = panel.querySelector("[role=tablist]");
  const top = tabs ? tabs.getBoundingClientRect().bottom + 16 : r.top + TITLE_ROW + 16;
  return { position: "top-left", offset: { left: x, top: Math.round(top) }, width };
}

/** A right panel's title row, when it has no tabs to stand under. */
const TITLE_ROW = 72;

/** The console's one Toaster, mounted in the shell; every toast of the console goes through it. */
export function ShellToaster({ layout }: { layout: "case" | "board" | "both" }) {
  const [place, setPlace] = useState<Place | null>(null);
  useLayoutEffect(() => {
    const left = document.querySelector("[data-panel=left]");
    const right = document.querySelector("[data-panel=right]");
    const measure = () =>
      setPlace((old) => {
        const next = placeFor(left, right);
        return JSON.stringify(old) === JSON.stringify(next) ? old : next;
      });
    measure();
    const ro = new ResizeObserver(measure);
    if (left) ro.observe(left);
    if (right) ro.observe(right);
    window.addEventListener("resize", measure);
    // Over the case, the tab row moves with its header (a subtitle that wraps, another case): followed.
    const follow = left ? undefined : setInterval(measure, 1000);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
      clearInterval(follow);
    };
  }, [layout]);
  if (!place) return null;
  return (
    // Out of the shell's row: the toaster's own element would otherwise take a 12px gap after the
    // right panel, and the panels would end 24px from the window's edge instead of 12px.
    <div className="absolute size-0">
    <Toaster
      position={place.position}
      offset={place.offset}
      // The kit's colours repeated: a `style` here replaces the kit's own.
      style={
        {
          "--width": `${place.width}px`,
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as CSSProperties
      }
      // As wide as its text, from 280px to the most `width` allows, centred where the toaster stands.
      toastOptions={{ classNames: { toast: "cn-toast !text-base !right-0 !left-0 !mx-auto !w-fit !max-w-full !min-w-[280px]", title: "!text-base", description: "!text-base" } }}
    />
    </div>
  );
}
