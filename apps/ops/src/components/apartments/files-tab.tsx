import { APARTMENT_FILE_KIND_LABEL, ApartmentFileKind, MAX_APARTMENT_FILE_BYTES, type ApartmentFile, type ApartmentFilesView, type PatchApartmentFile, type UploadApartmentFile } from "@stayfix/contracts";
import { ArrowUpIcon, BookOpenIcon, CloseIcon, LockIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { ICON_16, ICON_18 } from "@/components/case-group/ui";
import { FixieAvatar } from "@/components/fixie/fixie-avatar";
import { FOCUS_RING } from "@/components/shell/buttons";
import { API_URL, ME } from "@/lib/api";

import { BOX_TIGHT, Btn, LINK_TEXT, SectionHead } from "./detail-ui";

/**
 * The apartment's files: one
 * table (the file, its type, whether Fixie may use it, when it changed, Replace and Remove), the drop
 * zone, and "How Fixie uses a file" (team only): Fixie's latest answer that quoted one, with its source.
 */

const TH = "border-b border-border px-3 py-2 text-left font-normal whitespace-nowrap text-muted-foreground";
const TD = "border-b border-border p-3 align-middle";
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const TIME = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Where a file's bytes are; a page opens the browser's PDF viewer there. `?staff=`: an iframe sends no headers. */
export const fileUrl = (id: string, page?: number | null) => `${API_URL}/files/${id}/content?staff=${encodeURIComponent(ME.id)}${page ? `#page=${page}` : ""}`;

const TeamOnlyMark = () => (
  <span className="inline-flex items-center gap-2 text-muted-foreground">
    <LockIcon aria-hidden="true" style={ICON_16} />
    Team only
  </span>
);

/** A file read for an upload: its name, type and bytes as base64. */
export async function readUpload(file: File): Promise<UploadApartmentFile> {
  if (file.size > MAX_APARTMENT_FILE_BYTES) throw new Error(`${file.name} is larger than 10 MB.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { name: file.name, mediaType: file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "text/plain"), data: btoa(bin) };
}

function FixieSwitch({ file, onChange }: { file: ApartmentFile; onChange: (on: boolean) => void }) {
  const never = file.fixieMayUse === null;
  const on = file.fixieMayUse === true;
  return (
    <div className="grid gap-1">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={`Fixie may use ${file.title}`}
        disabled={never}
        onClick={() => onChange(!on)}
        className={cn("inline-flex w-fit cursor-pointer items-center gap-2 rounded-lg disabled:cursor-default", FOCUS_RING)}
      >
        <span className={cn("relative h-6 w-10 rounded-full transition-colors", on ? "bg-primary" : "bg-input", never && "opacity-50")}>
          <span className={cn("absolute top-1 size-4 rounded-full bg-background transition-[left]", on ? "left-5" : "left-1")} />
        </span>
        {never ? <span className="text-muted-foreground">{file.note}</span> : <span>{on ? "Yes" : "No"}</span>}
      </button>
      {!never && file.note && <span className="text-muted-foreground">{file.note}</span>}
    </div>
  );
}

export function FilesTab({
  view,
  onUpload,
  onReplace,
  onPatch,
  onRemove,
  onOpen,
  onOpenCase,
}: {
  view: ApartmentFilesView;
  onUpload: (files: File[]) => Promise<void>;
  onReplace: (id: string, file: File) => Promise<void>;
  onPatch: (id: string, patch: PatchApartmentFile) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onOpen: (file: { id: string; title: string; mediaType: string }, page?: number | null) => void;
  onOpenCase?: (caseId: string) => void;
}) {
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const choose = useRef<HTMLInputElement>(null);
  const replace = useRef<HTMLInputElement>(null);
  const replacing = useRef<string | null>(null);
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  };
  const upload = (list: FileList | null) => list && list.length > 0 && void run(() => onUpload([...list]));
  const c = view.lastCitation;
  const citedFile = c ? view.files.find((f) => f.id === c.fileId) : undefined;

  return (
    <section className="grid content-start gap-3" aria-label="Files">
      <SectionHead title="Files" bare>
        <span className="text-muted-foreground">{view.files.length === 1 ? "1 file" : `${view.files.length} files`}</span>
        <Btn size="sm" onClick={() => choose.current?.click()} disabled={busy}>
          <ArrowUpIcon aria-hidden="true" style={ICON_16} />
          Upload
        </Btn>
      </SectionHead>
      <input ref={choose} type="file" multiple hidden accept="application/pdf,image/png,image/jpeg,image/webp,text/plain" onChange={(e) => (upload(e.target.files), (e.target.value = ""))} />
      <input
        ref={replace}
        type="file"
        hidden
        accept="application/pdf,image/png,image/jpeg,image/webp,text/plain"
        onChange={(e) => {
          const f = e.target.files?.[0];
          const id = replacing.current;
          e.target.value = "";
          if (f && id) void run(() => onReplace(id, f));
        }}
      />

      {view.files.length > 0 && (
        <div className={cn(BOX_TIGHT, "overflow-x-auto pb-0")}>
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={TH}>File</th>
                <th className={cn(TH, "max-md:hidden")}>Type</th>
                <th className={TH}>Fixie may use</th>
                <th className={cn(TH, "max-md:hidden")}>Updated</th>
                <th className={cn(TH, "text-right")}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {view.files.map((f) => (
                <tr key={f.id} className="[&:last-child>td]:border-b-0">
                  <td className={TD}>
                    <div className="flex items-center gap-3">
                      <span className="grid h-10 w-9 shrink-0 place-items-center rounded-lg border border-border text-sm font-medium text-muted-foreground">{f.badge}</span>
                      <span className="grid min-w-0">
                        <button type="button" onClick={() => onOpen(f)} className={cn("w-fit cursor-pointer text-left font-medium hover:underline", FOCUS_RING)}>
                          {f.title}
                        </button>
                        <span className="text-muted-foreground">
                          <span className="md:hidden">{APARTMENT_FILE_KIND_LABEL[f.kind]} · </span>
                          {f.subtitle}
                          {f.version > 1 ? ` · version ${f.version}` : ""}
                        </span>
                      </span>
                    </div>
                  </td>
                  <td className={cn(TD, "max-md:hidden")}>
                    <select
                      aria-label={`Type of ${f.title}`}
                      value={f.kind}
                      disabled={busy}
                      onChange={(e) => void run(() => onPatch(f.id, { kind: e.target.value as ApartmentFile["kind"] }))}
                      className={cn("h-9 cursor-pointer rounded-lg border border-input bg-background px-2", FOCUS_RING)}
                    >
                      {ApartmentFileKind.options.map((k) => (
                        <option key={k} value={k}>
                          {APARTMENT_FILE_KIND_LABEL[k]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className={TD}>
                    <FixieSwitch file={f} onChange={(on) => void run(() => onPatch(f.id, { fixieMayUse: on }))} />
                  </td>
                  <td className={cn(TD, "whitespace-nowrap tabular-nums max-md:hidden")}>{DAY.format(new Date(f.updatedAt))}</td>
                  <td className={cn(TD, "text-right whitespace-nowrap")}>
                    {removing === f.id ? (
                      <span className="inline-flex items-center gap-2">
                        <span className="text-muted-foreground">Remove it?</span>
                        <Btn size="sm" onClick={() => void run(async () => (await onRemove(f.id), setRemoving(null)))}>
                          Remove
                        </Btn>
                        <Btn size="sm" icon aria-label="Keep it" onClick={() => setRemoving(null)}>
                          <CloseIcon aria-hidden="true" style={ICON_16} />
                        </Btn>
                      </span>
                    ) : (
                      <span className="inline-flex gap-2">
                        <Btn size="sm" disabled={busy} onClick={() => ((replacing.current = f.id), replace.current?.click())}>
                          Replace
                        </Btn>
                        <Btn size="sm" disabled={busy} aria-label={`Remove ${f.title}`} onClick={() => setRemoving(f.id)}>
                          Remove
                        </Btn>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => (e.preventDefault(), setOver(false), upload(e.dataTransfer.files))}
        className={cn("flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-input p-4 text-muted-foreground", over && "border-foreground bg-muted")}
      >
        <ArrowUpIcon aria-hidden="true" style={ICON_18} />
        <span className="min-w-0 flex-1">Drop files here: manuals, house rules, a floor plan, photos. Choose a type after upload.</span>
        <Btn size="sm" disabled={busy} onClick={() => choose.current?.click()}>
          Choose files
        </Btn>
      </div>
      {error && (
        <p role="alert" className="m-0 text-destructive">
          {error}
        </p>
      )}

      <div className="grid gap-3 rounded-2xl bg-muted/70 p-6">
        <div className="flex items-center gap-3">
          <b className="flex-1 font-semibold">How Fixie uses a file</b>
          <TeamOnlyMark />
        </div>
        {c ? (
          <>
            <span className="text-muted-foreground">
              From the group{" "}
              {onOpenCase ? (
                <button type="button" className={cn(LINK_TEXT, FOCUS_RING)} onClick={() => onOpenCase(c.caseId)}>
                  {c.group}
                </button>
              ) : (
                c.group
              )}
              , {DAY.format(new Date(c.at))} {TIME.format(new Date(c.at))}. The guest sees the answer; the team also sees where it came from.
            </span>
            <div className="flex items-start gap-3">
            <FixieAvatar className="size-7 shrink-0" />
            <div className="grid min-w-0 flex-1 gap-2 rounded-2xl border border-border bg-background p-4">
              <span>
                <b className="font-semibold">Fixie</b> <span className="text-muted-foreground">· AI assistant · {TIME.format(new Date(c.at))}</span>
              </span>
              <span className="whitespace-pre-line">{c.text}</span>
              <Citation title={c.fileTitle} page={c.page} onOpen={() => onOpen({ id: c.fileId, title: c.fileTitle, mediaType: citedFile?.mediaType ?? "application/pdf" }, c.page)} />
            </div>
            </div>
          </>
        ) : (
          <span className="text-muted-foreground">When Fixie answers a guest from one of these files, the answer shows here with the page it came from. The guest sees the answer; only the team sees where it came from.</span>
        )}
      </div>
    </section>
  );
}

/** "From the Vaillant ecoTEC plus manual, p. 12", team only (a message of Fixie's, the Files tab). */
export function Citation({ title, page, onOpen, more }: { title: string; page: number | null; onOpen?: () => void; more?: ReactNode }) {
  // "Vaillant ecoTEC plus · user manual" → "Vaillant ecoTEC plus manual".
  const [name, rest] = title.split(" · ");
  const what = rest && /manual/i.test(rest) && !/manual/i.test(name!) ? `${name} manual` : title;
  const label = `${what}${page ? `, p. ${page}` : ""}`;
  return (
    <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground" data-citation="">
      <BookOpenIcon aria-hidden="true" style={ICON_16} />
      <span>
        From the{" "}
        {onOpen ? (
          <button type="button" className={cn(LINK_TEXT, FOCUS_RING)} onClick={onOpen}>
            {label}
          </button>
        ) : (
          label
        )}
        {more}
      </span>
      <span className="flex-1" />
      <TeamOnlyMark />
    </span>
  );
}

/** A file, opened over the page: a PDF in the browser's own viewer (at its page), an image, a text. Escape closes it. */
export function FileViewer({ file, page, onClose }: { file: { id: string; title: string; mediaType: string }; page?: number | null; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  const url = fileUrl(file.id, page);
  // Over the whole page, wherever it is opened from (a panel's transform would hold a fixed box inside it).
  return createPortal(
    <div className="fixed inset-0 z-30 grid place-items-center bg-foreground/30 p-4" onClick={onClose}>
      <div role="dialog" aria-label={file.title} className="flex h-[min(90vh,960px)] w-[min(100%,880px)] flex-col overflow-hidden rounded-3xl bg-background shadow-lg" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-border px-6 py-4">
          <b className="min-w-0 flex-1 truncate text-lg font-semibold">
            {file.title}
            {page ? <span className="font-normal text-muted-foreground"> · page {page}</span> : null}
          </b>
          <TeamOnlyMark />
          <a href={url} target="_blank" rel="noreferrer" className="shrink-0 text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">
            Open in a new tab
          </a>
          <Btn size="sm" icon aria-label="Close" onClick={onClose}>
            <CloseIcon aria-hidden="true" style={ICON_16} />
          </Btn>
        </div>
        {file.mediaType.startsWith("image/") ? (
          <div className="grid flex-1 place-items-center overflow-auto bg-muted p-4">
            <img src={url} alt={file.title} className="max-h-full max-w-full" />
          </div>
        ) : (
          <iframe key={url} src={url} title={file.title} className="w-full flex-1 border-0 bg-muted" />
        )}
      </div>
    </div>,
    document.body,
  );
}
