import { randomUUID } from "node:crypto";
import { androidAccount, androidResponse, uuidPattern } from "@/lib/supabase/android";
import { mergeReadingState, readReadingState, type ReadingState } from "@/lib/books/android-reading-state";

export const runtime = "nodejs";
const maxBytes = 850_000;
const shaPattern = /^[0-9a-f]{64}$/;
const empty: ReadingState = { progress: null, marks: {} };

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

async function handle(request: Request, id: string) {
  if (!uuidPattern.test(id) && !shaPattern.test(id)) return androidResponse({ error: "Book not found." }, 404);
  try {
    const account = await androidAccount(request);
    if (!account) return androidResponse({ error: "Sign in to RisoRead." }, 401);
    const { supabase, user } = account;
    let lookup = supabase.from("books").select("id");
    lookup = uuidPattern.test(id) ? lookup.eq("id", id) : lookup.eq("sha256", id);
    const { data: book, error: lookupError } = await lookup.order("created_at").order("id").limit(1).maybeSingle();
    if (lookupError) throw lookupError;
    if (!book) return androidResponse({ error: "Book not found." }, 404);

    const incoming = request.method === "POST" ? await decode(request) : null;
    if (request.method === "POST" && !incoming) return androidResponse({ error: "Invalid reading state." }, 400);

    const row = () => supabase.from("android_reading_state");
    for (let attempt = 0; attempt < 5; attempt++) {
      const { data, error } = await row().select("revision, state").eq("user_id", user.id)
        .eq("book_id", book.id).maybeSingle();
      if (error) throw error;
      const current = readReadingState(data?.state) ?? empty;
      if (!incoming) return androidResponse(current);
      const merged = mergeReadingState(current, incoming);
      if (merged === current) return androidResponse(current);
      if (Buffer.byteLength(JSON.stringify(merged)) > maxBytes)
        return androidResponse({ error: "This book's annotations exceed the sync size limit." }, 413);

      if (!data) {
        const { error: insertError } = await row().insert({ user_id: user.id, book_id: book.id, state: merged });
        if (!insertError) return androidResponse(merged);
        if (insertError.code !== "23505") throw insertError;
      } else {
        const { data: updated, error: updateError } = await row().update({
          state: merged, revision: randomUUID(),
        }).eq("user_id", user.id).eq("book_id", book.id).eq("revision", data.revision)
          .select("revision").maybeSingle();
        if (updateError) throw updateError;
        if (updated) return androidResponse(merged);
      }
    }
    return androidResponse({ error: "Reading state changed on another device. Try again." }, 409);
  } catch {
    return androidResponse({ error: "Reading sync is temporarily unavailable." }, 503);
  }
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, (await params).id);
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, (await params).id);
}
