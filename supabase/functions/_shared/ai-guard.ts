import { createClient } from "npm:@supabase/supabase-js@2";
import { overrideOn } from "./enforcement.ts";

/** Request quotas are enabled by default for these four audited endpoints only. */
const QUOTA_FEATURES = new Set(["ask-yaj", "yaj-image", "yaj-jobs-ai", "yaj-document"]);
/** Server-side rollout override: unset enables all audited features; an explicit list enables only those named. "off" disables quotas for emergency rollback. */
export const QUOTA_ENV = "AI_QUOTA_ENFORCE_FEATURES";

export function quotaEnforced(feature: string, raw: string | undefined = Deno.env.get(QUOTA_ENV)): boolean {
  if (!QUOTA_FEATURES.has(feature)) return false;
  if (raw === undefined) return true;
  return raw.split(",").some((part) => part.trim() === feature);
}

function deny(status: number, body: Record<string, unknown>, cors: Record<string, string>, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, ...extra, "Content-Type": "application/json" },
  });
}

/**
 * Reserves one request for a verified user before any upstream AI call. The database decides tier and limit and
 * records the request itself, so nothing else may log it. Returns null when admitted, a Response otherwise.
 * Fails closed: any missing configuration or database error refuses the request.
 */
export async function reserveQuota(
  userId: string,
  feature: string,
  cors: Record<string, string>,
  opts: { url?: string; serviceKey?: string; fetch?: typeof fetch } = {},
): Promise<Response | null> {
  const unavailable = () => deny(503, { error: "AI is temporarily unavailable. Please try again shortly.", code: "quota_unavailable" }, cors, { "Retry-After": "30" });
  try {
    const url = opts.url ?? Deno.env.get("SUPABASE_URL");
    const key = opts.serviceKey ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !key) return unavailable();
    const client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: opts.fetch ? { fetch: opts.fetch } : undefined,
    });
    const { data, error } = await client.rpc("reserve_ai_quota", { p_user_id: userId, p_feature: feature });
    if (error || !data || typeof data.allowed !== "boolean") {
      console.error("quota reservation failed", error?.message ?? "unexpected response");
      return unavailable();
    }
    if (data.allowed) return null;
    const resetMs = Date.parse(String(data.resets_at));
    const retry = Number.isFinite(resetMs) ? Math.max(1, Math.ceil((resetMs - Date.now()) / 1000)) : 3600;
    return deny(429, {
      error: "You have reached your AI request limit for this period.",
      code: "quota_exhausted",
      feature,
      unit: "requests",
      window: data.window,
      limit: data.limit,
      used: data.used,
      resets_at: data.resets_at,
    }, cors, { "Retry-After": String(retry) });
  } catch (e) {
    console.error("quota reservation failed", e);
    return unavailable();
  }
}

/**
 * Audited endpoints require verified sign-in and atomic quota reservation by default.
 * Other endpoints and explicit rollback mode remain log-only.
 */
export async function requireAiUser(
  req: Request,
  feature: string,
  corsHeaders: Record<string, string>,
): Promise<Response | { userId: string | null }> {
  let enforce = quotaEnforced(feature);
  let userId: string | null = null;
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const auth = req.headers.get("Authorization") ?? "";
    if (auth.startsWith("Bearer ")) {
      const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
      const userClient = createClient(url, anon, { global: { headers: { Authorization: auth } } });
      const { data } = await userClient.auth.getClaims(auth.slice(7));
      if (data?.claims?.role === "authenticated") userId = (data.claims.sub as string) ?? null;
    }
    // A per-account test override applies the limit to that account only; the reservation then writes the usage row.
    if (!enforce && QUOTA_FEATURES.has(feature) && await overrideOn(userId, "ai_requests")) enforce = true;
    if (!enforce) {
      const svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      if (svc && userId) {
        await createClient(url, svc).from("ai_usage_events").insert({ user_id: userId, feature });
      }
    }
  } catch (e) {
    console.error(enforce ? "sign-in check failed" : "usage log failed", e);
  }
  if (!enforce) return { userId };
  if (!userId) return deny(401, { error: "Please sign in to use this feature.", code: "sign_in_required" }, corsHeaders);
  const refused = await reserveQuota(userId, feature, corsHeaders);
  return refused ?? { userId };
}

/**
 * A second allowance on a request that already passed requireAiUser, for a feature decided from the request itself
 * (a document sent to ask-yaj). The document quota is enforced by default.
 */
export async function requireAiFeature(
  userId: string | null,
  feature: string,
  corsHeaders: Record<string, string>,
): Promise<Response | null> {
  if (!quotaEnforced(feature) && !(QUOTA_FEATURES.has(feature) && await overrideOn(userId, "ai_requests"))) {
    try {
      const url = Deno.env.get("SUPABASE_URL");
      const svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      if (url && svc && userId) await createClient(url, svc).from("ai_usage_events").insert({ user_id: userId, feature });
    } catch (e) {
      console.error("usage log failed", e);
    }
    return null;
  }
  if (!userId) return deny(401, { error: "Please sign in to use this feature.", code: "sign_in_required" }, corsHeaders);
  return reserveQuota(userId, feature, corsHeaders);
}

/** Verified account id behind a request, or null; never throws and never refuses. */
export async function peekUserId(req: Request): Promise<string | null> {
  try {
    const auth = req.headers.get("Authorization") ?? "";
    if (!auth.startsWith("Bearer ")) return null;
    const client = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data } = await client.auth.getClaims(auth.slice(7));
    return data?.claims?.role === "authenticated" && typeof data.claims.sub === "string" ? data.claims.sub : null;
  } catch {
    return null;
  }
}
