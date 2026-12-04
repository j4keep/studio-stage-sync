/** Find Local Help — Explore discovery taxonomy (YAJ design, Nextdoor workflow). */

export type LocalHelpCategory = {
  id: string;
  label: string;
  emoji: string;
  gradient: string;
  searchHint: string;
};

export type ServiceOption = { id: string; label: string };

export const LOCAL_HELP_CATEGORIES: LocalHelpCategory[] = [
  { id: "handyman", label: "Handyman", emoji: "🏠", gradient: "from-amber-400 to-orange-500", searchHint: "handyman repairs" },
  { id: "electrician", label: "Electrician", emoji: "⚡", gradient: "from-yellow-300 to-amber-500", searchHint: "electrical wiring" },
  { id: "plumbing", label: "Plumbing", emoji: "🚿", gradient: "from-sky-400 to-blue-600", searchHint: "plumber" },
  { id: "painting", label: "Painting", emoji: "🎨", gradient: "from-violet-400 to-fuchsia-500", searchHint: "interior painting" },
  { id: "cleaning", label: "House Cleaning", emoji: "🧹", gradient: "from-teal-300 to-emerald-500", searchHint: "house cleaning" },
  { id: "lawn", label: "Lawn Care", emoji: "🌳", gradient: "from-green-400 to-lime-600", searchHint: "lawn care" },
  { id: "moving", label: "Moving", emoji: "🚛", gradient: "from-slate-400 to-slate-600", searchHint: "local movers" },
  { id: "photography", label: "Photography", emoji: "📷", gradient: "from-pink-400 to-rose-500", searchHint: "photographer" },
  { id: "dj", label: "DJ & Music", emoji: "🎵", gradient: "from-indigo-400 to-violet-600", searchHint: "DJ music" },
  { id: "tech", label: "Tech Support", emoji: "💻", gradient: "from-cyan-400 to-blue-500", searchHint: "tech support" },
  { id: "pets", label: "Pet Services", emoji: "🐶", gradient: "from-orange-300 to-amber-400", searchHint: "pet care" },
  { id: "catering", label: "Catering", emoji: "🍽", gradient: "from-rose-300 to-red-500", searchHint: "catering" },
  { id: "auto", label: "Auto Repair", emoji: "🚗", gradient: "from-zinc-400 to-neutral-600", searchHint: "mobile mechanic" },
  { id: "contractor", label: "General Contractor", emoji: "🏗", gradient: "from-stone-400 to-stone-600", searchHint: "general contractor" },
  { id: "accounting", label: "Accounting & Bookkeeping", emoji: "📒", gradient: "from-blue-500 to-indigo-700", searchHint: "accountant bookkeeper payroll small business" },
  { id: "tax-preparation", label: "Tax Preparation", emoji: "🧾", gradient: "from-emerald-500 to-teal-700", searchHint: "tax return preparation tax filing CPA enrolled agent" },
  { id: "credit-services", label: "Credit Counseling & Repair", emoji: "📊", gradient: "from-violet-500 to-indigo-700", searchHint: "credit counseling credit repair dispute inaccurate credit report information" },
  { id: "financial-planning", label: "Financial Planning & Consulting", emoji: "💼", gradient: "from-amber-500 to-orange-700", searchHint: "financial advisor financial assistance financial planning budgeting cash flow consulting" },
];

export const TRENDING_SERVICES = [
  "Handyman",
  "House cleaning",
  "Electrician",
  "Photographer",
  "DJ this weekend",
  "Lawn care",
  "Plumbing",
  "Tax preparation",
  "Bookkeeping",
];

export const PROJECT_TYPES: ServiceOption[] = [
  { id: "repairs", label: "Repairs" },
  { id: "installation", label: "Installation" },
  { id: "maintenance", label: "Maintenance" },
  { id: "assembly", label: "Assembly" },
  { id: "painting", label: "Painting" },
  { id: "cleaning", label: "Cleaning" },
];

