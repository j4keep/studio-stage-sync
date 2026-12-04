import { describe, expect, it } from "vitest";
import { isVerifiedLegacyAgeCorrectionAccount } from "@/lib/legacy-age-correction";

describe("legacy age correction eligibility", () => {
  it("allows a verified account created before October 22, 2026", () => {
    expect(isVerifiedLegacyAgeCorrectionAccount({
      created_at: "2026-02-13T15:06:09Z",
      email_confirmed_at: "2026-02-13T15:06:49Z",
    })).toBe(true);
  });

  it("does not offer legacy correction to accounts created on or after October 22, 2026", () => {
    expect(isVerifiedLegacyAgeCorrectionAccount({
      created_at: "2026-10-22T00:00:00Z",
      email_confirmed_at: "2026-10-22T00:01:00Z",
    })).toBe(false);
  });

  it("requires email confirmation before offering a correction", () => {
    expect(isVerifiedLegacyAgeCorrectionAccount({
      created_at: "2026-02-13T15:06:09Z",
      email_confirmed_at: null,
      confirmed_at: null,
    })).toBe(false);
  });
});
