import { z } from "zod";
import { androidAccount, androidResponse, uuidPattern } from "@/lib/supabase/android";

const id = z.string().regex(uuidPattern);
const name = z.string().trim().min(1).max(60);
const mutation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name, parent: id.nullable() }),
  z.object({ action: z.literal("rename"), id, name }),
  z.object({ action: z.literal("move"), id, parent: id.nullable() }),
  z.object({ action: z.literal("delete"), id }),
  z.object({ action: z.literal("file"), book: id, folder: id.nullable() }),
]);

export async function GET(request: Request) {
  try {
    const account = await androidAccount(request);
    if (!account) return androidResponse({ error: "Sign in to RisoRead." }, 401);
    const cursor = new URL(request.url).searchParams.get("after");
    if (cursor && !uuidPattern.test(cursor)) return androidResponse({ error: "Invalid folder cursor." }, 400);
    let query = account.supabase.from("book_folders").select("id, name, parent_id, position").order("id").limit(101);
    if (cursor) query = query.gt("id", cursor);
    const { data, error } = await query;
    if (error) throw error;
    const folders = data.slice(0, 100);
    return androidResponse({ folders, next: data.length > 100 ? folders.at(-1)?.id : null });
  } catch {
    return androidResponse({ error: "Could not load your folders." }, 503);
  }
}

export async function POST(request: Request) {
  try {
    const account = await androidAccount(request);
    if (!account) return androidResponse({ error: "Sign in to RisoRead." }, 401);
    const { supabase, user } = account;
    const parsed = mutation.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return androidResponse({ error: "Invalid folder change." }, 400);
    const edit = parsed.data;
    const folder = async (key: string) => {
      const { data, error } = await supabase.from("book_folders").select("id, org_id, parent_id")
        .eq("id", key).maybeSingle();
      if (error) throw error;
      return data;
    };

    if (edit.action === "file") {
      const { data: book, error } = await supabase.from("books").select("org_id").eq("id", edit.book).maybeSingle();
      if (error) throw error;
      if (!book) return androidResponse({ error: "Book not found." }, 404);
      if (edit.folder && (await folder(edit.folder))?.org_id !== book.org_id)
        return androidResponse({ error: "Choose a folder in the book's library." }, 400);
      const saved = await supabase.from("books").update({ folder_id: edit.folder, updated_at: new Date().toISOString() })
        .eq("id", edit.book).select("id").maybeSingle();
      if (saved.error) throw saved.error;
      return saved.data ? androidResponse({ ok: true }) : androidResponse({ error: "Book not found." }, 404);
    }

    const target = edit.action === "create" ? null : await folder(edit.id);
    if (edit.action !== "create" && !target) return androidResponse({ error: "Folder not found." }, 404);
    const parent = "parent" in edit && edit.parent ? await folder(edit.parent) : null;
    if ("parent" in edit && edit.parent && !parent) return androidResponse({ error: "Parent folder not found." }, 404);
    if (parent && target && parent.org_id !== target.org_id)
      return androidResponse({ error: "Choose a parent in the same library." }, 400);

    if (edit.action === "move" || edit.action === "create") {
      let ancestor = parent;
      for (let depth = 1; ancestor; depth++) {
        if (ancestor.id === target?.id) return androidResponse({ error: "Choose a folder outside this branch." }, 400);
        if (depth >= 4) return androidResponse({ error: "Folders can be nested up to four levels." }, 400);
        ancestor = ancestor.parent_id ? await folder(ancestor.parent_id) : null;
      }
    }

    if (edit.action === "create") {
      let orgId = parent?.org_id;
      if (!orgId) {
        const { data, error } = await supabase.from("memberships").select("org_id")
          .eq("user_id", user.id).order("created_at").limit(1).maybeSingle();
        if (error) throw error;
        orgId = data?.org_id;
      }
      if (!orgId) return androidResponse({ error: "No library found for this account." }, 404);
      const { error } = await supabase.from("book_folders").insert({
        org_id: orgId, name: edit.name, parent_id: edit.parent, created_by: user.id,
      });
      if (error) throw error;
    } else if (edit.action === "delete") {
      const { error: promote } = await supabase.from("book_folders").update({ parent_id: target!.parent_id })
        .eq("parent_id", edit.id).eq("org_id", target!.org_id);
      if (promote) throw promote;
      const { error } = await supabase.from("book_folders").delete().eq("id", edit.id);
      if (error) throw error;
    } else {
      const { error } = await supabase.from("book_folders").update(
        edit.action === "rename" ? { name: edit.name } : { parent_id: edit.parent },
      ).eq("id", edit.id);
      if (error) throw error;
    }
    return androidResponse({ ok: true });
  } catch (failure) {
    if (typeof failure === "object" && failure && "code" in failure && failure.code === "23505")
      return androidResponse({ error: "A folder already has that name here." }, 409);
    return androidResponse({ error: "Could not save the folder change." }, 503);
  }
}
