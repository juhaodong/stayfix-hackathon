import { createFileRoute, redirect } from "@tanstack/react-router";

import { Bubble } from "@/components/bubbles";
import { EventLine, PinnedVisit, QuickReplies } from "@/components/visit";
import { PHONES } from "@/fixtures/design/T2";

/**
 * The guest app's design harness: one design phone, drawn
 * alone by the real parts from the design fixtures, at the mock's 390 × 780, outside the app's shell.
 * Only with fixtures (`VITE_FIXTURES=1`), as the console's harness: otherwise it goes to the stay.
 */
export const Route = createFileRoute("/design/$screen")({
  beforeLoad: () => {
    if (import.meta.env.VITE_FIXTURES !== "1") throw redirect({ to: "/" });
  },
  component: Harness,
});

function Harness() {
  const { screen } = Route.useParams();
  const phone = PHONES[screen];
  if (!phone) return <p className="p-6">No design frame {screen}.</p>;
  return (
    <div className="min-h-screen bg-background">
      <div data-frame="" className="flex h-[780px] w-[390px] flex-col overflow-hidden rounded-[40px] border border-border bg-background text-[15px] leading-[1.45]">
        <header className="flex flex-col gap-1 border-b border-border px-5 pt-5 pb-3">
          <span className="text-base font-semibold">{phone.title}</span>
          <span className="text-sm text-muted-foreground">{phone.sub}</span>
        </header>
        {phone.visit && <PinnedVisit visit={phone.visit} onChange={() => undefined} />}
        <div className="flex flex-1 flex-col gap-[10px] overflow-hidden p-4">
          {phone.items.map((it, i) =>
            it.kind === "event" ? (
              <EventLine key={i}>{it.text}</EventLine>
            ) : it.kind === "replies" ? (
              <QuickReplies key={i} replies={it.replies} picked={it.picked} />
            ) : (
              <Bubble key={i} from={it.from} who={it.who}>
                {it.text}
              </Bubble>
            ),
          )}
        </div>
        <div className="mx-4 mb-4 rounded-[20px] border border-border px-[14px] py-3 text-[15px] text-muted-foreground">Write a message…</div>
      </div>
    </div>
  );
}
