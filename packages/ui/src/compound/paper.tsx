import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import "./paper.css";

/**
 * A document as a sheet of A4 paper, read-only. Shared by the
 * console's Documents tab and the owner portal's papers: the same sheet for the same body.
 * `photoUrl` says where an attached photo is served; without it a photo shows as its caption.
 */
type PhotoUrl = (attachmentId: string) => string;

/** The shape of a paper (`DocumentBody` in `@stayfix/contracts`), restated so the kit needs no contracts. */
type DocumentSection =
  | { kind: "text"; heading: string | null; paragraphs: string[] }
  | { kind: "facts"; heading: string | null; rows: { label: string; value: string }[] }
  | { kind: "money"; heading: string | null; rows: { label: string; cents: number }[] }
  | { kind: "times"; heading: string | null; rows: { when: string; text: string }[] }
  | { kind: "photos"; heading: string | null; items: { attachmentId: string | null; caption: string }[] }
  | { kind: "note"; heading: string | null; lines: string[] }
  | { kind: "signatures"; rows: { role: string; name: string | null; signedAt: string | null }[] };
export type DocumentBody = {
  issuer: string;
  number: string;
  title: string;
  dateLine: string;
  to: { name: string; line: string };
  about: { name: string; line: string };
  sections: DocumentSection[];
  footer: string;
};

