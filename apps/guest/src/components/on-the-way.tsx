import type { GuestOnTheWay } from "@stayfix/contracts";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { useEffect, useState } from "react";

import { currentLanguage, locale, t, useT, type Key, type UiLang } from "@/lib/i18n";
import { shownAt } from "@/lib/on-the-way";

const NEAR_M = 150;

type Words = { title: string; technicianNamed: string; technician: string; cleaner: string; someone: string; km: string; m: string; near: string; arrives: string; seen: string; seenNow: string };

const WORDS: Partial<Record<UiLang, Words>> & { en: Words } = {
  en: { title: "{name} is on the way", technicianNamed: "Your technician {name} is on the way", technician: "A technician is on the way", cleaner: "A cleaner is on the way", someone: "Someone is on the way", km: "{n} km away", m: "{n} m away", near: "Almost there", arrives: "arrives around {time}", seen: "seen {n} min ago", seenNow: "seen just now" },
  de: { title: "{name} ist unterwegs", technicianNamed: "Ihr Techniker {name} ist unterwegs", technician: "Ein Techniker ist unterwegs", cleaner: "Die Reinigung ist unterwegs", someone: "Jemand ist unterwegs", km: "{n} km entfernt", m: "{n} m entfernt", near: "Gleich da", arrives: "kommt gegen {time}", seen: "vor {n} Min. gesehen", seenNow: "gerade eben gesehen" },
  fr: { title: "{name} est en route", technicianNamed: "Votre technicien {name} est en route", technician: "Un technicien est en route", cleaner: "Le personnel de ménage est en route", someone: "Quelqu'un est en route", km: "à {n} km", m: "à {n} m", near: "Presque arrivé", arrives: "arrive vers {time}", seen: "vu il y a {n} min", seenNow: "vu à l'instant" },
  es: { title: "{name} está en camino", technicianNamed: "Su técnico {name} está en camino", technician: "Un técnico está en camino", cleaner: "El personal de limpieza está en camino", someone: "Alguien está en camino", km: "a {n} km", m: "a {n} m", near: "Casi ha llegado", arrives: "llega hacia las {time}", seen: "visto hace {n} min", seenNow: "visto ahora mismo" },
  it: { title: "{name} è in arrivo", technicianNamed: "Il Suo tecnico {name} è in arrivo", technician: "Un tecnico è in arrivo", cleaner: "Il personale delle pulizie è in arrivo", someone: "Qualcuno è in arrivo", km: "a {n} km", m: "a {n} m", near: "Quasi arrivato", arrives: "arriva verso le {time}", seen: "visto {n} min fa", seenNow: "visto adesso" },
};

function say(key: keyof Words, vars: Record<string, string> = {}): string {
  const words = WORDS[currentLanguage()] ?? WORDS.en;
  return words[key].replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "");
}

function distanceLine(m: number): string {
  if (m < NEAR_M) return say("near");
  if (m < 1000) return say("m", { n: String(Math.round(m / 50) * 50) });
  return say("km", { n: new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(m / 1000) });
}

function seenLine(at: string, now: number): string {
  const min = Math.floor((now - Date.parse(at)) / 60_000);
  return min < 1 ? say("seenNow") : say("seen", { n: String(min) });
}

/** The person coming, while they are on the way: who, how far, the time they gave, how recent. */
export function OnTheWay({ way, etaLocal }: { way: GuestOnTheWay; etaLocal?: string | null }) {
  useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    const end = setTimeout(() => setNow(Date.now()), Math.max(0, Date.parse(way.until) - Date.now()) + 50);
    return () => {
      clearInterval(id);
      clearTimeout(end);
    };
  }, [way.until]);
  if (!shownAt(way, now)) return null;
  const title = way.firstName ? say(way.role === "technician" ? "technicianNamed" : "title", { name: way.firstName }) : say(way.role === "technician" || way.role === "cleaner" ? way.role : "someone");
  const role = t(`role.${way.role}` as Key);
  const roleSaid = way.role === "technician" || (!way.firstName && way.role === "cleaner");
  const facts = [roleSaid ? null : role, distanceLine(way.distanceM), etaLocal ? say("arrives", { time: etaLocal }) : null, seenLine(way.at, now)].filter(Boolean);
  return (
    <section aria-label={title} aria-live="polite" className="mx-6 mb-4 flex shrink-0 items-center gap-3 rounded-2xl border border-border px-4 py-3">
      <PersonAvatar name={way.firstName ?? role} className="size-10" />
      <div className="min-w-0 flex-1">
        <p className="text-base font-medium">{title}</p>
        <p className="text-sm text-muted-foreground">{facts.join(" · ")}</p>
      </div>
    </section>
  );
}
