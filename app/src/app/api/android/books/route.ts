import { androidReader, androidResponse, uuidPattern } from "@/lib/supabase/android";

export const runtime = "nodejs";
const pageSize = 100;

export async function GET(request: Request) {
  const after = new URL(request.url).searchParams.get("after");
  if (after && !uuidPattern.test(after)) return androidResponse({ error: "Invalid shelf cursor." }, 400);

  try {
    const supabase = await androidReader(request);
    if (!supabase) return androidResponse({ error: "Sign in to RisoRead." }, 401);

    let query = supabase.from("books").select("id, title, authors, format, size_bytes, tags, folder_id, sha256")
      .order("id").limit(pageSize + 1);
    if (after) query = query.gt("id", after);
    const { data, error } = await query;
    if (error) throw error;

    const books = data.slice(0, pageSize);
    return androidResponse({ books, next: data.length > pageSize ? books.at(-1)?.id : null });
  } catch {
    return androidResponse({ error: "Could not load the RisoRead shelf." }, 503);
  }
}
