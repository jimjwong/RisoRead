import { z } from "zod";
import { androidReader, androidResponse, uuidPattern } from "@/lib/supabase/android";

export const runtime = "nodejs";

const label = z.string().max(160).transform((value) => value.trim().replace(/\s+/g, " ").toLowerCase())
  .pipe(z.string().min(2).max(40).regex(/^[^,\u0000-\u001f\u007f]+$/u));
const changes = z.object({ add: z.array(label).max(12), remove: z.array(label).max(12) });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuidPattern.test(id)) return androidResponse({ error: "Book not found." }, 404);
  try {
    const supabase = await androidReader(request);
    if (!supabase) return androidResponse({ error: "Sign in to RisoRead." }, 401);
    const parsed = changes.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return androidResponse({ error: "Use tags between 2 and 40 characters." }, 400);
    const removed = new Set(parsed.data.remove);
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data: book, error } = await supabase.from("books").select("tags, updated_at").eq("id", id).maybeSingle();
      if (error) throw error;
      if (!book) return androidResponse({ error: "Book not found." }, 404);

      const previous: string[] = book.tags ?? [];
      const normalize = (tag: string) => tag.trim().replace(/\s+/g, " ").toLowerCase();
      const tags = [...new Set([...previous.map(normalize).filter((tag) => tag && !removed.has(tag)), ...parsed.data.add])];
      if (tags.length > 12) return androidResponse({ error: "A book can have up to 12 tags." }, 409);
      if (tags.length === previous.length && tags.every((tag, index) => tag === previous[index]))
        return androidResponse({ tags });

      const updated_at = new Date(Math.max(Date.now(), Date.parse(book.updated_at) + 1)).toISOString();
      const { data: result, error: updateError } = await supabase.from("books")
        .update({ tags, updated_at }).eq("id", id)
        .eq("updated_at", book.updated_at).select("tags").maybeSingle();
      if (updateError) throw updateError;
      if (result) return androidResponse({ tags: result.tags });
    }
    return androidResponse({ error: "This book changed. Refresh the library and try again." }, 409);
  } catch {
    return androidResponse({ error: "Could not save the tags. Try again." }, 503);
  }
}
