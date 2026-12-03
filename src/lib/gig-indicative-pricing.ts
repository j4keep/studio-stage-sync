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
  const lawnMowing = /\b(?:mow(?:ing|ed)?|lawn\s*(?:care|cut|mow|maintenance)|grass\s*(?:cut|cutting|mow|mowing)|cut(?:ting)?\s*(?:the\s*)?grass|weed\s*eat(?:ing)?|string\s*trim(?:ming)?)\b/i.test(description);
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
  // Service tiers are mutually exclusive. Never use an expensive full-service
  // benchmark merely because a small job happens inside a vehicle.
  const automotive = /\b(?:car|cars|vehicle|automobile|auto|truck|suv|impala|sedan|floor\s*mats?|footwell|carpet\s*mats?)\b/i.test(description);
  const audioInstall = /\b(?:radio|stereo|head\s*unit|back\s*up camera|backup\s*camera|carplay)\b/i.test(description);
  if (automotive && !audioInstall) {
    const vacuumOnly = /\b(?:vacuum|vacuuming|hoover)\b/i.test(description);
    const carpetOrMats = /\b(?:carpet|floor\s*mats?|footwell|seats?)\b/i.test(description);
    const extraction = /\b(?:shampoo|steam|extract(?:ion)?|deep\s*clean|stain\s*remov|pet\s*odor|mold\s*remov)\b/i.test(description);
    const premiumDetail = /\b(?:full\s*(?:(?:vehicle|car)\s*)?(?:interior\s*)?detail(?:ing)?|complete\s*(?:(?:vehicle|car)\s*)?(?:interior\s*)?detail(?:ing)?|professional\s*interior\s*detail(?:ing)?|interior\s*restoration)\b/i.test(description);
    const basicOnly = /\b(?:basic|simple|quick|light|just|only|straightforward)\b/i.test(description);

    // Do not escalate 'clean my car carpet' or 'basic carpet vacuum' to
    // shampooing or detailing. Those require an explicit customer request.
    if ((vacuumOnly || carpetOrMats) && !extraction && !premiumDetail) {
      return {
        min: 25, max: 75,
        label: "Basic vehicle interior vacuum · per vehicle",
        basis: "2026 published vacuum-only service menus and basic express-interior packages",
        source: "https://www.tidycar.com/car-interior-detailing-services/",
        limitations: "Planning range for vacuuming dry debris from carpets, floor mats and footwells. No shampooing, stain extraction, upholstery restoration or full detailing. Independent vacuum-only add-ons may be cheaper; travel or heavy debris can increase a hired worker's minimum.",
      };
    }
    if (extraction && (carpetOrMats || vacuumOnly) && !premiumDetail) {
      return {
        min: 70, max: 175,
        label: "Vehicle carpet and mat shampoo/extraction · per vehicle",
        basis: "2026 published interior-cleaning base services plus carpet/mat extraction add-on ranges",
        source: "https://www.tidycar.com/car-interior-detailing-services/",
        limitations: "Planning range for shampooing or extracting carpets and mats only, not full interior detailing. Number of mats, stain severity, drying time and a provider's service minimum can change the price.",
      };
    }
    if (premiumDetail) {
      return {
        min: 150, max: 350,
        label: "Full vehicle interior detailing · per vehicle",
        basis: "2026 published full interior-detailing service guide",
        source: "https://www.servicevin.com/car-owners/car-detailing-prices",
        limitations: "Full interior package, including more than vacuuming. Only applies when full detailing is explicitly requested; confirm included shampoo, upholstery, glass and trim services.",
      };
    }
    // Generic 'clean my car' is ambiguous and cannot justify a full-detail
    // price. If user specified a basic wash, the exterior rule already ran.
    if (basicOnly) return null;
  }
  if (/\b(?:mount|install|hang)\b.{0,40}\b(?:tv|television)\b|\b(?:tv|television)\b.{0,40}\b(?:mount|install|hang)\b/i.test(description)) {
    return {
      min: 120, max: 250, label: "TV mounting",
      basis: "2026 U.S. published TV mounting service range",
      source: "https://www.housecallpro.com/resources/how-to-price-handyman-jobs/",
      limitations: "Wall type, mount hardware, wiring concealment, screen size, and local rates can increase the total.",
    };
  }
  // Universal price-safety rule: never present the model's unsupported dollar
  // amounts as market data. "cost_basis" is free-form AI text, not a verified
  // citation or price-feed result. Unmatched services require a real benchmark
  // from our pricing catalog or a future trusted provider integration.
  return null;
}
