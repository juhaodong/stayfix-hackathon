import { WifiOffIcon } from "@stayfix/ui/compound/icon";

import { CallUs } from "@/components/case-status";
import { locale, useT } from "@/lib/i18n";
import { lastCallUs } from "@/lib/session";

/** "11:41": a time on this phone, in the app's language. */
const clockOf = (at: number) => new Date(at).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/**
 * Nothing to show yet and we cannot connect: said plainly, in the guest's language, and it
 * keeps trying by itself. When the last successful load gave a number to call (an urgent problem was
 * open), "Call us" is under it: a guest with a problem and no connection needs the other way in.
 */
export function CantReach({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  const phone = lastCallUs();
  return (
    <div role="status" className="flex flex-col items-center gap-4 px-6 py-24 text-center">
      <p className="text-lg font-semibold">{t("reach.cantReach")}</p>
      <button type="button" onClick={onRetry} className="min-h-11 cursor-pointer text-base font-medium underline underline-offset-2">
        {t("reach.tryAgain")}
      </button>
      {phone && <CallUs phone={phone} />}
    </div>
  );
}

/** What is on screen could not be refreshed: it stays, with this line on top. `since`: when it was last known to be current. */
export function StaleLine({ since, className }: { since: number; className?: string }) {
  const t = useT();
  return (
    <p role="status" className={className ?? "flex items-start gap-2 text-sm text-warning"}>
      <WifiOffIcon className="shrink-0" />
      {t("reach.notUpdated", { time: clockOf(since) })}
    </p>
  );
}
