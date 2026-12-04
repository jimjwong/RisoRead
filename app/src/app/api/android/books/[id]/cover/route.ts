import { androidReader, androidResponse, uuidPattern } from "@/lib/supabase/android";
import { bookUrl, coverPath } from "@/lib/storage/books";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuidPattern.test(id)) return androidResponse({ error: "Book not found." }, 404);
  try {
    const supabase = await androidReader(request);
    if (!supabase) return androidResponse({ error: "Sign in to RisoRead." }, 401);
    const { data: book, error } = await supabase.from("books")
      .select("org_id, sha256, cover_path").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!book) return androidResponse({ error: "Book not found." }, 404);
    const ext = book.cover_path?.split(".").at(-1)?.toLowerCase();
    if (!ext || !["png", "jpg", "jpeg", "webp", "gif", "bmp"].includes(ext)
        || !/^[0-9a-f]{64}$/.test(book.sha256)
        || book.cover_path !== coverPath({ orgId: book.org_id, sha256: book.sha256, extension: ext })) {
      return androidResponse({ url: null });
    }
    const url = await bookUrl(book.cover_path, 300, supabase);
    return androidResponse({ url });
  } catch {
    return androidResponse({ error: "Could not load this cover." }, 503);
  }
}
