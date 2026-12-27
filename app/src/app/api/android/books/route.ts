import { readingPercent } from "@/lib/books/reading-percent";
import { androidReader, androidResponse, uuidPattern } from "@/lib/supabase/android";

export const runtime = "nodejs";
const pageSize = 100;

export async function GET(request: Request) {
  const after = new URL(request.url).searchParams.get("after");
  if (after && !uuidPattern.test(after)) return androidResponse({ error: "Invalid shelf cursor." }, 400);

  try {
    const supabase = await androidReader(request);
    if (!supabase) return androidResponse({ error: "Sign in to RisoRead." }, 401);

    let query = supabase.from("books").select("id, title, authors, format, size_bytes, tags, folder_id, sha256, location_count, reading_progress(percent, updated_at), android_reading_state(progress:state->progress)")
      .order("id").limit(pageSize + 1);
    if (after) query = query.gt("id", after);
    const { data, error } = await query;
    if (error) throw error;

    const books = data.slice(0, pageSize).map(({ android_reading_state, reading_progress, location_count, ...book }) => {
      const shared = android_reading_state?.[0]?.progress as { stamp: string; section: number; position: number } | null;
      const legacy = reading_progress?.[0];
      const percent = shared && (!legacy || Number(shared.stamp.slice(0, 13)) >= Date.parse(legacy.updated_at))
        ? readingPercent(book.format, shared.section, location_count ?? 0, shared.position) : legacy?.percent;
      return { ...book, progress_percent: percent ?? null };
    });
    return androidResponse({ books, next: data.length > pageSize ? books.at(-1)?.id : null });
  } catch {
    return androidResponse({ error: "Could not load the RisoRead shelf." }, 503);
  }
}
