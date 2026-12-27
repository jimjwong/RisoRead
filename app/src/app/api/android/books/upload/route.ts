import { assertNotSuspended, assertStorage, assertWithin, entitlementFor, LimitReached } from "@/lib/billing/entitlements";
import { ingestBook } from "@/lib/books/ingest";
import { MAX_BOOK_BYTES } from "@/lib/books/limits";
import { hashBytes } from "@/lib/storage/books";
import { androidAccount, androidResponse } from "@/lib/supabase/android";

export const runtime = "nodejs";

function decodeHeader(request: Request, name: string, limit: number): string {
  const value = request.headers.get(name) ?? "";
  return decodeURIComponent(value).replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, limit);
}

async function readBook(body: ReadableStream<Uint8Array>, size: number): Promise<Uint8Array | null> {
  const bytes = new Uint8Array(size);
  const reader = body.getReader();
  let offset = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return offset === size ? bytes : null;
      if (value.length > size - offset) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, offset);
      offset += value.length;
    }
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  try {
    const account = await androidAccount(request);
    if (!account) return androidResponse({ error: "Sign in to RisoRead." }, 401);
    const { supabase, user } = account;
    const length = request.headers.get("content-length");
    const size = Number(length);
    if (!length || !/^\d+$/.test(length) || size < 1 || !request.body) {
      return androidResponse({ error: "A book file is required." }, 400);
    }
    if (size > MAX_BOOK_BYTES) return androidResponse({ error: "Cloud books must be 100 MB or smaller." }, 413);
    const hash = request.headers.get("x-risoread-sha256");
    if (!hash || !/^[0-9a-f]{64}$/.test(hash)) {
      return androidResponse({ error: "The book checksum is missing or invalid." }, 400);
    }
    let filename: string;
    let title: string;
    let initialTags: string[] = [];
    try {
      filename = decodeHeader(request, "x-risoread-filename", 255);
      title = decodeHeader(request, "x-risoread-title", 300);
      const tags = request.headers.get("x-risoread-tags");
      if (tags) {
        const parsed: unknown = JSON.parse(decodeURIComponent(tags));
        if (!Array.isArray(parsed) || parsed.length > 12 || !parsed.every(tag => typeof tag === "string"
          && tag.length >= 2 && tag.length <= 40 && !/[,\u0000-\u001f\u007f]/u.test(tag))) {
          return androidResponse({ error: "Use up to 12 tags, between 2 and 40 characters each." }, 400);
        }
        initialTags = [...new Set(parsed.map((tag: string) => tag.trim().replace(/\s+/g, " ").toLowerCase()))];
      }
    } catch {
      return androidResponse({ error: "The book name could not be read." }, 400);
    }
    const { data: membership, error: membershipError } = await supabase.from("memberships")
      .select("org_id").eq("user_id", user.id).order("created_at").order("org_id").limit(1).maybeSingle();
    if (membershipError) throw membershipError;
    if (!membership) return androidResponse({ error: "This account has no RisoRead library for uploads." }, 403);

    const orgId = membership.org_id as string;
    const { data: existing, error: lookupError } = await supabase.from("books")
      .select("id").eq("org_id", orgId).eq("sha256", hash).maybeSingle();
    if (lookupError) throw lookupError;

    if (!existing) {
      const entitlement = await entitlementFor(orgId, supabase);
      assertNotSuspended(entitlement);
      assertWithin(entitlement, "books");
      assertStorage(entitlement, size);
    }
    const bytes = await readBook(request.body, size);
    if (!bytes || hashBytes(bytes) !== hash) {
      return androidResponse({ error: "The file changed after import. Add it again to sync the new copy." }, 422);
    }
    if (existing) return androidResponse({ status: "duplicate", bookId: existing.id });
    const result = await ingestBook({
      supabase, orgId, userId: user.id, filename: filename || "book", bytes, titleOverride: title,
      suggestTags: false, initialTags,
    });
    if (result.status === "failed") {
      return androidResponse({ error: "RisoRead could not add this file to the cloud library." }, 422);
    }
    return androidResponse({ status: result.status, bookId: result.bookId }, result.status === "added" ? 201 : 200);
  } catch (error) {
    if (error instanceof LimitReached) return androidResponse({ error: error.message }, 402);
    return androidResponse({ error: "Cloud upload is temporarily unavailable. Try again." }, 503);
  }
}
