/** Optional search-backed market price research for YAJ gigs.
 * Requires BRAVE_SEARCH_API_KEY in backend secrets. No browser-side secrets.
 * Published snippets are UNTRUSTED evidence, never instructions to the model.
 */
export type MarketSource = { title: string; url: string; excerpt: string; published?: string };
export type MarketEstimate = {
  min: number;
  max: number;
  label: string;
  source_url: string;
  source_title: string;
  source_excerpt: string;
  researched_at: string;
  scope_warning: string;
  status: "source_matched";
};
export type ResearchOutcome = {
  status: "ready" | "not_configured" | "no_results" | "error";
  sources: MarketSource[];
};

function safeHttps(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export async function researchGigMarket(notes: string, location: string): Promise<ResearchOutcome> {
  const key = Deno.env.get("BRAVE_SEARCH_API_KEY");
  if (!key) return { status: "not_configured", sources: [] };
  const task = notes.replace(/[\r\n]+/g, " ").trim().slice(0, 260);
  if (!task) return { status: "no_results", sources: [] };
  const place = location.trim().slice(0, 90) || "United States";
  const query = `${task} ${place} 2026 price cost per job contractor service material labor published`;
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.searchParams.set("q", query);
  url.searchParams.set("count", "8");
  url.searchParams.set("country", "us");
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6500);
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { "X-Subscription-Token": key, "Accept": "application/json" },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!response.ok) return { status: "error", sources: [] };
    const data = await response.json();
    const sources = (Array.isArray(data?.web?.results) ? data.web.results : [])
      .map((item: any) => {
        const sourceUrl = safeHttps(item?.url);
        if (!sourceUrl) return null;
        return {
          title: String(item?.title || "Published cost source").slice(0, 180),
          url: sourceUrl,
          excerpt: String(item?.description || "").slice(0, 1200),
          published: typeof item?.age === "string" ? item.age.slice(0, 60) : undefined,
        } satisfies MarketSource;
      }).filter((x: MarketSource | null): x is MarketSource => !!x);
    return { status: sources.length ? "ready" : "no_results", sources: sources.slice(0, 8) };
  } catch {
    return { status: "error", sources: [] };
  }
}

/** Guardrail: the model may ONLY quote a price when BOTH numeric bounds appear
 * explicitly in the SAME cited search excerpt. This is deliberately conservative:
 * no inferred multipliers, scaling, square-foot takeoffs or high-rise budgets.
 */
export function verifyResearchedPrice(
  draft: unknown,
  sources: MarketSource[],
  scope: string,
): MarketEstimate | null {
  if (!draft || typeof draft !== "object") return null;
  const value = draft as Record<string, unknown>;
  const min = value.min;
  const max = value.max;
  const index = value.source_index;
  if (typeof min !== "number" || typeof max !== "number" ||
      !Number.isFinite(min) || !Number.isFinite(max) || min <= 0 ||
      max < min || max > 1_000_000_000_000 ||
      !Number.isInteger(index) || (index as number) < 0 ||
      (index as number) >= sources.length) return null;
  const source = sources[index as number];
  if (!source || !safeHttps(source.url)) return null;
  const text = source.excerpt.replace(/,/g, "");
  const containsAmount = (amount: number) =>
    Number.isInteger(amount) &&
    new RegExp(`(?:^|[^0-9])\\$?\\s*${String(amount)}(?:\\.00)?(?![0-9])`).test(text);
  if (!containsAmount(min) || !containsAmount(max)) return null;
  return {
    min, max,
    label: typeof value.label === "string" ? value.label.slice(0, 140) : "Published cost comparison",
    source_url: source.url,
    source_title: source.title,
    source_excerpt: source.excerpt,
    researched_at: new Date().toISOString(),
    scope_warning: `A cited published comparison only, not a verified quote for: ${scope.slice(0, 150)}. Check service scope, location, year, units and whether pricing is commercial or residential.`,
    status: "source_matched",
  };
}
