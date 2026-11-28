import { Chat, useChat } from "@ai-sdk/react";
import { MessageResponse } from "@stayfix/ui/ai-elements/message";
import { Shimmer } from "@stayfix/ui/ai-elements/shimmer";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate, useSearch } from "@tanstack/react-router";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ComponentProps } from "react";

import { Composer } from "@/components/messages/composer";
import { LINK, QuietButton } from "@/components/shell/buttons";
import { FIXIE_COMPOSE_KEY } from "@/lib/compose";
import { ExpandButton, FADE_TOP, HEAD, HEAD_TOP, SCROLL } from "@/components/shell/panel";
import { FIXIE_CHAT } from "@/fixtures/fixie";
import { API_URL, FIXTURES, ME } from "@/lib/api";
import { hasRightPanel, playbookOfPage, useBoardQuery, usePanel } from "@/lib/panel";
import { caseQuery } from "@/lib/queries";

/** What the person is looking at; the api uses it for "this case" and "this apartment". */
type PageContext = { path: string; conversationId?: string; apartmentCode?: string; playbookId?: string; playbookStep?: string };
/**
 * What an answer names that the console can open, carried by the api next to the text: the
 * front links the exact label, nothing else. A name with no reference stays plain text.
 */
type Ref = { kind: "ticket"; label: string; caseId: string; tab: "fix" } | { kind: "apartment"; label: string; code: string } | { kind: "case"; label: string; caseId: string };
type Data = { activity: { label: string }; references: { refs: Ref[] } };
type FixieMessage = UIMessage<unknown, Data>;

/** The thread, the questions and the header span the panel like the composer under them. */
const FIXIE_COLUMN = "w-full px-10 max-md:px-4";

/** The empty chat's three questions: one tap asks it. */
const STARTERS = ["What is at risk before tomorrow's arrivals?", "What did we promise guests today that is still open?", "Who is waiting longest?"];

const REF_URL = "https://fixie.ref/";
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * The answer's Markdown with each referenced label made a link to `https://fixie.ref/<n>` (longest label
 * first, whole words only). An absolute placeholder: the Markdown renderer drops relative links. The
 * anchor drawn for it (AnswerText) never goes there.
 */
