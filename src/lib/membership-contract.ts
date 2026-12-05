export type MembershipTier = "free" | "plus" | "pro";
export const BILLING_READY = false;
export const BENEFITS = [
  { id: "social", tier: "free", label: "Social feed, My Circle and messaging" },
  { id: "standard_games_radio", tier: "free", label: "Standard games and radio listening" },
  { id: "local_services", tier: "free", label: "Basic Marketplace, Local Help and Opportunities" },
  { id: "basic_ai_storage", tier: "free", label: "Limited AI and standard storage" },
  { id: "safety", tier: "free", label: "Safety and parental controls" },
  { id: "expanded_ai", tier: "plus", label: "Expanded AI chat, voice and document analysis" },
  { id: "expanded_media", tier: "plus", label: "More image generation and storage" },
  { id: "advanced_assistants", tier: "plus", label: "Advanced AI tax and job estimator tools" },
  { id: "radio_hosting", tier: "plus", label: "Radio station creation and extended live broadcasting" },
  { id: "premium_games_ads", tier: "plus", label: "Premium games and ad-free browsing" },
  { id: "higher_allowances", tier: "pro", label: "Higher AI and storage allowances" },
  { id: "analytics", tier: "pro", label: "Business and creator analytics" },
  { id: "business_tools", tier: "pro", label: "Enhanced storefront and employer tools" },
  { id: "professional_tools", tier: "pro", label: "Advanced deals and professional estimator tools" },
] as const;
export type BenefitId = typeof BENEFITS[number]["id"];
const rank: Record<MembershipTier, number> = { free: 0, plus: 1, pro: 2 };
export function hasPlannedBenefit(tier: MembershipTier, id: BenefitId): boolean {
  const benefit = BENEFITS.find(b => b.id === id);
  return !!benefit && Object.prototype.hasOwnProperty.call(rank, tier) && rank[tier] >= rank[benefit.tier];
}
export type VerifiedSubscription = { plan_type: unknown; status: unknown; payment_status: unknown; start_date: unknown; end_date: unknown };
/** Preview contract only. Input must come from a trusted server, never local storage or request body. */
export function resolveVerifiedTier(rows: readonly VerifiedSubscription[], now = Date.now()): MembershipTier {
  let tier: MembershipTier = "free";
  if (!Number.isFinite(now)) return tier;
  for (const row of rows) {
    if (row.status !== "active" || row.payment_status !== "paid") continue;
    if (row.plan_type !== "plus" && row.plan_type !== "pro") continue;
    if (typeof row.start_date !== "string" || typeof row.end_date !== "string") continue;
    const start = Date.parse(row.start_date), end = Date.parse(row.end_date);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > now || end <= now) continue;
    if (rank[row.plan_type] > rank[tier]) tier = row.plan_type;
  }
  return tier;
}
