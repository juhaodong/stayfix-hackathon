import { StayFixMark } from "@stayfix/ui/compound/brand";
import { createFileRoute } from "@tanstack/react-router";
import { QrCode } from "@stayfix/ui/compound/phone-frame";
import { cn } from "@stayfix/ui/lib/utils";

import { useTab } from "@/lib/tab";

export const Route = createFileRoute("/qr")({ component: QrPage });

const KOWALCZYK = "b70fe5232d0d2703da973a5d";
const APPS = [
  { label: "Guest app", url: "https://stayfix-guest.vercel.app/" },
  { label: "Ops console", url: "https://stayfix-ops.vercel.app" },
  { label: "Owner portal", url: "https://stayfix-owner.vercel.app" },
  { label: "Field app", url: `https://stayfix-field.vercel.app/?staff=${KOWALCZYK}` },
].map((a) => ({ ...a, sub: new URL(a.url).host, apart: false }));
const CODES = [
  ...APPS,
  { label: "2-minute demo", sub: "Video", url: "https://www.loom.com/share/74091275532b40968bb1e080d53c789c", apart: true },
  { label: "Full walkthrough", sub: "10-minute video", url: "https://www.loom.com/share/b3dd68a9533e4986bdba0bd9cd42b99d", apart: false },
];

/** A full-screen card for a screen recording: one QR code per live app, and two for the videos. */
function QrPage() {
  useTab("QR codes · StayFix", "🔳");
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-16 bg-background px-10 py-12 text-foreground">
      <div className="flex flex-col items-center gap-6">
        <div className="flex items-center gap-4">
          <StayFixMark className="size-10 lg:size-14" />
          <span className="text-3xl font-bold lg:text-5xl">StayFix</span>
        </div>
        <h1 className="flex flex-col items-center gap-4 text-center">
          <span className="text-2xl font-semibold text-muted-foreground lg:text-5xl">You don't need to wait until Monday.</span>
          <span className="text-4xl font-bold lg:text-7xl">You can use it now.</span>
        </h1>
      </div>
      <ul className="grid grid-cols-2 gap-x-8 gap-y-10 lg:grid-cols-6 lg:gap-x-12">
        {CODES.map((a) => (
          <li key={a.url} className={cn("flex flex-col items-center gap-4", a.apart && "lg:border-l lg:border-border lg:pl-12")}>
            <Qr url={a.url} label={a.label} />
            <span className="text-lg font-semibold lg:text-2xl">{a.label}</span>
            <span className="text-sm text-muted-foreground lg:text-xl">{a.sub}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Qr({ url, label }: { url: string; label: string }) {
  return <QrCode url={url} role="img" aria-label={`QR code for the ${label}`} className="size-36 rounded-2xl border p-3 lg:size-[min(13vw,240px)] lg:p-5 [&_svg]:size-full" />;
}