export const WORK_FOCUS: ServiceOption[] = [
  { id: "walls-inside", label: "Walls (inside)" },
  { id: "walls-outside", label: "Walls (outside)" },
  { id: "cabinets", label: "Cabinets" },
  { id: "shelving", label: "Shelving" },
  { id: "molding", label: "Molding or baseboards" },
  { id: "electrical", label: "Electrical" },
  { id: "lighting", label: "Lighting" },
  { id: "wall-hangings", label: "Wall hangings" },
  { id: "doors", label: "Doors" },
  { id: "tiling", label: "Tiling" },
  { id: "appliances", label: "Appliances" },
  { id: "plumbing", label: "Plumbing" },
  { id: "furniture", label: "Furniture" },
];


export const TRADE_CATEGORY_IDS = new Set([
  "handyman",
  "electrician",
  "plumbing",
  "painting",
  "contractor",
  "auto",
]);

export function usesTradeServiceMatrix(categories: string[] | undefined) {
  return Boolean(categories?.some((id) => TRADE_CATEGORY_IDS.has(id)));
}

export function categorySpecialtyPlaceholder(categories: string[] | undefined) {
  const first = categories?.[0];
  const examples: Record<string, string> = {
    handyman: "Drywall repair, TV mounting, furniture assembly",
    electrician: "Lighting, outlets, switches, troubleshooting",
    plumbing: "Leaks, faucets, drains, fixture installation",
    painting: "Interior walls, trim, touch-ups, exterior painting",
    cleaning: "Deep cleaning, kitchens, bathrooms, move-out cleaning",
    lawn: "Mowing, edging, cleanup, hedge trimming",
    moving: "Loading, unloading, packing, furniture moving",
    photography: "Portraits, events, real estate, editing",
    dj: "Weddings, parties, playlists, MC services",
    tech: "Wi-Fi setup, computers, phones, smart-home setup",
    pets: "Dog walking, pet sitting, feeding, drop-ins",
    catering: "Parties, trays, setup, serving",
    auto: "Diagnostics, brakes, battery, mobile repair",
    contractor: "Renovations, carpentry, repairs, project management",
    accounting: "Bookkeeping, payroll, reconciliations, financial statements",
    "tax-preparation": "Personal and business tax returns, tax planning, IRS notices",
    "credit-services": "Credit counseling, budgeting, disputes of inaccurate credit report information",
    "financial-planning": "Budgeting, cash flow planning, financial education, business consulting",
  };
  return examples[first || ""] || "Add the services and specialties you want customers to find you for";
}

export const TIMELINE_OPTIONS = ["Within 48 hours", "This week", "Within 2 weeks", "Flexible"];
export const HOURS_OPTIONS = ["Less than 2 hours", "2–4 hours", "Half day", "Full day", "Multi-day"];

export function getLocalHelpCategory(id: string | undefined) {
  return LOCAL_HELP_CATEGORIES.find((c) => c.id === id) || null;
}

export function defaultServiceMap(options: ServiceOption[], enabled = true): Record<string, boolean> {
  return Object.fromEntries(options.map((o) => [o.id, enabled]));
}

export function formatHourly(rate: number | null | undefined) {
  if (rate == null || !Number.isFinite(Number(rate))) return null;
  return `$${Number(rate)}/hr`;
}

export function formatResponseTime(minutes: number | null | undefined) {
  const m = minutes ?? 60;
  if (m < 60) return `Usually replies in ~${m} min`;
  const h = Math.round(m / 60);
  return h <= 1 ? "Usually replies in ~1 hour" : `Usually replies in ~${h} hours`;
}

