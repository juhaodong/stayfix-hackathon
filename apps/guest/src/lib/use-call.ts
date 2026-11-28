import { CALL_SAMPLE_RATE, CALL_SOCKET_PATH, type CallInfo, type CallServerMessage, type CallSpeaker, type CallUtterance } from "@stayfix/contracts";
import { CallLine, callSocketUrl } from "@stayfix/ui/lib/call-audio";
import { queryOptions } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, API_URL, withGuestToken } from "./api";
import { renewGuestTokens } from "./session";

/** Whether the api answers calls (it has a speech service): the call button shows only then. */
export const callsQuery = queryOptions({
  queryKey: ["calls-available"],
  queryFn: async () => (await api<{ calls?: boolean }>("/health")).calls === true,
  staleTime: 5 * 60_000,
  retry: false,
});

export type CallPhase = "idle" | "connecting" | "live" | "ended" | "failed" | "denied";

export type GuestCall = {
  phase: CallPhase;
  call: CallInfo | null;
  lines: CallUtterance[];
  /** Words still being said, by who says them: the guest's as they are heard, Fixie's as they are spoken. */
  speaking: Partial<Record<CallSpeaker, string>>;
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
  const [speaking, setSpeaking] = useState<Partial<Record<CallSpeaker, string>>>({});
  const [agentSpeaking, setAgentSpeaking] = useState(false);
  const [muted, setMutedState] = useState(false);

  const start = useCallback(() => {
    if (line.current) return;
    setPhase("connecting");
    setLines([]);
    setSpeaking({});
    setCall(null);
    setMutedState(false);
    const l = new CallLine({
      url: () => withGuestToken(callSocketUrl(API_URL, CALL_SOCKET_PATH, { conversation: conversationId, role: "guest" })),
      rate: CALL_SAMPLE_RATE,
      onText: (raw) => {
        const m = JSON.parse(raw) as CallServerMessage;
        if (m.type === "call") {
          setCall(m.call);
          if (m.call?.state === "ended") {
            setPhase((p) => (p === "failed" ? p : m.call?.endReason === "failed" ? "failed" : "ended"));
            l.close();
            if (line.current === l) line.current = null;
            setAgentSpeaking(false);
          } else if (m.call) setPhase("live");
        } else if (m.type === "utterance") {
          setLines((all) => [...all, m.utterance]);
          setSpeaking(({ [m.utterance.speaker]: _done, ...rest }) => rest);
        } else if (m.type === "partial") setSpeaking((now) => ({ ...now, [m.speaker]: m.text }));
        else if (m.type === "agent_phrase") setSpeaking((now) => ({ ...now, agent: `${now.agent ?? ""}${m.text}` }));
        else if (m.type === "agent_speaking") setAgentSpeaking(m.speaking);
        else if (m.type === "clear") l.clear();
        else if (m.type === "error") setPhase("failed");
      },
      onClose: () => {
        if (line.current === l) line.current = null;
        setAgentSpeaking(false);
        setPhase((p) => (p === "connecting" ? "failed" : p === "live" ? "ended" : p));
      },
    });
    line.current = l;
    void l.startMic().then(async (problem) => {
      // The microphone prompt may have taken longer than the URL token lives: a fresh one first.
      if (!problem) return renewGuestTokens().finally(() => l.open());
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

  const dismiss = useCallback(() => {
    line.current?.close();
    line.current = null;
    setPhase("idle");
  }, []);

  useEffect(() => () => line.current?.close(), []);

  return { phase, call, lines, speaking, agentSpeaking, muted, start, hangUp, setMuted, dismiss };
}
