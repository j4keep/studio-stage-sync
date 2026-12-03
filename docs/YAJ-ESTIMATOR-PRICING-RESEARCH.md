# YAJ Smart Estimator — pricing research integration

## Goal

Estimate many job types from the poster's precise scope, not hardcoded lookup
values for car washing, lawn mowing, or other individual services. No LLM may
invent a retail price, contractor bid, or verified data source.

## Current architecture (first integration stage)

1. The poster supplies text and optional photos/video; YAJ preserves original
   instructions instead of allowing AI to expand the scope.
2. `supabase/functions/yaj-jobs-ai/index.ts` requests live price search from
   Brave Search Web API using `BRAVE_SEARCH_API_KEY` from **server-only** secrets.
3. The model reads only cited search snippets and may propose an exact range
   found in a matching source. The independent server check rejects prices
   unless both bounds appear in the same result excerpt.
4. The Post a Gig page displays the source title, URL, research date, price
   range and limitations. There is **no generic hardcoded fallback** in this
   path. If no matched range is available, the UI explains that honestly.
5. Quotes are **comparison benchmarks**, not contractor offers or guarantees.

### Required setup before any live pricing works

- Acquire a Brave Search API key directly from its official API dashboard and
  review pricing, permitted use and attribution requirements.
- Add the key named `BRAVE_SEARCH_API_KEY` to the **actual backend serving YAJ**.
  Never put it in client code, GitHub, screenshots or VITE_ variables.
- Deploy `supabase/functions/_shared/gig-price-research.ts` and
  `supabase/functions/yaj-jobs-ai/index.ts` to that same backend. A GitHub
  commit by itself **does not deploy the Lovable Cloud edge function**.
- Confirm the deployed function still has its existing `LOVABLE_API_KEY` and
  `requireAiUser` configuration; no changes to these secrets are needed.
- Test the full workflow, using the actual production deployment, before
  treating prices as live. User-visible status should distinguish unavailable
  data from a verified match.

## Remaining work before broad launch

- Expand source coverage with properly licensed datasets, including specialty
  construction unit costs, local material quotations, and residential trade
  pricing. Avoid scraping or copying restricted databases without a license.
- Implement service-tier/measurement/unit matching: hourly vs per-visit vs
  per-square-foot and full scope vs partial task must never be mixed.
- Extract cost line items (labor, materials, equipment, permits, overhead) and
  reference source dates, vendor geography, taxes and uncertainties.
- High-rise/structural work requires design assumptions, location, gross floor
  area, number of floors, building use, geotechnical conditions and
  permitting. A generic web price is **not** a reliable construction budget.
- Add robust evidence checks: currently matching both numbers in one snippet
  is necessary but not sufficient to prove that the range applies to the job;
  do not call it professionally verified.
- Run multi-trade accuracy tests and actual contractor quote comparisons by
  region. Record over/underestimation and refuse unsupported precision.

## Provider documentation

Brave Search Web API documentation:
https://api-dashboard.search.brave.com/documentation/services/web-search

For construction datasets, evaluate licensing with Gordian/RSMeans:
https://www.gordian.com/products/rsmeans-data-services/

For labor benchmarks (not contractor billing rates), BLS OEWS:
https://www.bls.gov/oes/