/** Lightweight YAJ Buddy estimate (client heuristic until full AI wiring). */
export function estimateLocalHelpNeed(text: string) {
  const t = text.toLowerCase();
  let categoryId = "handyman";
  let title = "Local help request";
  let duration = "2–4 hours";
  let budgetLow = 100;
  let budgetHigh = 250;
  const skills: string[] = [];

  if (/plumb|leak|pipe|faucet|drain/.test(t)) {
    categoryId = "plumbing";
    title = "Plumbing repair";
    skills.push("Plumbing", "Repairs");
    budgetLow = 120;
    budgetHigh = 350;
  } else if (/electr|outlet|wiring|light|breaker/.test(t)) {
    categoryId = "electrician";
    title = "Electrical repair";
    skills.push("Electrical", "Lighting");
    budgetLow = 150;
    budgetHigh = 400;
  } else if (/clean|mess|deep clean/.test(t)) {
    categoryId = "cleaning";
    title = "House cleaning";
    skills.push("Cleaning");
    duration = "2–4 hours";
    budgetLow = 80;
    budgetHigh = 200;
  } else if (/paint|wall/.test(t)) {
    categoryId = "painting";
    title = "Painting help";
    skills.push("Painting", "Finishing");
    budgetLow = 150;
    budgetHigh = 500;
  } else if (/drywall|hole|patch/.test(t)) {
    categoryId = "handyman";
    title = "Drywall repair";
    skills.push("Drywall", "Painting", "Finishing");
    duration = "2–4 hours";
    budgetLow = 150;
    budgetHigh = 250;
  } else if (/dj|music|party/.test(t)) {
    categoryId = "dj";
    title = "DJ / music for event";
    skills.push("DJ", "Music");
    budgetLow = 200;
    budgetHigh = 800;
  } else if (/photo|camera|shoot/.test(t)) {
    categoryId = "photography";
    title = "Photography session";
    skills.push("Photography");
    budgetLow = 150;
    budgetHigh = 600;
  } else if (/lawn|mow|yard/.test(t)) {
    categoryId = "lawn";
    title = "Lawn care";
    skills.push("Lawn care");
    budgetLow = 40;
    budgetHigh = 120;
  } else if (/mov(e|ing)|truck|boxes/.test(t)) {
    categoryId = "moving";
    title = "Local moving help";
    skills.push("Moving");
    budgetLow = 100;
    budgetHigh = 400;
  }

  const description =
    text.trim() ||
    `Need help with ${title.toLowerCase()}. Looking for a reliable local helper on YAJ.`;

  return {
    categoryId,
    title,
    description,
    duration,
    budgetLow,
    budgetHigh,
    skills: skills.length ? skills : ["General help"],
    summary: `Detected need: ${title}. Suggested category: ${getLocalHelpCategory(categoryId)?.label || categoryId}. Estimated ${duration} · $${budgetLow}–$${budgetHigh}.`,
  };
}

/** Financial services require extra care; profile claims are not automatically credential-verified. */
export const FINANCIAL_HELP_CATEGORY_IDS = new Set(["accounting", "tax-preparation", "credit-services", "financial-planning"]);

export function financialHelpNotice(categoryId: string | undefined): string | null {
  if (categoryId === "tax-preparation") {
    return "Paid federal tax return preparers generally need a current IRS PTIN. Ask about qualifications, fees and signing the return. Do not send SSNs, tax returns or banking details in YAJ chat.";
  }
  if (categoryId === "credit-services") {
    return "No one can guarantee a higher credit score or remove accurate, current negative information. Credit repair organizations must comply with applicable consumer-protection laws, including restrictions on advance fees. Do not share SSNs or credit reports in public listings or YAJ chat.";
  }
  if (categoryId === "financial-planning") {
    return "Confirm the provider’s qualifications, fees and any required registration or licensing before hiring. Do not share banking credentials or confidential financial documents in YAJ chat.";
  }
  if (categoryId === "accounting") {
    return "Confirm qualifications and the scope of accounting services before hiring. A listed credential is provider-supplied unless independently verified. Keep banking credentials and confidential financial documents out of public listings and chat.";
  }
  return null;
}
