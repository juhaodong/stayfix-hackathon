/**
 * "SF-815 marked done. The group sees it. Undo": the dark line the
 * Board shows for the few seconds a move can still be taken back. Drawn by `toast.custom` on the
 * page, alone in the design harness.
 */
export function UndoToast({ text, onUndo }: { text: string; onUndo: () => void }) {
  return (
    <div role="status" className="flex w-max max-w-full flex-wrap items-center gap-3 rounded-2xl bg-foreground px-4 py-3 text-sm text-background">
      <span>{text}</span>
      <button type="button" onClick={onUndo} className="cursor-pointer rounded-xl border border-current px-3 py-1 opacity-90 outline-none hover:opacity-100 focus-visible:ring-3 focus-visible:ring-ring/50">
        Undo
      </button>
    </div>
  );
}
