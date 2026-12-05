import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import { AlertCircle, ArrowLeft, BarChart3, Crown, Loader2, Lock } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { captionPreviewText } from "@/lib/post-editor";

type Daily = { day: string; new_followers: number; engagement: number };
type TopPost = { post_id: string; caption: string; created_at: string; comments: number; reactions: number; likes: number };
type Report = {
  allowed: true;
  access: "pro" | "admin_preview";
  range: { days: number; from: string; to: string; timezone: string };
  audience: { followers_total: number; following_total: number; new_followers: number };
  feed: {
    posts_total: number; posts_in_range: number; post_views_all_time: number;
    comments_received: number; reactions_received: number; likes_received: number; media_likes_received: number;
  };
  top_posts: TopPost[];
  daily: Daily[];
  marketplace: {
    listings_active: number; listings_created: number; listing_views_all_time: number;
    orders_received: number; orders_completed: number; completed_order_value: number; offers_received: number;
    digital_sales: number; digital_sales_amount: number; store_reviews: number; store_review_average: number | null;
  };
  local_help: {
    gigs_posted: number; interest_received: number; interest_sent: number; jobs_assigned: number; jobs_completed: number;
    ratings_received: number; rating_average: number | null; ratings_all_time: number; rating_average_all_time: number | null;
  };
};
type Denied = { allowed: false; reason: string };

const RANGES = [7, 30, 90] as const;
const count = (n: number) => new Intl.NumberFormat("en-US").format(Number(n) || 0);
const money = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(n) || 0);
const shortDay = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-black tracking-tight text-foreground">{value}</p>
      {note && <p className="mt-0.5 text-[10px] text-muted-foreground">{note}</p>}
    </div>
  );
}

function Block({ title, sub, empty, children }: { title: string; sub: string; empty?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2" aria-label={title}>
      <div>
        <h2 className="text-sm font-bold text-foreground">{title}</h2>
        <p className="text-[11px] text-muted-foreground">{sub}</p>
      </div>
      {empty && <p className="rounded-xl border border-dashed border-border bg-muted/40 p-3 text-xs text-muted-foreground">{empty}</p>}
      {children}
    </section>
  );
}

function DailyBars({ rows, field, label }: { rows: Daily[]; field: "new_followers" | "engagement"; label: string }) {
  const max = Math.max(1, ...rows.map((r) => r[field]));
  const total = rows.reduce((sum, r) => sum + r[field], 0);
  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
        <p className="text-xs font-bold text-foreground">{count(total)}</p>
      </div>
      {total === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">Nothing recorded in these dates</p>
      ) : (
        <>
          <div className="mt-2 flex h-20 items-end gap-px" role="img" aria-label={`${label}: ${count(total)}`}>
            {rows.map((r) => (
              <div
                key={r.day}
                title={`${shortDay(r.day)}: ${r[field]}`}
                className="flex-1 rounded-t-sm bg-primary/80"
                style={{ height: `${r[field] === 0 ? 2 : Math.max(8, (r[field] / max) * 100)}%`, opacity: r[field] === 0 ? 0.25 : 1 }}
              />
            ))}
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
            <span>{shortDay(rows[0].day)}</span>
            <span>{shortDay(rows[rows.length - 1].day)}</span>
          </div>
        </>
      )}
    </div>
  );
}

