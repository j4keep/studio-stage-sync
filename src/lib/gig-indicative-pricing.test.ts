import { describe, expect, it } from "vitest";
import { getIndicativeGigPrice } from "./gig-indicative-pricing";

const scope = (title: string, description = "", category = "cleaning") => ({
  title, description, category, estimated_hours: null,
  budget_min: null, budget_max: null, cost_basis: "not priced; user needs local quotes",
});

describe("photo-assisted gig pricing", () => {
  it("separates car carpet shampooing from full vehicle detailing", () => {
    const result = getIndicativeGigPrice(scope("Vehicle floor mat cleaning", "Vacuum and scrub floor mats, shampoo carpet"));
    expect(result).toMatchObject({ min: 70, max: 175, label: "Vehicle carpet and mat shampoo/extraction · per vehicle" });
  });
  it("prices a 2018 Chevrolet Impala vacuum-only task as a simple service", () => {
    const ai = scope("Basic carpet vacuum", "Straightforward vacuuming of carpets and floor mats of a 2018 Chevy Impala; dry leaves and dirt in footwells.");
    expect(getIndicativeGigPrice(ai)).toMatchObject({ min: 25, max: 75, label: "Basic vehicle interior vacuum · per vehicle" });
  });
  it("does not turn a basic car carpet cleaning request into full detailing", () => {
    const ai = scope("Full vehicle interior detail", "Shampoo upholstery and deep detail dashboard, mats and seats.");
    expect(getIndicativeGigPrice(ai, "I need my car carpet clean")).toMatchObject({
      min: 25, max: 75, label: "Basic vehicle interior vacuum · per vehicle",
    });
  });
  it("requires explicit detailing scope for $150-$350 price tier", () => {
    const result = getIndicativeGigPrice(scope("Full vehicle interior detailing", "Complete interior detailing, wash dashboard and vacuum all floors."));
    expect(result).toMatchObject({ min: 150, max: 350, label: "Full vehicle interior detailing · per vehicle" });
  });
  it("does not automatically treat an ambiguous car cleaning as premium detailing", () => {
    expect(getIndicativeGigPrice(scope("Clean my car", "I need my car clean"))).toBeNull();
  });
  it("prices only the outside wash, not a full detail, even when AI adds inside cleaning", () => {
    const ai = scope("Full vehicle detailing", "Wash and vacuum inside and outside of the car");
    expect(getIndicativeGigPrice(ai, "I just need someone to wash the outside of my car")).toMatchObject({
      min: 20, max: 60, label: "Basic exterior hand car wash · per vehicle",
    });
  });
  it("uses basic car wash from the user's title when AI adds an SUV interior detail", () => {
    const ai = scope("Standard Interior and Exterior Car Wash for SUV",
      "Need a basic wash and detail of a mid-size SUV. Hand-washing the exterior body, vacuuming seats, wiping dashboard and interior windows.");
    expect(getIndicativeGigPrice(ai, "I need a basic Car Wash")).toMatchObject({
      min: 20, max: 60, label: "Basic exterior hand car wash · per vehicle",
    });
  });
  it("recognizes a bare basic car wash request even if no description is filled in", () => {
    const ai = scope("I need a basic Car Wash", "");
    expect(getIndicativeGigPrice(ai)).toMatchObject({ min: 20, max: 60 });
  });
  it("handles the exact natural-language exterior car wash requests", () => {
    const ai = scope("Car wash", "Wash the car");
    expect(getIndicativeGigPrice(ai, "Wash just outside of the car")?.max).toBe(60);
    expect(getIndicativeGigPrice(ai, "Exterior car wash only")?.max).toBe(60);
    expect(getIndicativeGigPrice(ai, "Basic automatic car wash")?.max).toBe(30);
    expect(getIndicativeGigPrice(ai, "Mobile wash outside of car at my home")?.min).toBe(40);
  });
  it("keeps full interior detail pricing separate from basic exterior washing", () => {
    expect(getIndicativeGigPrice(scope("Full vehicle interior detailing", "Vacuum and shampoo all inside seats and car carpets"))?.min).toBe(150);
  });
  it("never prices lawn care as vehicle detailing when AI mentions cleaning paved areas", () => {
    const result = getIndicativeGigPrice(scope(
      "Lawn Care Service - Front and Backyard",
      "Thorough lawn care for a 2,000 sq ft home lot. Mowing grass, trimming fences, and blowing clean all paved areas."
    ), "Need lawn service care and cutting grass");
    expect(result).toMatchObject({ min: 40, max: 85 });
    expect(result?.label).toContain("grass cutting");
  });
  it("recognizes user's exact AI output even if the title mentions only service care", () => {
    const result = getIndicativeGigPrice(scope(
      "General lawn care",
      "Looking for thorough lawn care service for a 2,000 sq ft home lot with mowing and blowing clean paved areas."
    ));
    expect(result?.label).not.toContain("Vehicle");
    expect(result?.min).toBe(40);
  });
  it("does not confuse car stereo replacement with interior cleaning", () => {
    expect(getIndicativeGigPrice(scope("Install car stereo", "Replace radio and rear camera"))).toBeNull();
  });
  it("does not reuse detailing prices for unrelated cleaning", () => {
    expect(getIndicativeGigPrice(scope("Wash kitchen tiles"))).toBeNull();
  });
  it("rejects unverified AI prices even when the model claims a published basis", () => {
    const result = { ...scope("Custom service"), budget_min: 120, budget_max: 250, cost_basis: "2026 published US service price" };
    expect(getIndicativeGigPrice(result)).toBeNull();
    expect(getIndicativeGigPrice({ ...result, cost_basis: "not priced" })).toBeNull();
  });
  it("never transfers unrelated model pricing to service categories without benchmarks", () => {
    expect(getIndicativeGigPrice({ ...scope("Repair plumbing leak"), budget_min: 150, budget_max: 350, cost_basis: "AI national estimate" })).toBeNull();
    expect(getIndicativeGigPrice({ ...scope("Install car radio and backup camera"), budget_min: 150, budget_max: 350, cost_basis: "AI national estimate" })).toBeNull();
    expect(getIndicativeGigPrice({ ...scope("Paint house exterior"), budget_min: 150, budget_max: 350, cost_basis: "AI national estimate" })).toBeNull();
  });
  it("estimates a 2,000 sq ft front-and-back lawn with routine edging", () => {
    const price = getIndicativeGigPrice(scope("Lawn Mowing & Precision Edging (Front and Backyard)", "Mow front and backyard grass on a 2,000 sq ft residential property, trim borders and blow walks"));
    expect(price).toMatchObject({ min: 40, max: 85 });
    expect(price?.limitations).toContain("total lot area or mowable grass");
  });
  it("estimates lawn mowing from a photo-derived title without measurements", () => {
    const price = getIndicativeGigPrice(scope("Grass Cutting", "Mow lawn, trim around fence and edge paths"));
    expect(price).toMatchObject({ min: 40, max: 85 });
  });
  it("treats overgrown lawn cleanup differently from regular mowing", () => {
    const price = getIndicativeGigPrice(scope("First cut for overgrown grass", "Mowing 2,000 square feet and edging"));
    expect(price).toMatchObject({ min: 55, max: 140 });
  });
  it("does not confuse new sod installation with lawn mowing", () => {
    expect(getIndicativeGigPrice(scope("Install sod lawn", "Install sod and mow grass after establishment"))).toBeNull();
  });
  it("shows sourced range for TV mounting", () => {
    expect(getIndicativeGigPrice(scope("Please install a TV on my wall"))).toMatchObject({min:120,max:250});
  });
});