const formatCents = (cents: number) =>
  `${cents < 0 ? "\u2212" : ""}€${(Math.abs(cents) / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dayMonthYear = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** A document as a sheet of A4 paper, 794 × 1123 px. */
export function DocumentPaper({ body, photoUrl }: { body: DocumentBody; photoUrl?: PhotoUrl }) {
  return (
    <article className="sf-paper" aria-label={body.title}>
      <div className="sf-paper-head">
        <span className="sf-paper-mark" aria-hidden />
        <span className="sf-paper-issuer">{body.issuer}</span>
        <span className="sf-paper-small">{body.number}</span>
      </div>

      <h1 className="sf-paper-title">{body.title}</h1>
      <p className="sf-paper-quiet">{body.dateLine}</p>

      <div className="sf-paper-parties">
        <Party label="To" name={body.to.name} line={body.to.line} />
        <Party label="About" name={body.about.name} line={body.about.line} />
      </div>

      <div className="sf-paper-sections">
        {body.sections.map((s, i) => (
          <Section key={i} s={s} photoUrl={photoUrl} />
        ))}
      </div>

      <span className="sf-paper-spacer" />
      <div className="sf-paper-foot sf-paper-small">{body.footer}</div>
    </article>
  );
}

function Party({ label, name, line }: { label: string; name: string; line: string }) {
  return (
    <div className="sf-paper-col">
      <span className="sf-paper-small">{label}</span>
      <span className="sf-paper-strong">{name}</span>
      <span className="sf-paper-soft">{line}</span>
    </div>
  );
}

function Section({ s, photoUrl }: { s: DocumentSection; photoUrl?: PhotoUrl }) {
  const heading = "heading" in s && s.heading ? <h2>{s.heading}</h2> : null;
  return (
    <section className="sf-paper-section">
      {heading}
      <SectionBody s={s} photoUrl={photoUrl} />
    </section>
  );
}

function SectionBody({ s, photoUrl }: { s: DocumentSection; photoUrl?: PhotoUrl }) {
  switch (s.kind) {
    case "text":
      return s.paragraphs.map((p, i) => <p key={i}>{p}</p>);
    case "facts":
      return (
        <dl className="sf-paper-facts">
          {s.rows.map((r, i) => (
            <Fact key={i} label={r.label} value={r.value} />
          ))}
        </dl>
      );
    case "money":
      return (
        <div>
          {s.rows.map((r, i) => (
            <div key={i} className={`sf-paper-money-row${i === s.rows.length - 1 ? " is-total" : ""}`}>
              <span>{r.label}</span>
              <span className="sf-paper-num">{formatCents(r.cents)}</span>
            </div>
          ))}
        </div>
      );
    case "times":
      return (
        <div className="sf-paper-times">
          {s.rows.map((r, i) => (
            <Time key={i} when={r.when} text={r.text} />
          ))}
        </div>
      );
    case "photos":
      return (
        <div className="sf-paper-photos">
          {s.items.map((p, i) => (
            <figure key={i} className="sf-paper-photo">
              <span className="sf-paper-photo-img">
                {p.attachmentId && photoUrl ? <img src={photoUrl(p.attachmentId)} alt={p.caption} /> : <PhotoIcon label={p.caption} />}
              </span>
              <figcaption className="sf-paper-small">{p.caption}</figcaption>
            </figure>
          ))}
        </div>
      );
    case "note":
      return (
        <div className="sf-paper-box">
          {s.lines.map((l, i) => (
            <span key={i}>{l}</span>
          ))}
        </div>
      );
    case "signatures":
      return (
        <div className="sf-paper-signs">
          {s.rows.map((r, i) => {
            const waiting = !r.signedAt;
            const value = r.signedAt ? [r.name, dayMonthYear(r.signedAt)].filter(Boolean).join(" · ") : r.name ? `${r.name}, not signed yet` : "Waiting for signature";
            return (
              <div key={i} className="sf-paper-col" style={{ gap: 4 }}>
                <span className={`sf-paper-sign-line${waiting ? " is-waiting" : ""}`}>{value}</span>
                <span className="sf-paper-small">{r.role}</span>
              </div>
            );
          })}
        </div>
      );
  }
}

const Fact = ({ label, value }: { label: string; value: string }) => (
  <>
    <dt>{label}</dt>
    <dd>{value}</dd>
  </>
);
const Time = ({ when, text }: { when: string; text: string }) => (
  <>
    <span className="sf-paper-quiet sf-paper-num">{when}</span>
    <span>{text}</span>
  </>
);

function PhotoIcon({ label }: { label: string }) {
  return (
    <svg role="img" aria-label={label} viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="m4 18 5-5 4 4 3-3 4 4" />
    </svg>
  );
}

/** The paper scaled to the width of its container, never larger than A4 at 100%. */
export function ScaledPaper({ body, photoUrl }: { body: DocumentBody; photoUrl?: PhotoUrl }) {
  const frame = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ scale: 0, height: 1123 });

  useLayoutEffect(() => {
    const f = frame.current;
    const s = sheet.current;
    if (!f || !s) return;
    const measure = () => {
      const scale = Math.min(1, f.clientWidth / 794);
      setSize({ scale, height: s.offsetHeight * scale });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(f);
    ro.observe(s);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={frame} className="mx-auto w-full max-w-[796px] overflow-hidden rounded-xl border bg-white" style={{ height: size.height + 2 }}>
      <div ref={sheet} style={{ width: 794, transform: `scale(${size.scale})`, transformOrigin: "top left", visibility: size.scale ? "visible" : "hidden" }}>
        <DocumentPaper body={body} photoUrl={photoUrl} />
      </div>
    </div>
  );
}

/** Only one paper prints at a time, whichever viewer asked. */
let printing = false;

/**
 * "Download": mounts a print copy of the paper outside the app (with its own A4 @page rule), opens
 * the browser's print, and removes the copy when printing is over. See paper.css.
 */
export function usePrintPaper(body: DocumentBody | undefined, photoUrl?: PhotoUrl) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
    const done = () => {
      printing = false;
      setOn(false);
    };
    window.addEventListener("afterprint", done, { once: true });
    // Let the copy render before the print dialog takes its snapshot.
    const t = requestAnimationFrame(() => window.print());
    return () => {
      cancelAnimationFrame(t);
      window.removeEventListener("afterprint", done);
      printing = false;
    };
  }, [on]);
  const print = () => {
    if (printing || !body) return;
    printing = true;
    setOn(true);
  };
  const copy =
    on && body
      ? createPortal(
          <div className="sf-print">
            <style>{"@media print { @page { size: A4; margin: 16mm 19mm; } }"}</style>
            <DocumentPaper body={body} photoUrl={photoUrl} />
          </div>,
          document.body,
        )
      : null;
  return { print, copy };
}
