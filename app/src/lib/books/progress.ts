import { readingPercent } from "./reading-percent";
import type { SupabaseClient } from "@supabase/supabase-js";
import { mergeReadingState } from "./android-reading-state";
import { exchangeReaderState, readingStamp } from "./shared-reading-state";

export async function recordProgress(
  supabase: SupabaseClient,
  userId: string,
  bookId: string,
  rawLocation: number,
  textOffset = -1,
  position = 0,
  observedAt = Date.now(),
  context = "",
): Promise<{ at: number; percent: number; finished: boolean } | null> {
  const { data: book, error } = await supabase.from("books").select("location_count, format").eq("id", bookId).maybeSingle();
  if (error) throw error;
  if (!book) return null;

  const total = book.location_count ?? 0;
  const at = Math.max(0, Math.min(Number.isFinite(rawLocation) ? Math.trunc(rawLocation) : 0, Math.max(0, total - 1)));
  const percent = readingPercent(book.format, at, total, position);
  const progress = { stamp: readingStamp(Math.min(Date.now(), Math.max(0, Math.trunc(observedAt)))), section: at, position, textOffset, ...(context && { context }) };
  await exchangeReaderState(supabase, userId, bookId, current => mergeReadingState(current, { progress, marks: {} }));
  return { at, percent, finished: percent >= 100 };
}
