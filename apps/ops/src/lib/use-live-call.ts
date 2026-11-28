import { CALL_SAMPLE_RATE, CALL_SOCKET_PATH, type CallInfo, type CallServerMessage, type CallSpeaker, type CallUtterance } from "@stayfix/contracts";
import { CallLine, callSocketUrl, type MicProblem } from "@stayfix/ui/lib/call-audio";
import { queryOptions } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { API_URL, FIXTURES, ME } from "./api";

/** Whether the api answers calls: the console follows them only then (never on fixtures). */
export const callsQuery = queryOptions({
  queryKey: ["calls-available"],
  queryFn: async () => {
    if (FIXTURES) return false;
    const res = await fetch(`${API_URL}/health`);
    return res.ok && ((await res.json()) as { calls?: boolean }).calls === true;
  },
  staleTime: 5 * 60_000,
  retry: false,
});

export type SpeakingNow = { speaker: CallSpeaker; speakerName: string; text: string };

export type LiveCall = {
  call: CallInfo | null;
  lines: CallUtterance[];
  partials: SpeakingNow[];
  /** This console is the colleague talking with the guest. */
  joined: boolean;
  micProblem: MicProblem | null;
  join(): void;
  hangUp(): void;
};

const RECONNECT_MS = 3000;

/** The conversation's call as a colleague's console sees it: who is on, the transcript as it is spoken, join and end. */
export function useLiveCall(conversationId: string, enabled: boolean): LiveCall {
  const line = useRef<CallLine | null>(null);
  const shown = useRef<string | null>(null);
  const [call, setCall] = useState<CallInfo | null>(null);
  const [lines, setLines] = useState<CallUtterance[]>([]);
  const [partials, setPartials] = useState<SpeakingNow[]>([]);
  const [micProblem, setMicProblem] = useState<MicProblem | null>(null);

  useEffect(() => {
    if (!enabled || !conversationId) return;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      const l = new CallLine({
        url: callSocketUrl(API_URL, CALL_SOCKET_PATH, { conversation: conversationId, role: "staff", staff: ME.id }),
        rate: CALL_SAMPLE_RATE,
        listenOnly: true,
        onText: (raw) => {
          const m = JSON.parse(raw) as CallServerMessage;
          if (m.type === "call") {
            if (m.call && m.call.id !== shown.current) {
              shown.current = m.call.id;
              setLines([]);
              setPartials([]);
            }
            setCall((before) => m.call ?? (before?.state === "ended" ? before : null));
          } else if (m.type === "partial") setPartials((all) => [...all.filter((p) => p.speaker !== m.speaker), m]);
          else if (m.type === "agent_phrase")
            setPartials((all) => {
              const said = all.find((p) => p.speaker === "agent")?.text;
              return [...all.filter((p) => p.speaker !== "agent"), { speaker: "agent", speakerName: "Fixie", text: `${said ?? ""}${m.text}` }];
            });
          else if (m.type === "utterance") {
            setLines((all) => [...all, m.utterance]);
            setPartials((all) => all.filter((p) => p.speaker !== m.utterance.speaker));
          } else if (m.type === "clear") l.clear();
        },
        onClose: () => {
          if (line.current === l) line.current = null;
          if (!stopped) retry = setTimeout(connect, RECONNECT_MS);
        },
      });
      line.current = l;
      l.open();
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      line.current?.close();
      line.current = null;
    };
  }, [conversationId, enabled]);

  const join = useCallback(() => {
    const l = line.current;
    if (!l) return;
    void l.startMic().then((problem) => {
      setMicProblem(problem);
      if (!problem) l.send({ type: "join" });
    });
  }, []);

  const hangUp = useCallback(() => line.current?.send({ type: "hang_up" }), []);

  const joined = !!call && call.state !== "ended" && call.participants.some((p) => p.speaker === "staff" && p.id === ME.id && !p.leftAt);
  return { call, lines, partials, joined, micProblem, join, hangUp };
}