export default function ProAnalyticsPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const requested = Number(params.get("range"));
  const days = (RANGES as readonly number[]).includes(requested) ? requested : 30;

  const query = useQuery({
    queryKey: ["pro-analytics", user?.id, days],
    enabled: !!user?.id,
    staleTime: 60_000,
    retry: 1,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("yaj_pro_analytics", { p_days: days });
      if (error) throw error;
      return data as unknown as Report | Denied;
    },
  });
  const data = query.data;

  return (
    <div className="min-h-screen bg-background pb-28 text-foreground">
      <header className="sticky top-0 z-20 border-b border-border bg-background/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center gap-2">
          <button type="button" onClick={() => navigate("/pro")} aria-label="Back" className="flex h-9 w-9 items-center justify-center rounded-full bg-muted">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <h1 className="truncate text-lg font-black tracking-tight">Pro analytics</h1>
            <p className="text-[11px] font-medium text-muted-foreground">Real activity on your account</p>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-5xl space-y-5 px-3 pt-3">
        {query.isPending && (
          <div className="flex justify-center py-16" role="status" aria-label="Loading analytics">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        )}

        {query.isError && (
          <div className="rounded-2xl border border-border bg-card p-5 text-center" role="alert">
            <AlertCircle className="mx-auto h-8 w-8 text-destructive" />
            <p className="mt-2 text-sm font-bold">Analytics could not be loaded</p>
            <p className="mt-1 text-xs text-muted-foreground">Nothing was changed. Check your connection and try again.</p>
            <button type="button" onClick={() => query.refetch()} className="mt-3 rounded-full bg-primary px-4 py-2 text-xs font-bold text-primary-foreground">
              Try again
            </button>
          </div>
        )}

        {data && data.allowed === false && (
          <div className="rounded-2xl border border-border bg-card p-6 text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted">
              <Lock className="h-5 w-5 text-foreground" />
            </span>
            <p className="mt-3 text-base font-black">Pro analytics is part of YAJ Pro</p>
            <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">
              This dashboard opens for accounts with an active Pro membership. Pro is not on sale yet, and everything you use today stays available.
            </p>
            <button type="button" onClick={() => navigate("/settings/membership")} className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-bold text-primary-foreground">
              <Crown className="h-3.5 w-3.5" /> View membership plans
            </button>
          </div>
        )}

        {data && data.allowed === true && (
          <>
            {data.access === "admin_preview" && (
              <p className="rounded-xl border border-border bg-muted/50 p-3 text-xs text-muted-foreground" role="status">
                Admin preview. You are seeing your own account's numbers so this dashboard can be reviewed before Pro goes on sale.
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-1 rounded-xl bg-muted p-1" role="group" aria-label="Date range">
                {RANGES.map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={r === days}
                    onClick={() => setParams({ range: String(r) }, { replace: true })}
                    className={`rounded-lg px-3 py-1.5 text-xs font-bold ${r === days ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`}
                  >
                    {r} days
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground">
                {shortDay(data.range.from)} – {shortDay(data.range.to)} (UTC)
              </p>
            </div>

            <Block title="Audience" sub="People following your account">
              <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
                <Stat label="Followers" value={count(data.audience.followers_total)} note="Right now" />
                <Stat label="New followers" value={count(data.audience.new_followers)} note="In these dates" />
                <Stat label="Following" value={count(data.audience.following_total)} note="Right now" />
              </div>
              <DailyBars rows={data.daily} field="new_followers" label="New followers per day" />
            </Block>

            <Block
              title="Feed engagement"
              sub="Activity from other members on your posts"
              empty={data.feed.posts_total === 0 ? "You have not posted yet. Share a post to start seeing engagement here." : undefined}
            >
              <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                <Stat label="Posts published" value={count(data.feed.posts_in_range)} note={`${count(data.feed.posts_total)} in total`} />
                <Stat label="Comments received" value={count(data.feed.comments_received)} note="In these dates" />
                <Stat label="Reactions received" value={count(data.feed.reactions_received + data.feed.likes_received)} note="In these dates" />
                <Stat label="Post views" value={count(data.feed.post_views_all_time)} note="All time" />
              </div>
              <DailyBars rows={data.daily} field="engagement" label="Comments and reactions per day" />
              {data.feed.media_likes_received > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  Plus {count(data.feed.media_likes_received)} likes on your songs, videos and podcasts in these dates.
                </p>
              )}
              {data.top_posts.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Most engaging posts</p>
                  {data.top_posts.map((p, i) => (
                    <div key={p.post_id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3">
                      <span className="w-5 text-center text-sm font-bold text-primary">{i + 1}</span>
                      <div className="min-w-0 flex-1">
                        {captionPreviewText(p.caption) ? (
                          <p className="truncate text-sm font-medium" translate="no">{captionPreviewText(p.caption)}</p>
                        ) : (
                          <p className="truncate text-sm font-medium text-muted-foreground">Post without a caption</p>
                        )}
                        <p className="text-[10px] text-muted-foreground">
                          {count(p.comments)} comments · {count(p.reactions + p.likes)} reactions
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Block>

            <Block
              title="Marketplace"
              sub="Your listings, orders and digital store"
              empty={
                data.marketplace.listings_active + data.marketplace.listings_created + data.marketplace.orders_received +
                  data.marketplace.orders_completed + data.marketplace.digital_sales + data.marketplace.listing_views_all_time === 0
                  ? "No Marketplace activity yet. Numbers appear once you list an item or receive an order."
                  : undefined
              }
            >
              <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                <Stat label="Active listings" value={count(data.marketplace.listings_active)} note="Right now" />
                <Stat label="Listing views" value={count(data.marketplace.listing_views_all_time)} note="All time" />
                <Stat label="Orders received" value={count(data.marketplace.orders_received)} note="In these dates" />
                <Stat label="Orders completed" value={count(data.marketplace.orders_completed)} note="In these dates" />
                <Stat label="Completed order value" value={money(data.marketplace.completed_order_value)} note="Item totals, not payouts" />
                <Stat label="Offers received" value={count(data.marketplace.offers_received)} note="In these dates" />
                <Stat label="Digital store sales" value={count(data.marketplace.digital_sales)} note={money(data.marketplace.digital_sales_amount)} />
                <Stat
                  label="Store reviews"
                  value={count(data.marketplace.store_reviews)}
                  note={data.marketplace.store_review_average == null ? "No reviews in these dates" : `${data.marketplace.store_review_average} out of 5`}
                />
              </div>
            </Block>

            <Block
              title="Local Help"
              sub="Gigs you posted and jobs you worked"
              empty={
                data.local_help.gigs_posted + data.local_help.interest_received + data.local_help.interest_sent +
                  data.local_help.jobs_assigned + data.local_help.jobs_completed + data.local_help.ratings_all_time === 0
                  ? "No Local Help activity yet. Numbers appear once you post a gig or take a job."
                  : undefined
              }
            >
              <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
                <Stat label="Gigs posted" value={count(data.local_help.gigs_posted)} note="In these dates" />
                <Stat label="Interest in your gigs" value={count(data.local_help.interest_received)} note="In these dates" />
                <Stat label="Gigs you asked to work" value={count(data.local_help.interest_sent)} note="In these dates" />
                <Stat label="Jobs assigned to you" value={count(data.local_help.jobs_assigned)} note="In these dates" />
                <Stat label="Jobs you completed" value={count(data.local_help.jobs_completed)} note="In these dates" />
                <Stat
                  label="Ratings received"
                  value={count(data.local_help.ratings_received)}
                  note={
                    data.local_help.rating_average_all_time == null
                      ? "No ratings yet"
                      : `${data.local_help.rating_average_all_time} out of 5 across ${count(data.local_help.ratings_all_time)} in total`
                  }
                />
              </div>
            </Block>

            <p className="flex items-start gap-2 pb-2 text-[11px] text-muted-foreground">
              <BarChart3 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Every number comes from activity saved on your account. Views are running totals, so they are shown for all time rather than by date.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
