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
  // Specific job intent outranks generic labels.
  const automotive = /(?:car|vehicle|auto|truck|suv|floor\s*mat|footwell|carpet\s*mat)/i.test(description);
  const interior = /(?:detail|vacuum|wash|clean|scrub|shampoo|interior|floor\s*mat|footwell)/i.test(description);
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
