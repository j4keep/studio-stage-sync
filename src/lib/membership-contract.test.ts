import { describe, expect, it } from "vitest";
import { BENEFITS, BILLING_READY, hasPlannedBenefit, resolveVerifiedTier } from "./membership-contract";
const now = Date.parse("2026-12-05T12:00:00Z");
const active = { plan_type: "pro", status: "active", payment_status: "paid", start_date: "2026-12-01T00:00:00Z", end_date: "2027-01-01T00:00:00Z" };
describe("membership preview contract", () => {
  it("keeps billing disabled", () => expect(BILLING_READY).toBe(false));
  it("covers every advertised benefit with tier inheritance", () => {
    for (const b of BENEFITS) {
      expect(hasPlannedBenefit("free", b.id)).toBe(b.tier === "free");
      expect(hasPlannedBenefit("plus", b.id)).toBe(b.tier !== "pro");
      expect(hasPlannedBenefit("pro", b.id)).toBe(true);
    }
    expect(new Set(BENEFITS.map(b => b.id)).size).toBe(BENEFITS.length);
  });
  it("keeps all eight games free and excludes unsupported subscription promises", () => {
    expect(hasPlannedBenefit("free", "standard_games_radio")).toBe(true);
    expect(BENEFITS.find(b => b.id === "standard_games_radio")?.label).toContain("All eight games");
    expect(BENEFITS.some(b => /tax assistant|AI tax|premium games|ad-free/i.test(b.label))).toBe(false);
  });
  it("recognizes valid verified subscriptions", () => {
    expect(resolveVerifiedTier([active], now)).toBe("pro");
    expect(resolveVerifiedTier([{...active, plan_type:"plus"}], now)).toBe("plus");
    expect(resolveVerifiedTier([], now)).toBe("free");
  });
  it.each([
    {status:"cancelled"}, {status:"pending"}, {payment_status:"unpaid"}, {payment_status:"refunded"},
    {end_date:"2026-12-05T12:00:00Z"}, {start_date:"2027-01-01T00:00:00Z"}, {end_date:null},
    {start_date:"invalid"}, {plan_type:"unknown"}
  ])("rejects invalid entitlement %j", patch => {
    expect(resolveVerifiedTier([{...active,...patch}], now)).toBe("free");
  });
  it("uses highest valid entitlement without relying on row order", () => {
    expect(resolveVerifiedTier([active,{...active,plan_type:"plus"}],now)).toBe("pro");
    expect(resolveVerifiedTier([{...active,status:"expired"},{...active,plan_type:"plus"}],now)).toBe("plus");
  });
});
