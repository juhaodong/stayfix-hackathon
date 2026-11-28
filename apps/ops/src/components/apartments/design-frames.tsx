import { ApartmentsPanel } from "./apartments-page";

/**
 * The apartment design's list and map frames, drawn by
 * the real components from the design fixtures as the mock's panel: 1188px, its padding and its gap.
 * A1 shows the city menu open, as the mock does.
 */
export function ApartmentDesignFrame({ screen }: { screen: string }) {
  return (
    <div data-frame="" className="flex w-[1188px] flex-col gap-4 rounded-[20px] border border-border bg-background px-10 pt-8 pb-12 text-sm leading-[1.5] text-foreground">
      <ApartmentsPanel start={screen === "A1" ? { view: "list", cityMenu: true } : { view: "map" }} />
    </div>
  );
}
