"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { syncAll } from "@/lib/offline/progress-sync";
import { syncAnnotationQueue } from "@/lib/offline/annotation-sync";

export function SyncNow({ userId, compact = false }: { userId: string; compact?: boolean }) {
  const router = useRouter();
  const path = usePathname();
  const [working, setWorking] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(""), 6500);
    return () => window.clearTimeout(timer);
  }, [status]);

  async function sync() {
    if (working) return;
    setWorking(true);
    setStatus("");
    try {
      // Check the session and shelf even when this browser has nothing queued.
      const [library, progress, annotations] = await Promise.allSettled([
        fetch("/books/sync", { cache: "no-store", headers: { "X-RisoRead-User": userId } }),
        syncAll(userId),
        syncAnnotationQueue(userId),
      ]);
      if (library.status !== "fulfilled" || !library.value.ok) {
        setStatus("Could not sync. Check your connection and sign-in.");
        return;
      }

      window.dispatchEvent(new Event("risoread:markschange"));
      // The reader treats an explicit page URL as a page turn. Avoid writing
      // that position back over a newer device's progress during a refresh.
      if (!path.startsWith("/books/") || !new URLSearchParams(window.location.search).has("at")) router.refresh();
      setStatus(progress.status !== "fulfilled" || annotations.status !== "fulfilled"
        || progress.value > 0 || annotations.value > 0
        ? "Library refreshed. Some reading changes are still queued." : "Synced just now.");
    } finally { setWorking(false); }
  }

  return (
    <div className="relative shrink-0">
      <button type="button" title="Sync now" aria-label="Sync now" disabled={working} onClick={() => void sync()}
        className="inline-flex min-h-8 items-center gap-1.5 rounded px-1.5 text-xs text-[var(--fg-muted)] hover:text-[var(--fg)] disabled:opacity-60">
        <RefreshCw size={14} aria-hidden className={working ? "motion-safe:animate-spin" : ""} />
        {!compact && (working ? "Syncing…" : "Sync now")}
      </button>
      <span role="status"
        className={`absolute right-0 top-full z-40 mt-1 w-max max-w-56 rounded border bg-[var(--surface)] p-2 text-xs shadow ${status ? "" : "sr-only"}`}>
        {status}
      </span>
    </div>
  );
}
