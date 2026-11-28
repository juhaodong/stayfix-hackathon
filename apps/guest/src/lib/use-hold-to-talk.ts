import { useEffect, useMemo, useRef, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from "react";

import { browserRecognition, HoldToTalk, TalkGesture, type TalkState } from "@/lib/hold-to-talk";
import { locale } from "@/lib/i18n";

/** How long the hint and "nothing heard" stay. The microphone line stays until the guest types or holds again. */
const SHORT_NOTICE_MS = 4000;

export type HoldToTalkHandle = {
  /** The browser recognises speech; without it there is no microphone button at all. */
  supported: boolean;
  state: TalkState;
  /** The microphone button's handlers: pointer (touch and mouse) and keyboard (Space held). */
  bind: {
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => void;
    onPointerMove: (e: PointerEvent<HTMLButtonElement>) => void;
    onPointerUp: (e: PointerEvent<HTMLButtonElement>) => void;
    onPointerCancel: (e: PointerEvent<HTMLButtonElement>) => void;
    onLostPointerCapture: (e: PointerEvent<HTMLButtonElement>) => void;
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => void;
    onKeyUp: (e: KeyboardEvent<HTMLButtonElement>) => void;
    onBlur: () => void;
    onContextMenu: (e: { preventDefault: () => void }) => void;
  };
};

/**
 * Hold to talk for the guest chat's composer: `onDone` gets the words when the guest lets go
 * after a hold (they go in the box, not sent). The recognition is the browser's, in the app's language.
 */
export function useHoldToTalk(onDone: (text: string, byKeyboard: boolean) => void, draft: string): HoldToTalkHandle {
  const create = useMemo(browserRecognition, []);
  const done = useRef(onDone);
  done.current = onDone;
  const byKeyboard = useRef(false);
  const machine = useMemo(
    () =>
      create
        ? new HoldToTalk({ create, lang: locale, onDone: (text) => done.current(text, byKeyboard.current) })
        : null,
    [create],
  );
  const state = useSyncExternalStore(
    machine?.subscribe ?? noSubscribe,
    () => machine?.state ?? IDLE,
    () => machine?.state ?? IDLE,
  );

  // Short lines go by themselves; any line goes when the guest starts typing.
  useEffect(() => {
    if (!machine || (state.notice !== "hint" && state.notice !== "nothing")) return;
    const id = setTimeout(() => machine.clearNotice(), SHORT_NOTICE_MS);
    return () => clearTimeout(id);
  }, [machine, state.notice]);
  useEffect(() => {
    if (draft) machine?.clearNotice();
  }, [machine, draft]);
  // Leaving the tab or the screen stops listening.
  useEffect(() => {
    if (!machine) return;
    const hidden = () => document.hidden && machine.cancel();
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      machine.cancel();
    };
  }, [machine]);

  const gesture = useMemo(() => (machine ? new TalkGesture(machine) : null), [machine]);
  const bind: HoldToTalkHandle["bind"] = {
    onPointerDown: (e) => {
      if (!gesture || (e.pointerType === "mouse" && e.button !== 0)) return;
      // No focus move, no text selection, no long-press menu: the finger stays on the button.
      e.preventDefault();
      if (!gesture.down(e.pointerId, e.clientX, e.clientY)) return;
      byKeyboard.current = false;
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e) => gesture?.move(e.pointerId, e.clientX, e.clientY),
    onPointerUp: (e) => gesture?.up(e.pointerId),
    onPointerCancel: (e) => gesture?.interrupted(e.pointerId),
    onLostPointerCapture: (e) => gesture?.interrupted(e.pointerId),
    onKeyDown: (e) => {
      if (!machine) return;
      if (e.key === " ") {
        e.preventDefault();
        if (e.repeat) return;
        byKeyboard.current = true;
        machine.press();
      } else if (e.key === "Enter") {
        e.preventDefault();
        machine.hint();
      } else if (e.key === "Escape" && machine.state.phase !== "idle") {
        e.preventDefault();
        machine.cancel();
      }
    },
    onKeyUp: (e) => {
      if (e.key !== " " || !byKeyboard.current) return;
      e.preventDefault();
      machine?.release();
    },
    onBlur: () => {
      if (machine?.state.phase === "listening") machine.cancel();
    },
    onContextMenu: (e) => e.preventDefault(),
  };

  return { supported: machine !== null, state, bind };
}

const IDLE: TalkState = { phase: "idle", text: "", interim: "", speaking: false, notice: null };
const noSubscribe = () => () => {};
