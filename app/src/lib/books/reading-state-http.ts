import { androidAccount, androidResponse, uuidPattern } from "@/lib/supabase/android";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { mergeReadingState, readReadingState } from "@/lib/books/android-reading-state";
import { exchangeReaderState, ReadingStateError } from "@/lib/books/shared-reading-state";

const maxBytes = 850_000;
const shaPattern = /^[0-9a-f]{64}$/;

async function decode(request: Request) {
  const reader = request.body?.pipeThrough(new TextDecoderStream("utf-8", { fatal: true })).getReader();
  if (!reader) return null;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      text += value;
      if (text.length > maxBytes) {
        await reader.cancel();
        return null;
      }
    }
    return Buffer.byteLength(text) <= maxBytes ? readReadingState(JSON.parse(text)) : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export async function handleReadingState(request: Request, id: string, web = false) {
  if (!uuidPattern.test(id) && (web || !shaPattern.test(id))) return androidResponse({ error: "Book not found." }, 404);
  try {
    const supabase = web ? await getSupabaseServerClient() : null;
    const account = supabase ? { supabase, user: (await supabase.auth.getUser()).data.user }
      : await androidAccount(request);
    const expected = web ? request.headers.get("X-RisoRead-User") : null;
    if (!account?.user || (expected && expected !== account.user.id)) return androidResponse({ error: "Sign in to RisoRead." }, 401);
    let lookup = account.supabase.from("books").select("id");
    lookup = uuidPattern.test(id) ? lookup.eq("id", id) : lookup.eq("sha256", id);
    const { data: book, error } = await lookup.order("created_at").order("id").limit(1).maybeSingle();
    if (error) throw error;
    if (!book) return androidResponse({ error: "Book not found." }, 404);

    const incoming = request.method === "POST" ? await decode(request) : null;
    if (request.method === "POST" && !incoming) return androidResponse({ error: "Invalid reading state." }, 400);
    const state = await exchangeReaderState(account.supabase, account.user.id, book.id,
      incoming ? current => mergeReadingState(current, incoming) : undefined);
    return androidResponse(state);
  } catch (failure) {
    return failure instanceof ReadingStateError ? androidResponse({ error: failure.message }, failure.status)
      : androidResponse({ error: "Reading sync is temporarily unavailable." }, 503);
  }
}
