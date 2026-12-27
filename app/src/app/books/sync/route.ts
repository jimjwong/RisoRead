import { getSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  const supabase = await getSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || request.headers.get("X-RisoRead-User") !== user.id) {
    return new Response(null, { status: 401, headers });
  }
  const { error } = await supabase.from("books").select("id").limit(1);
  return new Response(null, { status: error ? 503 : 204, headers });
}
