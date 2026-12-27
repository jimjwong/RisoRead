"use client";

import { Maximize2, Minimize2 } from "lucide-react";
import { useRouter } from "next/navigation";

/**
 * Entering browser fullscreen has to happen directly inside a user gesture.
 * A link to the focus route cannot do that after the next page has loaded, so
 * this control requests fullscreen first and then changes the reader URL.
 */
export function ReaderFullscreenToggle({
  focus,
  enterHref,
  leaveHref,
  compact = false,
}: {
  focus: boolean;
  enterHref: string;
  leaveHref: string;
  compact?: boolean;
}) {
  const router = useRouter();

  async function toggle() {
    if (focus) {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
      } catch {
        // Leaving focus mode must still work if the browser owns fullscreen.
      } finally {
        router.push(leaveHref);
      }
      return;
    }

    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen({ navigationUI: "hide" });
      }
    } catch {
      // Unsupported/denied fullscreen still gets the existing distraction-free layout.
    } finally {
      router.push(enterHref);
    }
  }

  const label = focus ? "Leave fullscreen" : "Full screen";

  return (
    <button
      type="button"
      onClick={() => void toggle()}
      aria-label={label}
      title={compact ? label : undefined}
      className={
        compact
          ? "inline-flex min-h-8 min-w-8 items-center justify-center rounded-md text-[var(--fg-muted)] hover:bg-[var(--surface-2)]"
          : "inline-flex min-h-9 items-center gap-1.5 rounded-md border px-2.5 text-xs hover:bg-[var(--surface-2)]"
      }
    >
      {focus ? <Minimize2 size={15} aria-hidden /> : <Maximize2 size={14} aria-hidden />}
      {!compact && <span>{label}</span>}
    </button>
  );
}
