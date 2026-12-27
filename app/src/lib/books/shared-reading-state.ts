import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { mergeReadingState, readReadingState, type ReadingState } from "./android-reading-state";

export class ReadingStateError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export function readingStamp(time = Date.now(), id = randomUUID()) {
  return `${String(Math.max(0, time)).padStart(13, "0")}:${id}`;
}

export async function legacyReadingState(supabase: SupabaseClient, userId: string, bookId: string): Promise<ReadingState> {
  const [position, bookmarks] = await Promise.all([
    supabase.from("reading_progress").select("location, updated_at").eq("book_id", bookId).eq("user_id", userId).maybeSingle(),
    supabase.from("bookmarks").select("id, location, label, note, created_at").eq("book_id", bookId).eq("user_id", userId),
  ]);
  if (position.error) throw position.error;
  if (bookmarks.error) throw bookmarks.error;
  const progress = position.data;
  return {
    progress: progress ? {
      section: progress.location, position: 0, textOffset: -1,
      stamp: readingStamp(Date.parse(progress.updated_at) || 0, "00000000-0000-0000-0000-000000000000"),
    } : null,
    marks: Object.fromEntries(bookmarks.data.map(row => [row.id, {
      stamp: readingStamp(Date.parse(row.created_at) || 0, row.id),
      mark: { section: row.location, position: 0, quote: row.label ?? "", note: row.note ?? "",
        anchor: "", tool: "BOOKMARK", points: [] },
    }])),
  };
}

export async function exchangeReaderState(
  supabase: SupabaseClient,
  userId: string,
  bookId: string,
  update?: (current: ReadingState) => ReadingState,
): Promise<ReadingState> {
  const legacy = await legacyReadingState(supabase, userId, bookId);
  const row = () => supabase.from("android_reading_state");
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, error } = await row().select("revision, state").eq("user_id", userId)
      .eq("book_id", bookId).maybeSingle();
    if (error) throw error;
    const stored = readReadingState(data?.state);
    // Existing web data stays available until touched. A shared update or tombstone
    // for a bookmark takes precedence over a legacy row with the same id.
    const current = stored ? mergeReadingState(legacy, stored) : legacy;
    if (!update) return current;
    const next = update(current);
    if (next === current) return current;
    if (Buffer.byteLength(JSON.stringify(next)) > 850_000)
      throw new ReadingStateError("This book's annotations exceed the sync size limit.", 413);

    if (!data) {
      const { error: insert } = await row().insert({ user_id: userId, book_id: bookId, state: next });
      if (!insert) return next;
      if (insert.code !== "23505") throw insert;
    } else {
      const { data: saved, error: write } = await row().update({ state: next, revision: randomUUID() })
        .eq("user_id", userId).eq("book_id", bookId).eq("revision", data.revision).select("revision").maybeSingle();
      if (write) throw write;
      if (saved) return next;
    }
  }
  throw new ReadingStateError("Reading state changed on another device. Try again.", 409);
}
