import { describe, expect, it } from "vitest";
import { getIndicativeGigPrice } from "./gig-indicative-pricing";

const scope = (title: string, description = "", category = "cleaning") => ({
  title, description, category, estimated_hours: null,
  budget_min: null, budget_max: null, cost_basis: "not priced; user needs local quotes",
});

describe("photo-assisted gig pricing", () => {
  it("shows a referenced range for AI-recognized vehicle interior detailing with no written notes", () => {
    const result = getIndicativeGigPrice(scope("Vehicle floor mat cleaning", "Vacuum and scrub floor mats, shampoo carpet"));
    expect(result).toMatchObject({ min: 150, max: 350, label: "Vehicle interior detailing" });
    expect(result?.source).toContain("housecallpro.com");
  });
  it("does not confuse car stereo replacement with interior cleaning", () => {
    expect(getIndicativeGigPrice(scope("Install car stereo", "Replace radio and rear camera"))).toBeNull();
  });
  it("does not reuse detailing prices for unrelated cleaning", () => {
    expect(getIndicativeGigPrice(scope("Wash kitchen tiles"))).toBeNull();
  });
  it("uses a supported AI range only when pricing basis is supplied", () => {
    const result = { ...scope("Custom service"), budget_min: 120, budget_max: 250, cost_basis: "2026 published US TV mounting price" };
    expect(getIndicativeGigPrice(result)?.min).toBe(120);
    expect(getIndicativeGigPrice({ ...result, cost_basis: "not priced" })).toBeNull();
  });
  it("shows sourced range for TV mounting", () => {
    expect(getIndicativeGigPrice(scope("Please install a TV on my wall"))).toMatchObject({min:120,max:250});
  });
});
