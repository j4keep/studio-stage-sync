import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

/** Code the backend uses when an account has no storage space left (uploads through R2 return it directly). */
export const STORAGE_FULL_CODE = "storage_allowance_exceeded";
export const STORAGE_FULL_TITLE = "Your storage is full";
export const STORAGE_FULL_MESSAGE =
  "Your storage is full. Delete posts, videos or files you no longer need to free up space, then try again.";

type Loose = { message?: unknown; error?: unknown; code?: unknown; statusCode?: unknown; status?: unknown } | null | undefined;
const text = (e: Loose) => [e?.message, e?.error, e?.code].filter((x) => typeof x === "string").join(" ");

/** True when a refusal names the storage limit itself. */
export function isStorageFullError(e: unknown): boolean {
  return typeof e === "string" ? e.includes(STORAGE_FULL_CODE) : text(e as Loose).includes(STORAGE_FULL_CODE);
}

/**
 * A direct upload refused by the database reaches the app only as a wrapped "database error, code: P0001", without
 * the reason. Those, and only those, are worth one question to the backend about the account's space.
 */
export function mayBeWrappedStorageRefusal(e: unknown): boolean {
  const t = text(e as Loose);
  const status = String((e as Loose)?.statusCode ?? (e as Loose)?.status ?? "");
  return /P0001/.test(t) || (status === "500" && /database ?error/i.test(t));
}

/** Decides from the account's own recorded usage whether `bytes` more would not fit. Unknown reads as "not full". */
export function wouldExceedStorage(usage: unknown, bytes: number): boolean {
  const s = (usage as { storage?: { recorded_bytes?: unknown; limit_bytes?: unknown } } | null)?.storage;
  const used = Number(s?.recorded_bytes), limit = Number(s?.limit_bytes);
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return false;
  return used + Math.max(0, bytes) > limit;
}

/** One clear notice, however many uploads were refused at once. No payment link: space is freed by deleting. */
export function notifyStorageFull() {
  toast.error(STORAGE_FULL_TITLE, {
    id: "storage-full",
    description: "Delete posts, videos or files you no longer need to free up space, then try again.",
    duration: 8000,
  });
}

function fullError() {
  return Object.assign(new Error(STORAGE_FULL_MESSAGE), { name: "StorageApiError", status: 413, statusCode: "413", code: STORAGE_FULL_CODE });
}

const sizeOf = (body: unknown) => (body instanceof Blob ? body.size : body instanceof ArrayBuffer ? body.byteLength : ArrayBuffer.isView(body) ? body.byteLength : typeof body === "string" ? body.length : 0);

/**
 * Makes every direct upload in the app report a full storage allowance the same way: the returned error carries the
 * friendly message and one notice is shown. The upload is never retried or sent another way; deleting and replacing
 * a file with a smaller one keep working because the backend allows them for an account over its limit.
 */
export function installStorageQuotaNotice(client: typeof supabase = supabase) {
  const storage = client.storage as unknown as { from: (bucket: string) => Record<string, unknown>; __yajQuota?: boolean };
  if (storage.__yajQuota) return;
  storage.__yajQuota = true;
  const from = storage.from.bind(storage);
  storage.from = (bucket: string) => {
    const api = from(bucket);
    for (const method of ["upload", "update", "uploadToSignedUrl"] as const) {
      const original = api[method] as ((...args: unknown[]) => Promise<{ data: unknown; error: unknown }>) | undefined;
      if (typeof original !== "function") continue;
      api[method] = async (...args: unknown[]) => {
        const result = await original.apply(api, args);
        if (!result?.error) return result;
        let full = isStorageFullError(result.error);
        if (!full && mayBeWrappedStorageRefusal(result.error)) {
          try {
            const { data } = await (client as unknown as { rpc: (fn: string) => Promise<{ data: unknown }> }).rpc("yaj_my_extended_usage");
            const body = method === "uploadToSignedUrl" ? args[2] : args[1];
            full = wouldExceedStorage(data, sizeOf(body));
          } catch { /* keep the original error */ }
        }
        if (!full) return result;
        notifyStorageFull();
        return { data: null, error: fullError() };
      };
    }
    return api;
  };
}

/** Message for an upload answer from the R2 endpoints ({ code, error }). */
export function uploadErrorMessage(body: { code?: unknown; error?: unknown } | null | undefined, fallback: string): string {
  if (body?.code === STORAGE_FULL_CODE) { notifyStorageFull(); return STORAGE_FULL_MESSAGE; }
  return typeof body?.error === "string" && body.error ? body.error : fallback;
}
