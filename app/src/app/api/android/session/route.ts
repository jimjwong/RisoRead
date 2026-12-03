import { z } from "zod";
import { androidResponse, androidSupabase, bearer } from "@/lib/supabase/android";

export const runtime = "nodejs";

const credentials = z.union([
  z.object({ email: z.email().max(254), password: z.string().min(1).max(1024) }),
  z.object({ refresh_token: z.string().min(1).max(4096) }),
]);

export async function POST(request: Request) {
  const parsed = credentials.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return androidResponse({ error: "Enter a valid email and password." }, 400);

  const supabase = androidSupabase();
  const input = parsed.data;
  const { data, error } = "refresh_token" in input
    ? await supabase.auth.refreshSession(input)
    : await supabase.auth.signInWithPassword(input);

  if (error || !data.session || !data.user) {
    if (error?.status === 429) return androidResponse({ error: "Too many attempts. Try again shortly." }, 429);
    if (error && (!error.status || error.status >= 500))
      return androidResponse({ error: "RisoRead sign-in is temporarily unavailable." }, 503);
    if (error?.code === "email_not_confirmed")
      return androidResponse({ error: "Confirm your RisoRead email and try again." }, 401);
    return androidResponse({ error: "refresh_token" in input ? "Sign in to RisoRead again." : "Check your email and password." }, 401);
  }

  return androidResponse({
    id: data.user.id,
    email: data.user.email,
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
  });
}

export async function DELETE(request: Request) {
  const token = bearer(request);
  if (token) await androidSupabase().auth.admin.signOut(token, "local");
  return androidResponse({ signed_out: true });
}
