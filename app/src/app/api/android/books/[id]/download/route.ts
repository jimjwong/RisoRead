import { androidReader, androidResponse, uuidPattern } from "@/lib/supabase/android";
import { bookPath, bookUrl } from "@/lib/storage/books";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuidPattern.test(id)) return androidResponse({ error: "Book not found." }, 404);

  try {
    const supabase = await androidReader(request);
    if (!supabase) return androidResponse({ error: "Sign in to RisoRead." }, 401);
    const { data: book, error } = await supabase.from("books")
      .select("org_id, storage_path, sha256, size_bytes, format").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!book) return androidResponse({ error: "Book not found or access has changed." }, 404);

    // R2 signs with server credentials, so also bind the object key to the authorized row.
    const path = bookPath({ orgId: book.org_id, sha256: book.sha256, extension: book.format });
    if (!/^[0-9a-f]{64}$/.test(book.sha256) || path !== book.storage_path) {
      return androidResponse({ error: "Book file not found." }, 404);
    }
    const url = await bookUrl(path, 300, supabase);
    if (!url) return androidResponse({ error: "The book file is temporarily unavailable." }, 503);
    return androidResponse({ url, sha256: book.sha256, size_bytes: book.size_bytes });
  } catch {
    return androidResponse({ error: "Could not prepare the book download." }, 503);
  }
}
