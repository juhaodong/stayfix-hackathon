import { Toaster } from "@stayfix/ui/core/components/ui/sonner";
import type { CSSProperties } from "react";

/** Below the panels' 64px title rows and the shell's 12px edge, so a toast never covers a header's controls. */
const TOP = 88;
const RIGHT = 24;

/** The console's one Toaster, mounted in the shell: toasts stack in the top-right corner, newest on top. */
export function ShellToaster() {
  return (
    // Out of the shell's row: the toaster's own element would otherwise take a gap after the right panel.
    <div className="absolute size-0">
      <Toaster
        position="top-right"
        offset={{ top: TOP, right: RIGHT }}
        visibleToasts={4}
        expand
        // The kit's colours repeated: a `style` here replaces the kit's own.
        style={
          {
            "--width": "380px",
            "--normal-bg": "var(--popover)",
            "--normal-text": "var(--popover-foreground)",
            "--normal-border": "var(--border)",
            "--border-radius": "var(--radius)",
          } as CSSProperties
        }
        toastOptions={{ duration: 6000, classNames: { toast: "cn-toast !text-base shadow-lg", title: "!text-base", description: "!text-base" } }}
      />
    </div>
  );
}
