import { Button } from "@stayfix/ui/core/components/ui/button";
import { ArrowDownIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";

import { t } from "@/lib/i18n";
import { hasNews, type ThreadItem } from "@/lib/thread-news";

/** Scrolling down to within this many px of the end follows the thread again. */
const NEAR_PX = 48;
/** A scroll that ends within this of the end is at the end (a clamp by the browser always is). */
const END_PX = 2;

export type ThreadHandle = {
  /** The guest sent a message: go to the end now, and again once the new message has rendered. */
  toEnd: () => void;
};

/**
 * The guest's thread: follows the newest message while the guest is at the bottom, stays put once
 * they scroll up to read.
 *
 * Why not `use-stick-to-bottom` (the kit's `Conversation`): it watches the content's height only.
 * When the box around the thread grows while the guest is at the bottom (the status strip loses a
 * line, quick replies or photo previews go away), the browser lowers `scrollTop` to the new maximum
 * and the library reads that as the guest scrolling up: it lets go of the bottom, so the next message
 * (a colleague's, the move with the door code) lands below the fold and the guest's own message does
 * not follow either. When that box shrinks it re-pins nothing, so the last lines stay hidden.
 *
 * Here only the guest lets go: any scroll that moves up and does not end at the very bottom (a
 * clamp always ends there), however small, or a wheel up. Following resumes when the guest scrolls
 * down to within NEAR_PX of the end, presses "↓", or sends. Every change of either size — the
 * content's or the box's — brings a following thread to the end before it is painted, except
 * while a finger is on the thread; when the finger lifts, a following thread goes to the end. The
 * "↓" has its own row above the composer, so it never lies over a message.
 *
 * While the guest reads back, a new message (by id: `hasNews`; presence lines do not count) turns the
 * "↓" into "↓ New message" in the accent; it is the plain "↓" again once they are at the
 * end. The thread is a `log`, a polite live region, which reads the new message out itself: the
 * control is not a live region too, so a screen reader hears the message once. When the control's
 * row appears under a thread that rested at its end, the thread moves up by the row's height, so the
 * last message stays in full view.
 */
export function Thread({
  className,
  children,
  rows,
  items,
  onJumpByKeyboard,
  ref,
}: {
  className?: string;
  children: React.ReactNode;
  /** How many rows the thread shows: a change after a send pins the new message. */
  rows: number;
  /** The thread's messages by id: one not there before, while the guest reads back, is news. */
  items: ThreadItem[];
  /** "↓" was pressed from the keyboard: the button goes away, so focus needs a new home. */
  onJumpByKeyboard?: () => void;
  ref?: React.Ref<ThreadHandle>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const lastTop = useRef(0);
  /** A finger is on the thread: never move it under the guest's finger. */
  const touching = useRef(false);
  /** A send is waiting for its message to render. */
  const sent = useRef(false);
  const [away, setAway] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  /** Something arrived below while the guest was reading back. */
  const [fresh, setFresh] = useState(false);
  const lastItems = useRef(items);
  /** The thread rests at its very end (also when not following): measured before new content lands. */
  const atEnd = useRef(true);
  /** The control's row is about to appear under a thread that rested at its end. */
  const shiftForRow = useRef(false);
  const row = useRef<HTMLDivElement>(null);

  const fromBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight;
  const follow = () => {
    following.current = true;
    setAway(false);
    setFresh(false);
  };
  const pin = () => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
    atEnd.current = true;
  };
  useImperativeHandle(ref, () => ({
    toEnd: () => {
      follow();
      sent.current = true;
      pin();
    },
  }), []);

  // The guest's own message: pinned once it is in the list, not left to the next size change.
  useLayoutEffect(() => {
    if (!sent.current) return;
    sent.current = false;
    follow();
    pin();
  }, [rows]);

  // News while reading back: measured after it is laid out, so a thread that had been left exactly at
  // its end (not following) shows the control as soon as the new line lands below the fold.
  const itemIds = items.map((i) => i.id).join(" ");
  useLayoutEffect(() => {
    const before = lastItems.current;
    lastItems.current = items;
    const el = box.current;
    if (following.current || !el || !hasNews(before, items)) return;
    const below = fromBottom(el) > END_PX;
    if (below && !away) shiftForRow.current = atEnd.current;
    setAway(below);
    setFresh(below);
  }, [itemIds]);

  // The row appeared under a thread that rested at its end: keep the last message in full view.
  useLayoutEffect(() => {
    if (!away || !shiftForRow.current) return;
    shiftForRow.current = false;
    const el = box.current;
    if (el && row.current) el.scrollTop += row.current.offsetHeight;
  }, [away]);

  useEffect(() => {
    const el = box.current;
    const inner = content.current;
    if (!el || !inner) return;
    const sizes = new ResizeObserver(() => {
      if (following.current && !touching.current) pin();
      else atEnd.current = fromBottom(el) <= END_PX;
    });
    sizes.observe(el);
    sizes.observe(inner);
    // The finger: start on the thread, end anywhere. `touchend` goes to the node the touch started
    // on, even when that node has been replaced meanwhile (a streaming answer becomes its stored
    // copy); a removed node's events reach neither the thread nor the window. So the end is heard on
    // that node itself, and, for every other case, on the window in the capture phase (touch and
    // pointer events: a pointer's capture is released when its node goes, and its end then goes to
    // the page).
    const up = (e: Event) => {
      if ((e as TouchEvent).touches?.length > 0 || !touching.current) return;
      if (e instanceof PointerEvent && e.pointerType !== "touch") return;
      touching.current = false;
      if (following.current) pin();
    };
    const down = (e: TouchEvent) => {
      touching.current = true;
      e.target?.addEventListener("touchend", up, { once: true, passive: true });
      e.target?.addEventListener("touchcancel", up, { once: true, passive: true });
    };
    const ends = ["touchend", "touchcancel", "pointerup", "pointercancel"] as const;
    el.addEventListener("touchstart", down, { passive: true });
    for (const t of ends) window.addEventListener(t, up, { capture: true, passive: true });
    return () => {
      sizes.disconnect();
      el.removeEventListener("touchstart", down);
      for (const t of ends) window.removeEventListener(t, up, { capture: true });
    };
  }, []);

  const onScroll = () => {
    const el = box.current!;
    const d = fromBottom(el);
    const top = el.scrollTop;
    if (top < lastTop.current && d > END_PX) following.current = false;
    else if (top > lastTop.current && d <= NEAR_PX) following.current = true;
    lastTop.current = top;
    atEnd.current = d <= END_PX;
    const nowAway = !following.current && d > END_PX;
    setAway(nowAway);
    if (!nowAway) setFresh(false);
    setScrolled(top > 4);
  };

  return (
    <>
      {/* While the thread is scrolled, its top edge under the strip fades: a message scrolling up reads
          as leaving the list, not as hidden behind the strip. Unscrolled, nothing fades. */}
      <div
        ref={box}
        role="log"
        className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", scrolled && "[mask-image:linear-gradient(to_bottom,transparent,black_20px)]", className)}
        onScroll={onScroll}
        onWheel={(e) => {
          if (e.deltaY < 0 && box.current!.scrollHeight > box.current!.clientHeight) following.current = false;
        }}
      >
        <div ref={content} className="flex flex-col gap-4 px-6 py-4">
          {children}
        </div>
      </div>
      {away && (
        <div ref={row} className="flex justify-center pt-2">
          <Button
            type="button"
            variant="outline"
            size={fresh ? "default" : "icon"}
            data-jump={fresh ? "new" : "plain"}
            className={cn("rounded-full dark:bg-background dark:hover:bg-muted", fresh && "gap-2 px-4 text-primary hover:text-primary")}
            // With news, the words on it are its name.
            aria-label={fresh ? undefined : t("goNewest")}
            onClick={(e) => {
              follow();
              box.current?.scrollTo({ top: box.current.scrollHeight, behavior: "smooth" });
              if (e.detail === 0) onJumpByKeyboard?.();
            }}
          >
            <ArrowDownIcon />
            {fresh && t("newMessage")}
          </Button>
        </div>
      )}
    </>
  );
}
