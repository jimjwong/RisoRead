import { createClient } from "@supabase/supabase-js";

export function androidResponse(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
}

export function androidSupabase(token?: string) {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    ...(token && { global: { headers: { Authorization: `Bearer ${token}` } } }),
  });
}

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function bearer(request: Request) {
  return /^Bearer ([^\s]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
}

export async function androidAccount(request: Request) {
  const token = bearer(request);
  if (!token) return null;
  const supabase = androidSupabase(token);
  const { data: { user }, error } = await supabase.auth.getUser(token);
  if (error && (!error.status || error.status >= 500)) throw error;
  return user ? { supabase, user } : null;
}

export async function androidReader(request: Request) {
  return (await androidAccount(request))?.supabase ?? null;
}
