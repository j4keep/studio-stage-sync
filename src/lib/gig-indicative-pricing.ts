import type { GigAiResult } from "@/lib/yaj-jobs-ai";

export type IndicativeGigPrice = {
  min: number;
  max: number;
  label: string;
  basis: string;
  source?: string;
  limitations: string;
};

/** Published US price bands, NOT live contractor quotes. Match the actual
 * described task, not merely a broad AI category such as "cleaning". */
export function getIndicativeGigPrice(
  result: Pick<GigAiResult, "title" | "description" | "category" | "estimated_hours" | "budget_min" | "budget_max" | "cost_basis">,
  posterNotes = "",
): IndicativeGigPrice | null {
  const description = [posterNotes, result.title, result.description].filter(Boolean).join(" ").toLowerCase();
  // Mowing is a visit-based service. Do not treat total property area as verified
  // mowable turf, and avoid a deceptively exact square-foot-based price.
  const lawnMowing = /\b(?:mow(?:ing|ed)?|lawn\s*(?:care|cut|mow|maintenance)|grass\s*(?:cut|cutting|mow|mowing)|cut\s*(?:the\s*)?grass|weed\s*eat(?:ing)?|string\s*trim(?:ming)?)\b/i.test(description);
  const excludesInstallation = /\b(?:sod\s*(?:installation|install|lay)|install\s*sod|artificial\s*turf|lawn\s*irrigation|sprinkler\s*installation)\b/i.test(description);
  if (lawnMowing && !excludesInstallation) {
    const statedArea = description.match(/\b([\d,]+(?:\.\d+)?)\s*(?:sq\.?\s*ft\.?|square\s*(?:feet|foot)|sqft)\b/i);
    const squareFeet = statedArea ? Number(statedArea[1].replace(/,/g, "")) : null;
    const overgrown = /\b(?:overgrown|waist[- ]high|very\s*tall\s*grass|first\s*cut|brush\s*clearing)\b/i.test(description);
    const large = squareFeet !== null && squareFeet > 12000;
    const medium = squareFeet !== null && squareFeet > 5000 && !large;
    const min = overgrown ? (large ? 100 : medium ? 70 : 55) : large ? 80 : medium ? 55 : 40;
    const max = overgrown ? (large ? 240 : medium ? 180 : 140) : large ? 160 : medium ? 115 : 85;
    const areaNote = squareFeet !== null
      ? `The description mentions ${squareFeet.toLocaleString("en-US")} sq ft; verify whether this is total lot area or mowable grass.`
      : "The mowable lawn area has not been confirmed.";
    return {
      min, max, label: "Residential grass cutting, trimming and edging · per visit",
      basis: "2026 U.S. published mowing and trimming benchmarks (illustrative bands)",
      source: "https://www.housecallpro.com/resources/how-much-charge-lawn-mowing/",
      limitations: `${areaNote} Assumes mowing, routine trimming/edging and blowing hard surfaces. ${overgrown ? "Overgrown or first-cut work can require an extra charge. " : ""}Pricing depends on grass height, obstacles, slopes, equipment access, frequency and local contractor minimums. Not a site-specific quote.`,
    };
  }
  // Specific job intent outranks generic labels.
  const automotive = /\b(?:car|cars|vehicle|automobile|auto|truck|suv|floor\s*mats?|footwell|carpet\s*mats?)\b/i.test(description);
  const interior = /\b(?:detail(?:ing)?|vacuum(?:ing)?|wash(?:ing)?|clean(?:ing)?|scrub(?:bing)?|shampoo(?:ing)?|interior|floor\s*mats?|footwell)\b/i.test(description);
  if (automotive && interior && !/radio|stereo|head\s*unit|back\s*up camera/i.test(description)) {
    return {
      min: 150, max: 350, label: "Vehicle interior detailing",
      basis: "2026 U.S. published interior-detailing price guide",
      source: "https://www.housecallpro.com/resources/how-much-to-charge-for-car-detailing/",
      limitations: "A full interior detail is used as a comparison, not a quote for the exact floor-mat job. Mat-only cleaning may cost less. Vehicle size, stains, mobile travel, and supplies can change the price.",
    };
  }
  if (/\b(?:mount|install|hang)\b.{0,40}\b(?:tv|television)\b|\b(?:tv|television)\b.{0,40}\b(?:mount|install|hang)\b/i.test(description)) {
    return {
      min: 120, max: 250, label: "TV mounting",
      basis: "2026 U.S. published TV mounting service range",
      source: "https://www.housecallpro.com/resources/how-to-price-handyman-jobs/",
      limitations: "Wall type, mount hardware, wiring concealment, screen size, and local rates can increase the total.",
    };
  }
  // Honor an AI proposal only when it declares an actual basis for its pricing.
  const min = result.budget_min;
  const max = result.budget_max;
  if (typeof min === "number" && typeof max === "number" && Number.isFinite(min) && Number.isFinite(max) &&
      min > 0 && max >= min && max / min <= 15 &&
      result.cost_basis && !/not priced|no verified|unknown|needs local|not available/i.test(result.cost_basis)) {
    return {
      min, max, label: "AI preliminary budget",
      basis: result.cost_basis,
      limitations: "A planning estimate, not verified local pricing. Confirm project scope, materials and contractor rates.",
    };
  }
  return null;
}
