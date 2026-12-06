/**
 * True only when the request carries a service-level credential for this backend.
 * The backend can hold its service credential in more than one format, so a plain string comparison
 * can refuse a genuine trusted caller. A presented token that differs from the local one is therefore
 * proven by using it on an admin-only endpoint; anything short, anonymous or signed-in fails there.
 * The token is never logged or returned.
 */
export async function isServiceCaller(req: Request): Promise<boolean> {
  const local = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const url = Deno.env.get("SUPABASE_URL");
  const header = req.headers.get("Authorization") ?? "";
  if (!local || !url || !header.startsWith("Bearer ")) return false;
  const token = header.slice(7);
  if (token === local) return true;
  if (token.length < 40 || token.length > 2048 || /\s/.test(token)) return false;
  try {
    const res = await fetch(`${url}/auth/v1/admin/users?page=1&per_page=1`, {
      headers: { apikey: token, Authorization: `Bearer ${token}` },
    });
    await res.body?.cancel();
    return res.status === 200;
  } catch {
    return false;
  }
}
