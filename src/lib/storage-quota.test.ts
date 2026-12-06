import { describe, it, expect, vi } from "vitest";
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { installStorageQuotaNotice, isStorageFullError, mayBeWrappedStorageRefusal, wouldExceedStorage, STORAGE_FULL_CODE, STORAGE_FULL_MESSAGE } from "./storage-quota";

const wrapped = { statusCode: "500", error: "DatabaseError", message: "database error, code: P0001" };

describe("full storage is reported clearly", () => {
  it("recognises the limit by name and the wrapped database refusal", () => {
    expect(isStorageFullError({ code: STORAGE_FULL_CODE })).toBe(true);
    expect(isStorageFullError({ message: "new row violates row-level security" })).toBe(false);
    expect(mayBeWrappedStorageRefusal(wrapped)).toBe(true);
    expect(mayBeWrappedStorageRefusal({ statusCode: "409", message: "The resource already exists" })).toBe(false);
  });
  it("judges space from the account's recorded usage; unknown usage is never read as full", () => {
    expect(wouldExceedStorage({ storage: { recorded_bytes: 499_999_000, limit_bytes: 500_000_000 } }, 5000)).toBe(true);
    expect(wouldExceedStorage({ storage: { recorded_bytes: 499_999_000, limit_bytes: 500_000_000 } }, 1000)).toBe(false);
    expect(wouldExceedStorage(null, 5000)).toBe(false);
  });
  const client = (uploadError: unknown, usage: unknown) => {
    const upload = vi.fn(async (..._a: unknown[]) => ({ data: null, error: uploadError as { message?: string; code?: string } }));
    const remove = vi.fn(async (..._a: unknown[]) => ({ data: [], error: null }));
    const c = { storage: { from: () => ({ upload, remove }) }, rpc: vi.fn(async () => ({ data: usage })) };
    installStorageQuotaNotice(c as never);
    return { c, upload, remove };
  };
  it("turns a wrapped refusal over the limit into the friendly message, once, without retrying", async () => {
    const { c, upload } = client(wrapped, { storage: { recorded_bytes: 499_999_000, limit_bytes: 500_000_000 } });
    const r = await c.storage.from().upload("a/b.bin", new Blob([new Uint8Array(5000)]));
    expect(r.error.message).toBe(STORAGE_FULL_MESSAGE);
    expect(r.error.code).toBe(STORAGE_FULL_CODE);
    expect(upload).toHaveBeenCalledTimes(1);
  });
  it("leaves other failures and deletes untouched", async () => {
    const { c, remove } = client(wrapped, { storage: { recorded_bytes: 10, limit_bytes: 500_000_000 } });
    const r = await c.storage.from().upload("a/b.bin", new Blob([new Uint8Array(5000)]));
    expect(r.error).toBe(wrapped);
    await c.storage.from().remove(["a/b.bin"]);
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
