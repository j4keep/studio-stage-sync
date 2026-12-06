import { createClient } from "npm:@supabase/supabase-js@2";

/**
 * Staged storage allowance. The database derives plan and limit and keeps the per-object ledger; these helpers only
 * report bytes. Enforcement is off unless the server-side secret STORAGE_ALLOWANCE_ENFORCE is exactly "true".
 * While off, every call is best effort and never blocks an upload or delete.
 */
export const ALLOWANCE_ENV = "STORAGE_ALLOWANCE_ENFORCE";
export const MAX_SINGLE_PUT_BYTES = 5_000_000_000;

export function allowanceEnforced(raw: string | undefined = Deno.env.get(ALLOWANCE_ENV)): boolean {
  return raw === "true";
}

function service() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("storage allowance: backend credentials missing");
  return createClient(url, key);
}

function withTimeout<T>(work: PromiseLike<T>, ms = 5000): Promise<T> {
  return Promise.race([
    Promise.resolve(work),
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error("storage allowance: timed out")), ms)),
  ]);
}

/** True when the storage limit applies to this account: the secret, the database switch, or a per-account test override. */
export async function storageEnforcedFor(userId: string): Promise<boolean> {
  if (allowanceEnforced()) return true;
  try {
    const { data, error } = await withTimeout(service().rpc("yaj_feature_enforced", { p_feature: "storage_bytes", p_user: userId }));
    return !error && data === true;
  } catch {
    return false;
  }
}

/** Size R2 reports for an object, or null when the response does not state one. A missing header is never read as 0. */
export function storedSize(head: Response): number | null {
  const raw = head.headers.get("content-length");
  if (raw === null || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

export type Reservation = { refused: null } | { refused: "exceeded" | "unavailable"; detail?: Record<string, unknown> };

/** Reserves bytes for one object before it is written. Only refuses when enforcement is on. */
export async function reserveStorage(
  userId: string, key: string, bytes: number, opts: { signed?: boolean; enforce?: boolean } = {},
): Promise<Reservation> {
  const enforce = opts.enforce ?? allowanceEnforced();
  try {
    // p_signed marks a reservation behind a signed upload link: its size stays held until the link can no longer be used.
    const { data, error } = await withTimeout(service().rpc("reserve_storage_bytes", {
      p_user_id: userId, p_key: key, p_bytes: bytes, p_enforce: enforce, p_signed: opts.signed === true,
    }));
    if (error) throw error;
    // The database also enforces for its own switch and for per-account test overrides, and says so in "enforced".
    if (data?.allowed !== true && (enforce || data?.enforced === true || data?.reason === "key_recorded_for_another_account")) return { refused: "exceeded", detail: data ?? {} };
    return { refused: null };
  } catch (e) {
    console.error("storage reservation failed", e);
    return enforce ? { refused: "unavailable" } : { refused: null };
  }
}

/** Records the size the storage service reports for a written object. */
export async function confirmStorage(userId: string, key: string, actualBytes: number): Promise<void> {
  try {
    const { error } = await withTimeout(service().rpc("confirm_storage_object", {
      p_user_id: userId, p_key: key, p_actual_bytes: actualBytes,
    }));
    if (error) throw error;
  } catch (e) {
    console.error("storage confirmation failed", e);
  }
}

/** Drops the record for a key that is proven absent. The database keeps the hold while an upload link for it is still usable. */
export async function releaseStorage(key: string): Promise<void> {
  try {
    const { error } = await withTimeout(service().rpc("release_storage_object", { p_key: key }));
    if (error) throw error;
  } catch (e) {
    console.error("storage release failed", e);
  }
}

export function allowanceResponse(r: Exclude<Reservation, { refused: null }>, cors: Record<string, string>): Response {
  const exceeded = r.refused === "exceeded";
  return new Response(JSON.stringify({
    success: false,
    code: exceeded ? "storage_allowance_exceeded" : "storage_allowance_unavailable",
    error: exceeded ? "Your storage is full. Delete files you no longer need to free up space, then try again." : "Storage space could not be checked. Try again.",
    ...(exceeded ? r.detail : {}),
  }), { status: exceeded ? 413 : 503, headers: { ...cors, "Content-Type": "application/json" } });
}
