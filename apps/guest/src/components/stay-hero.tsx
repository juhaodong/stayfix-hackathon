import type { GuestSafeContext } from "@stayfix/contracts";
import { locale, useT } from "@/lib/i18n";
import { MoonIcon } from "@stayfix/ui/compound/icon";

const FLOORS = 5;
const COLS = 4;
const DAY = 86_400_000;

/**
 * The building, drawn: the guest's floor is lit. Stands in for the listing photo (mock app), and
 * shows the stay at a glance — which night, and when it ends.
 */
export function StayHero({ stay, now = Date.now() }: { stay: GuestSafeContext; now?: number }) {
  const checkIn = Date.parse(stay.reservation.checkIn);
  const checkOut = Date.parse(stay.reservation.checkOut);
  const nights = Math.max(1, Math.round((checkOut - checkIn) / DAY));
  const night = Math.min(nights, Math.max(1, Math.floor((now - checkIn) / DAY) + 1));
  const progress = Math.min(1, Math.max(0, (now - checkIn) / (checkOut - checkIn)));
  // Ground floor is 0; draw at most FLOORS storeys and light the guest's.
  const lit = Math.min(FLOORS - 1, Math.max(0, stay.unit.floor));
  const t = useT();
  const day = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: "numeric", month: "short" });

  return (
    <section className="relative overflow-hidden rounded-3xl bg-muted text-foreground">
      <svg viewBox="0 0 320 200" className="absolute right-0 bottom-0 h-44 w-auto" aria-hidden>
        {/* the building */}
        <rect x="170" y="30" width="130" height="180" rx="4" className="fill-foreground/5" />
        <rect x="160" y="22" width="150" height="10" rx="2" className="fill-foreground/5" />
        {Array.from({ length: FLOORS }, (_, f) =>
          Array.from({ length: COLS }, (_, c) => {
            const y = 168 - f * 30;
            const isLit = f === lit;
            return (
              <rect
                key={`${f}-${c}`}
                x={182 + c * 28}
                y={y}
                width="18"
                height="20"
                rx="2"
                className={isLit ? "fill-foreground/60" : "fill-foreground/10"}
              />
            );
          }),
        )}
      </svg>

      <div className="relative flex min-h-44 flex-col justify-between gap-6 p-6">
        <div className="max-w-[52%]">
          <p className="text-sm text-muted-foreground">{stay.unit.code}</p>
          <p className="mt-1 text-base font-medium leading-snug">{stay.unit.name}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("hero.floor", { n: String(stay.unit.floor) })} · {stay.reservation.guests === 1 ? t("hero.guest") : t("hero.guests", { n: String(stay.reservation.guests) })}
          </p>
        </div>

        <div className="max-w-[48%]">
          <p className="flex items-center gap-2 text-sm font-medium">
            <MoonIcon /> {t("hero.night", { n: String(night), of: String(nights) })}
          </p>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-foreground/10">
            <div className="h-full rounded-full bg-current transition-[width] duration-700" style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
          <p className="mt-2 flex justify-between gap-2 text-sm whitespace-nowrap text-muted-foreground">
            <span>{day(stay.reservation.checkIn)}</span>
            <span>{day(stay.reservation.checkOut)}</span>
          </p>
        </div>
      </div>
    </section>
  );
}