function linked(text: string, refs: Ref[]): string {
  if (!refs.length) return text;
  const order = refs.map((r, i) => ({ r, i })).sort((a, b) => b.r.label.length - a.r.label.length);
  // Case-insensitive ("lift out of order" links "Lift out of order"); the link keeps the answer's own words.
  const re = new RegExp(`(?<![\\w\\[-])(${order.map((x) => escape(x.r.label)).join("|")})(?![\\w\\]-])`, "gi");
  // Each label is a link once, where the answer first names it: the same code three times is one link, not three.
  const done = new Set<string>();
  // Never inside inline or fenced code: a link there would show as "[x](…)".
  return text
    .split(/(```[\s\S]*?```|`[^`\n]*`)/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(re, (said) => {
            const key = said.toLowerCase();
            const hit = order.find((x) => x.r.label.toLowerCase() === key);
            if (!hit || done.has(key)) return said;
            done.add(key);
            return `[${said}](${REF_URL}${hit.i})`;
          }),
    )
    .join("");
}

/** Per person: switching persona is a reload in the same tab, and one person's chat with Fixie is never another's. */
const STORE = `stayfix-ops-fixie-chat:${ME.id}`;

function loadHistory(): FixieMessage[] {
  try {
    const kept = JSON.parse(sessionStorage.getItem(STORE) ?? "[]") as FixieMessage[];
    if (kept.length || !FIXTURES) return kept;
  } catch {
    // unreadable: start over
  }
  return FIXTURES ? FIXIE_CHAT.map((m, i) => ({ id: `fixture_${i}`, role: m.role, parts: [{ type: "text", text: m.text }] })) : [];
}

// One chat for the whole tab, outside React: an answer keeps streaming while a case is open instead.
let page: PageContext = { path: "/" };
/** The caller's board query: Fixie reads and links only what this board can show. */
let board: { manager?: string; team?: string } = {};
let activity: string | null = null;
const activityListeners = new Set<() => void>();
const setActivity = (a: string | null) => {
  activity = a;
  activityListeners.forEach((l) => l());
};
const chat = new Chat<FixieMessage>({
  id: "fixie",
  messages: loadHistory(),
  transport: new DefaultChatTransport({ api: `${API_URL}/assistant/chat`, headers: { "x-staff-id": ME.id, "x-staff-name": ME.name }, body: () => ({ page, board }) }),
  onData: (part) => {
    if (part.type === "data-activity") setActivity(part.data.label);
  },
  onFinish: () => {
    setActivity(null);
    try {
      sessionStorage.setItem(STORE, JSON.stringify(chat.messages));
    } catch {
      // full or blocked: the chat still works
    }
  },
  onError: () => setActivity(null),
});

/** The private chat with Fixie in the right panel. Fixie reads the cases, apartments and playbooks; it changes nothing. */
export default function FixieChat() {
  const pathname = useLocation({ select: (l) => l.pathname });
  const panel = usePanel();
  // Fixie opens over a case: that case is what "this case" means.
  const { data: open } = useQuery({ ...caseQuery(panel.case ?? "", useBoardQuery()), enabled: !!panel.case });
  const query = useBoardQuery();
  // On a playbook's page Fixie is about that playbook, and the step chosen on it.
  const step = useSearch({ strict: false, select: (s: Record<string, unknown>) => (typeof s.step === "string" ? s.step : undefined) });
  const playbookId = playbookOfPage(pathname);
  page = { path: pathname, conversationId: open?.conversationId, apartmentCode: pathname.match(/^\/apartments\/([^/]+)/)?.[1], ...(playbookId ? { playbookId, ...(step ? { playbookStep: step } : {}) } : {}) };
  board = { ...(query.manager ? { manager: query.manager } : {}), ...(query.team ? { team: query.team } : {}) };
  const navigate = useNavigate();
  // A reference opens the way the rest of the console does: a case in the right panel on its tab (Fixie
  // steps aside; ⌘J brings it back with the chat intact), an apartment's page on the left.
  const openRef = (r: Ref) => {
    if (r.kind === "apartment") void navigate({ to: "/apartments/$code", params: { code: r.code }, search: (prev: Record<string, unknown>) => ({ ...prev, view: undefined }) });
    // A case opens beside Cases and the Board; from a playbook's page it goes to Cases.
    else void navigate({ to: hasRightPanel(pathname) ? "." : "/cases", search: (prev: Record<string, unknown>) => ({ ...prev, case: r.caseId, tab: r.kind === "ticket" ? r.tab : undefined, chat: undefined, fixie: undefined }) });
  };

  const c = useChat({ chat });
  const label = useSyncExternalStore(
    (l) => (activityListeners.add(l), () => activityListeners.delete(l)),
    () => activity,
  );
  const busy = c.status === "submitted" || c.status === "streaming";

  // Open at the newest answer; follow a streaming one only while the reader is at the bottom.
  const box = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  useLayoutEffect(() => {
    if (box.current && atBottom.current) box.current.scrollTop = box.current.scrollHeight;
  });
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, []);

  const last = c.messages.at(-1);
  const waitingForWords = busy && (last?.role !== "assistant" || !last.parts.some((p) => p.type === "text" && p.text.trim()));
  const text = (m: FixieMessage) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
  const refsOf = (m: FixieMessage): Ref[] => m.parts.flatMap((p) => (p.type === "data-references" ? p.data.refs : []));
  const ask = (t: string) => {
    atBottom.current = true;
    void c.sendMessage({ text: t });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className={cn(FIXIE_COLUMN, HEAD_TOP, "shrink-0 pb-2")}>
        <div className={HEAD}>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg leading-snug font-bold tracking-[-0.015em]">Fixie</h2>
          </div>
          {c.messages.length > 0 && (
            <QuietButton
              size="sm"
              onClick={() => {
                void c.stop();
                c.setMessages([]);
                setActivity(null);
                sessionStorage.removeItem(STORE);
              }}
            >
              New chat
            </QuietButton>
          )}
          <ExpandButton />
        </div>
      </header>
      <div
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className={cn("min-h-0 flex-1 overflow-y-auto", SCROLL, FADE_TOP)}
      >
        <div className={cn(FIXIE_COLUMN, "flex flex-col gap-6 pt-6 pb-6")}>
          {c.messages.length === 0 && !busy && (
            // The empty chat offers three questions as quiet text actions; they go once the chat has a message.
            <div className="flex flex-col items-start gap-2">
              {STARTERS.map((q) => (
                <QuietButton key={q} size="sm" onClick={() => ask(q)} className="h-auto min-h-9 py-2 text-left font-normal whitespace-normal">
                  {q}
                </QuietButton>
              ))}
            </div>
          )}
          {c.messages.map((m) =>
            m.role === "user" ? (
              <div key={m.id} className="max-w-[86%] self-end rounded-2xl rounded-br-md bg-primary px-4 py-3 whitespace-pre-wrap text-primary-foreground">
                {text(m)}
              </div>
            ) : (
              text(m).trim() && (
                <div key={m.id} className="max-w-[86%] self-start rounded-2xl rounded-bl-md bg-tint px-4 py-3 text-base">
                  <AnswerText text={text(m)} refs={refsOf(m)} onOpen={openRef} />
                </div>
              )
            ),
          )}
          {waitingForWords && <Shimmer className="text-base">{label ?? "Fixie is looking it up…"}</Shimmer>}
          {c.error && (
            <p className="text-base text-destructive">
              Fixie could not answer.{" "}
              <QuietButton size="sm" className="ml-2" onClick={() => void c.regenerate()}>
                Try again
              </QuietButton>
            </p>
          )}
        </div>
      </div>
      <Composer
        storeKey={FIXIE_COMPOSE_KEY}
        mode="ask"
        name={null}
        streaming={busy}
        onStop={() => void c.stop()}
        onSend={ask}
      />
    </div>
  );
}

/**
 * One answer: its Markdown, with each label the api carried a reference for as a link that opens it
 * in the console. Links are buttons in behaviour: they never leave the page.
 */
function AnswerText({ text, refs, onOpen }: { text: string; refs: Ref[]; onOpen: (r: Ref) => void }) {
  // One link component per set of references: a new one on every render would remount the links while
  // the answer streams (and lose a focused link).
  const open = useRef(onOpen);
  open.current = onOpen;
  // By value, not by array identity: the parts are read anew on every render.
  const key = JSON.stringify(refs);
  const components = useMemo(() => ({ a: refLink(refs, (r) => open.current(r)) }), [key]);
  return (
    <MessageResponse className="text-base" components={components} linkSafety={{ enabled: false }}>
      {linked(text, refs)}
    </MessageResponse>
  );
}

/** The anchor for a reference: it opens the thing in the console and never leaves the page. */
function refLink(refs: Ref[], onOpen: (r: Ref) => void) {
  return function RefLink(props: ComponentProps<"a"> & { node?: unknown }) {
    const { href, children } = props;
    const n = href?.startsWith(REF_URL) ? href.slice(REF_URL.length) : undefined;
    const r = n !== undefined ? refs[Number(n)] : undefined;
    if (!r) return <span>{children}</span>;
    return (
      <a
        href={`#${r.kind}-${r.label}`}
        data-fixie-ref={r.kind}
        onClick={(e) => {
          e.preventDefault();
          onOpen(r);
        }}
        // A code never breaks over two lines; a case's title may wrap like any words.
        className={cn(
          LINK,
          "font-medium",
          r.kind !== "case" && "whitespace-nowrap",
        )}
      >
        {children}
      </a>
    );
  };
}
