import { CALL_SAMPLE_RATE, CALL_SOCKET_PATH, type CallInfo, type CallServerMessage, type CallUtterance } from "@stayfix/contracts";
import { CallLine, callSocketUrl } from "@stayfix/ui/lib/call-audio";
import { useCallback, useEffect, useRef, useState } from "react";
import { API_URL } from "./api";

/** The guest app shows the call button only where the api answers calls. */
export const CALLS_ON = import.meta.env.VITE_CALLS === "1";

export type CallPhase = "idle" | "connecting" | "live" | "ended" | "failed" | "denied";

export type GuestCall = {
  phase: CallPhase;
  call: CallInfo | null;
  lines: CallUtterance[];
  agentSpeaking: boolean;
  muted: boolean;
  start(): void;
  hangUp(): void;
  setMuted(muted: boolean): void;
  dismiss(): void;
};

export function useCall(conversationId: string): GuestCall {
  const line = useRef<CallLine | null>(null);
  const [phase, setPhase] = useState<CallPhase>("idle");
  const [call, setCall] = useState<CallInfo | null>(null);
  const [lines, setLines] = useState<CallUtterance[]>([]);
  const [agentSpeaking, setAgentSpeaking] = useState(false);
  const [muted, setMutedState] = useState(false);

  const start = useCallback(() => {
    if (line.current) return;
    setPhase("connecting");
    setLines([]);
    setCall(null);
    setMutedState(false);
    const l = new CallLine({
      url: callSocketUrl(API_URL, CALL_SOCKET_PATH, { conversation: conversationId, role: "guest" }),
      rate: CALL_SAMPLE_RATE,
      onText: (raw) => {
        const m = JSON.parse(raw) as CallServerMessage;
        if (m.type === "call") {
          setCall(m.call);
          if (m.call?.state === "ended") setPhase((p) => (p === "failed" ? p : m.call?.endReason === "failed" ? "failed" : "ended"));
          else if (m.call) setPhase("live");
        } else if (m.type === "utterance") setLines((all) => [...all, m.utterance]);
        else if (m.type === "agent_speaking") setAgentSpeaking(m.speaking);
        else if (m.type === "clear") l.clear();
        else if (m.type === "error") setPhase("failed");
      },
      onClose: () => {
        line.current = null;
        setAgentSpeaking(false);
        setPhase((p) => (p === "connecting" ? "failed" : p === "live" ? "ended" : p));
      },
    });
    line.current = l;
    void l.startMic().then((problem) => {
      if (!problem) return l.open();
      l.close();
      line.current = null;
      setPhase(problem === "denied" ? "denied" : "failed");
    });
  }, [conversationId]);

  const hangUp = useCallback(() => {
    line.current?.send({ type: "hang_up" });
    line.current?.close();
    line.current = null;
    setPhase("ended");
  }, []);

  const setMuted = useCallback((m: boolean) => {
    line.current?.setMuted(m);
    setMutedState(m);
  }, []);

  const dismiss = useCallback(() => setPhase("idle"), []);

  useEffect(() => () => line.current?.close(), []);

  return { phase, call, lines, agentSpeaking, muted, start, hangUp, setMuted, dismiss };
}
