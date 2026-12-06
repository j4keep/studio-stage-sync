import { createClient } from "npm:@supabase/supabase-js@2";

/**
 * Per-account, expiring enforcement override (table membership_enforcement_overrides, service access only).
 * It exists so a limit can be exercised on one temporary test account while the limit is off for every member.
 * Any failure reads as "no override", so it can never switch a limit on by accident.
 */
export type OverrideFeature = "storage_bytes" | "live_hosting" | "ai_requests" | "ai_voice" | "teen_social_limit" | "radio_station_count";

export async function overrideOn(userId: string | null | undefined, feature: OverrideFeature): Promise<boolean> {
  if (!userId) return false;
  try {
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !key) return false;
    const { data, error } = await createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
      .rpc("yaj_enforcement_override", { p_user: userId, p_feature: feature });
    return !error && data === true;
  } catch {
    return false;
  }
}
