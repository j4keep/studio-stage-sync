import { createClient } from "npm:@supabase/supabase-js@2";

/**
 * Who may write or delete an R2 object. Every mutation endpoint (r2-upload, r2-presign, r2-delete) goes through
 * authorizeR2Mutation; ownership comes from the signed-in account id inside the key, or from the record that owns
 * the path. Paths that match neither are refused rather than guessed.
 */
export type R2Action = "upload" | "presign" | "delete";
export type KeyClass =
  | { kind: "owner"; ownerId: string }
  | { kind: "podcast-episode"; episodeId: string }
  | { kind: "shared-create-only" }
  | { kind: "unknown" };

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const OWNER_PATTERNS = [
  new RegExp(`^(${UUID})/.+$`),
  new RegExp(`^battles/(?:(?:photos|covers|replays)/)?(${UUID})/.+$`),
  new RegExp(`^(?:radio-stations|legal|meet|marketplace|deals-verify|deals)/(${UUID})/.+$`),
];
const PODCAST_EPISODE = new RegExp(`^podcast/(${UUID})/.+$`);
const SHARED_CREATE_ONLY = /^news-covers\/[^/]+$/;
const ADMIN_SOUND_LIBRARY = new RegExp(`^${UUID}/sound-library/.+$`);
export const MAX_KEY_LENGTH = 600;

/** Returns the key unchanged when it names exactly one object, or the reason it is refused. */
export function validateR2Key(raw: unknown): { ok: true; key: string } | { ok: false; error: string } {
  if (typeof raw !== "string" || raw.length === 0) return { ok: false, error: "key is required" };
  if (raw.length > MAX_KEY_LENGTH) return { ok: false, error: "key is too long" };
  if (raw !== raw.trim()) return { ok: false, error: "key must not start or end with spaces" };
  // deno-lint-ignore no-control-regex
  if (/[\u0000-\u001f\u007f\\?#]/.test(raw)) return { ok: false, error: "key contains characters that are not allowed" };
  if (/%(?:2e|2f|5c|00)/i.test(raw)) return { ok: false, error: "key contains encoded path characters" };
  for (const segment of raw.split("/")) {
    if (segment === "" || segment === "." || segment === "..") return { ok: false, error: "key contains an empty or relative path segment" };
  }
  return { ok: true, key: raw };
}

export function classifyR2Key(key: string): KeyClass {
  for (const pattern of OWNER_PATTERNS) {
    const m = pattern.exec(key);
    if (m) return { kind: "owner", ownerId: m[1] };
  }
  const episode = PODCAST_EPISODE.exec(key);
  if (episode) return { kind: "podcast-episode", episodeId: episode[1] };
  if (SHARED_CREATE_ONLY.test(key)) return { kind: "shared-create-only" };
  return { kind: "unknown" };
}

export type Lookups = {
  /** Host account of a podcast episode, or null when the caller cannot see one. */
  episodeHost: (episodeId: string) => Promise<string | null>;
  isAdmin: () => Promise<boolean>;
};
export type Decision = { allow: true; createOnly: boolean } | { allow: false; code: string; error: string };

export async function decideR2Mutation(action: R2Action, key: string, userId: string, lookups: Lookups): Promise<Decision> {
  const cls = classifyR2Key(key);
  if (cls.kind === "owner") {
    if (cls.ownerId === userId) return { allow: true, createOnly: false };
    if (action === "delete" && ADMIN_SOUND_LIBRARY.test(key) && await lookups.isAdmin()) return { allow: true, createOnly: false };
    return { allow: false, code: "not_owner", error: "This file belongs to another account." };
  }
  if (cls.kind === "podcast-episode") {
    const host = await lookups.episodeHost(cls.episodeId);
    if (host && host === userId) return { allow: true, createOnly: false };
    return { allow: false, code: "not_owner", error: "This recording belongs to another account." };
  }
  if (cls.kind === "shared-create-only") {
    if (action === "upload") return { allow: true, createOnly: true };
    return { allow: false, code: "shared_path", error: "Files in this folder cannot be replaced or deleted here." };
  }
  return { allow: false, code: "unrecognized_path", error: "This storage path has no known owner." };
}

function json(status: number, body: Record<string, unknown>, cors: Record<string, string>) {
  return new Response(JSON.stringify({ success: false, ...body }), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

/** Verified signed-in account behind the request, or a 401 response. Anonymous and anon-key callers are refused. */
export async function requireR2User(req: Request, cors: Record<string, string>): Promise<Response | { userId: string; authHeader: string }> {
  const authHeader = req.headers.get("Authorization") ?? "";
  const denied = () => json(401, { error: "Please sign in to manage files.", code: "sign_in_required" }, cors);
  if (!authHeader.startsWith("Bearer ")) return denied();
  try {
    const client = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data, error } = await client.auth.getClaims(authHeader.slice(7));
    const sub = data?.claims?.sub;
    if (error || data?.claims?.role !== "authenticated" || typeof sub !== "string" || !sub) return denied();
    return { userId: sub, authHeader };
  } catch (e) {
    console.error("r2 sign-in check failed", e);
    return denied();
  }
}

/** Key and ownership check for a verified account. Lookups run as that account, so row-level security still applies. */
export async function authorizeR2Key(
  action: R2Action, rawKey: unknown, user: { userId: string; authHeader: string }, cors: Record<string, string>,
): Promise<Response | { key: string; createOnly: boolean }> {
  const valid = validateR2Key(rawKey);
  if (!valid.ok) return json(400, { error: valid.error, code: "invalid_key" }, cors);
  const client = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: user.authHeader } },
  });
  let decision: Decision;
  try {
    decision = await decideR2Mutation(action, valid.key, user.userId, {
      episodeHost: async (id) => {
        const { data, error } = await client().from("podcast_episodes").select("host_user_id").eq("id", id).maybeSingle();
        if (error) throw error;
        return (data?.host_user_id as string | undefined) ?? null;
      },
      isAdmin: async () => {
        const { data, error } = await client().rpc("has_role", { _user_id: user.userId, _role: "admin" });
        if (error) throw error;
        return data === true;
      },
    });
  } catch (e) {
    console.error("r2 ownership lookup failed", e);
    return json(503, { error: "Could not verify who owns this file. Try again.", code: "ownership_unavailable" }, cors);
  }
  if (decision.allow === false) {
    console.warn("r2 mutation refused", action, decision.code);
    return json(403, { error: decision.error, code: decision.code }, cors);
  }
  return { key: valid.key, createOnly: decision.createOnly };
}
