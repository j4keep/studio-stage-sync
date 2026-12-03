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
  // Explicit poster instructions outrank optional AI-generated wording, which can
  // include unrelated details or turn a simple wash into a full detail.
  const userScope = posterNotes.trim().toLowerCase();
  const aiScope = [result.title, result.description].filter(Boolean).join(" ").toLowerCase();
  const description = userScope || aiScope;

  // An exterior-only wash is a different product from detailing. Handle it
  // BEFORE broad vehicle/interior rules, using the poster's own scope first.
  const exteriorWash = /\b(?:outside|exterior|outer|body)\b.{0,55}\b(?:car|vehicle|truck|suv)\b|\b(?:car|vehicle|truck|suv)\b.{0,55}\b(?:outside|exterior|outer|body)\b|\b(?:car|vehicle|truck|suv)\s*wash\b|\bwash\s*(?:my|the|a|an)?\s*(?:car|vehicle|truck|suv)\b/i;
  const exteriorOnly = /\b(?:outside\s*only|exterior\s*only|just\s*(?:the\s*)?(?:outside|exterior)|only\s*(?:the\s*)?(?:outside|exterior)|no\s*(?:interior|inside)|without\s*(?:interior|inside)|basic\s*(?:exterior|outside)\s*wash)\b/i;
  const basicWash = /\b(?:basic|simple|regular|standard|quick|just|only)\b.{0,30}\b(?:car|vehicle|truck|suv)\s*wash\b|\b(?:car|vehicle|truck|suv)\s*wash\b.{0,25}\b(?:basic|simple|regular|standard|quick|just|only)\b/i;
  const fullDetail = /\b(?:full\s*detail(?:ing)?|complete\s*detail(?:ing)?|interior\s*(?:and|&)\s*exterior|inside\s*(?:and|&)\s*outside|wax(?:ing)?|paint\s*correction|clay\s*bar|ceramic\s*coat(?:ing)?)\b/i;
  if (exteriorWash.test(description) && (exteriorOnly.test(description) || basicWash.test(description) || !fullDetail.test(description))) {
    const automatic = /\b(?:automatic|automated|touchless|drive[- ]through|tunnel|car\s*wash\s*machine)\b/i.test(description);
    const mobile = /\b(?:mobile|at\s*(?:my|the)\s*(?:home|house|driveway)|come\s*to\s*(?:my|the)\s*(?:home|house|driveway)|on[- ]site)\b/i.test(description);
    if (automatic) {
      return { min: 10, max: 30, label: "Basic automated exterior car wash · per vehicle",
        basis: "2026 U.S. car-wash posted-price survey",
        source: "https://cleancarwashla.org/guides/how-much-is-a-car-wash",
        limitations: "Comparison for using an automatic or touchless wash facility, not payment for a person hired through YAJ. No interior detailing or wax package included." };
    }
    if (mobile) {
      return { min: 40, max: 90, label: "Basic mobile exterior hand wash · per vehicle",
        basis: "2026 published mobile exterior wash starting prices and car wash guides",
        source: "https://washrmobile.com/pricing/",
        limitations: "Preliminary service budget, not a local quote. A worker traveling to you generally costs more than an automatic wash. Assumes a basic exterior wash only; verify mobile minimums, vehicle size and water access. Automatic washes commonly cost $10–$30." };
    }
    return { min: 20, max: 60, label: "Basic exterior hand car wash · per vehicle",
      basis: "2026 U.S. published hand-wash and wash-service price guides",
      source: "https://cleancarwashla.org/guides/how-much-is-a-car-wash",
      limitations: "Basic exterior wash only—no interior detailing, waxing or paint correction. Automatic wash prices are often $10–$30; a hired hand wash or on-site service may cost more. Specify whether the worker must travel to you for a tighter estimate." };
  }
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
