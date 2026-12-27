import { getSupabaseServerClient } from "@/lib/supabase/server";
import { entitlementFor } from "@/lib/billing/entitlements";
import type { Entitlement } from "@/lib/billing/limits";
import { readingPercent } from "@/lib/books/reading-percent";
import { readReadingState } from "@/lib/books/android-reading-state";

/**
 * What this account has actually been reading.
 *
 * Two different subjects, kept apart on purpose. A lab shares its shelf, so
 * those numbers describe the lab. Reading position and bookmarks are per
 * person and are nobody else's business, so those describe you. Merging them
 * would produce a page that says "you have 340 books" to somebody who added
 * four of them.
 *
 * Every query runs through the caller's own session, so row-level security
 * scopes all of it without this file having to remember to. The same rows back
 * RisoDesk's own usage page — one shelf, counted once, however you reached it.
 */

export type Usage = {
  lab: {
    name: string;
    since: string | null;
    members: number;
    books: number;
    folders: number;
    /** Books nobody has opened yet, which is the number worth acting on. */
    untouched: number;
  };
  you: {
    booksStarted: number;
    booksFinished: number;
    bookmarks: number;
    reading: { id: string; title: string; percent: number }[];
  };
  storage: {
    books: number;
    limit: number;
  };
  entitlement: Entitlement;
};

export async function usageFor(orgId: string, userId: string): Promise<Usage> {
  const supabase = await getSupabaseServerClient();

  const count = (table: string) =>
    supabase.from(table).select("id", { count: "exact", head: true }).eq("org_id", orgId);

  const [org, members, books, folders, sizes, progress, bookmarks, sharedState, entitlement] =
    await Promise.all([
      supabase.from("orgs").select("name, created_at").eq("id", orgId).maybeSingle(),
      count("memberships"),
      count("books"),
      count("book_folders"),
      supabase.from("books").select("size_bytes").eq("org_id", orgId),
      supabase.from("reading_progress").select("book_id, percent, updated_at, books!inner(title)")
        .eq("org_id", orgId).eq("user_id", userId),
      supabase.from("bookmarks").select("id").eq("org_id", orgId).eq("user_id", userId),
      supabase.from("android_reading_state").select("book_id, state, books!inner(title, location_count, format, org_id)")
        .eq("books.org_id", orgId).eq("user_id", userId),
      entitlementFor(orgId),
    ]);

  const bookBytes = (sizes.data ?? []).reduce(
    (sum: number, b: { size_bytes: number | null }) => sum + (b.size_bytes ?? 0),
    0,
  );

  if (sharedState.error) throw sharedState.error;
  type Book = { title: string; format?: string; location_count?: number | null };
  const bookOf = (value: Book | Book[] | null) => Array.isArray(value) ? value[0] : value;
  const positions = new Map((progress.data ?? []).map(row => [row.book_id, {
    id: row.book_id, title: bookOf(row.books)?.title ?? "A book", percent: row.percent ?? 0,
    time: Date.parse(row.updated_at),
  }]));
  const savedBookmarks = new Set((bookmarks.data ?? []).map(row => row.id));
  for (const row of sharedState.data ?? []) {
    const state = readReadingState(row.state);
    if (!state) continue;
    const book = bookOf(row.books);
    const latest = state.progress;
    const time = latest ? Number(latest.stamp.slice(0, 13)) : 0;
    if (latest && time >= (positions.get(row.book_id)?.time ?? 0)) {
      const total = book?.location_count ?? 0;
      positions.set(row.book_id, {
        id: row.book_id, title: book?.title ?? "A book", time,
        percent: readingPercent(book?.format ?? "epub", latest.section, total, latest.position),
      });
    }
    for (const [id, { mark }] of Object.entries(state.marks)) {
      if (mark?.tool === "BOOKMARK") savedBookmarks.add(id);
      else if (mark === null) savedBookmarks.delete(id);
    }
  }
  const reads = [...positions.values()];

  const opened = reads.filter((r) => (r.percent ?? 0) > 0).length;

  return {
    lab: {
      name: (org.data?.name as string) ?? "Your shelf",
      since: (org.data?.created_at as string) ?? null,
      members: members.count ?? 0,
      books: books.count ?? 0,
      folders: folders.count ?? 0,
      untouched: Math.max(0, (books.count ?? 0) - opened),
    },
    you: {
      booksStarted: opened,
      booksFinished: reads.filter((r) => (r.percent ?? 0) >= 100).length,
      bookmarks: savedBookmarks.size,
      reading: reads
        .filter((r) => (r.percent ?? 0) > 0 && (r.percent ?? 0) < 100)
        .sort((a, b) => (b.percent ?? 0) - (a.percent ?? 0))
        .slice(0, 5)
        .map(({ id, title, percent }) => ({ id, title, percent })),
    },
    storage: {
      books: bookBytes,
      limit: entitlement.limits.storageBytes,
    },
    entitlement,
  };
}
