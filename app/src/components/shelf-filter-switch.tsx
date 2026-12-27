"use client";

import { useState, type MouseEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";

type Dimension = "folders" | "tags";

/**
 * Switching dimensions is presentation-only until a filter must be cleared.
 * React immediately swaps the rails; the URL is then updated without asking
 * the server to rebuild the unchanged shelf. If an active filter is being
 * left, App Router navigation refreshes the actual books in the background.
 */
export function ShelfFilterSwitch({
  initialBy,
  foldersHref,
  tagsHref,
  hasActiveFolder,
  hasActiveTag,
  folderRail,
  tagRail,
  folderActions,
  commonActions,
}: {
  initialBy: Dimension;
  foldersHref: string;
  tagsHref: string;
  hasActiveFolder: boolean;
  hasActiveTag: boolean;
  folderRail: ReactNode;
  tagRail: ReactNode;
  folderActions?: ReactNode;
  commonActions?: ReactNode;
}) {
  const router = useRouter();
  const [selection, setSelection] = useState({ from: initialBy, to: initialBy });
  // Once navigation supplies a new server value, it supersedes the optimistic
  // choice without an effect or an extra render.
  const by = selection.from === initialBy ? selection.to : initialBy;

  function select(event: MouseEvent<HTMLAnchorElement>, next: Dimension) {
    event.preventDefault();
    if (next === by) return;

    setSelection({ from: initialBy, to: next });
    const href = next === "tags" ? tagsHref : foldersHref;
    const clearsFilter = next === "tags" ? hasActiveFolder : hasActiveTag;

    if (clearsFilter) router.push(href, { scroll: false });
    else window.history.replaceState(null, "", href);
  }

  return (
    <div className="mb-4" data-filter-rail={by}>
      <div className="mb-2 inline-flex rounded-md border p-0.5 text-xs">
        {(["folders", "tags"] as const).map((option) => (
          <a
            key={option}
            href={option === "tags" ? tagsHref : foldersHref}
            onClick={(event) => select(event, option)}
            aria-current={by === option ? "true" : undefined}
            className={`rounded px-2.5 py-1 capitalize ${
              by === option
                ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                : "text-[var(--fg-muted)] hover:text-[var(--fg)]"
            }`}
          >
            {option}
          </a>
        ))}
      </div>

      {by === "tags" ? tagRail : folderRail}

      <div className="mt-2 flex flex-wrap items-start gap-x-5 gap-y-2">
        {by === "folders" && folderActions}
        {commonActions}
      </div>
    </div>
  );
}
